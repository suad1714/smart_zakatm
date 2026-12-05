import { Router } from 'express';
import { AuthenticatedRequest, requireRole } from '../../middleware/auth';
import { createDatabaseBackup, getDb, listDatabaseBackups, verifyDatabaseBackupFile } from '../../db/sqlite/client';
import { getZakatConfigFromDb } from '../../db/sqlite/queries';
import { getSystemReadinessSummary } from '../../config';
import { logAuditEvent } from '../../services/auth/auditService';
import {
  InputValidationError,
  parseFiniteNumber,
  parsePositiveIntId,
} from '../../lib/validation';
import {
  listAllDonationsForAdmin,
  PaymentError,
  reconcileOrRefundDonation,
} from '../../services/zakat/paymentAdapters';
import {
  generateDisbursementsCsvReport,
  generateDisbursementsReportPdf,
  generateHumanitarianImpactReportPdf,
  getOperationsAnalytics,
} from '../../services/operations/reportService';
import {
  listPlatformUsersWithRoles,
  OperationsServiceError,
  updateUserRoleAndCapabilities,
} from '../../services/operations/operationsService';

const router = Router();
router.use(requireRole('admin', 'scholar'));

router.get('/overview', (_req, res) => {
  const db = getDb();

  const pendingCases = db
    .prepare(
      `SELECT p.*, r.name as recipient_name
       FROM patient_cases p
       JOIN recipients r ON r.id = p.recipient_id
       WHERE p.verification_status = 'pending_review'
       ORDER BY p.id ASC`,
    )
    .all() as Record<string, unknown>[];

  const readyToDisburse = db
    .prepare(`SELECT COALESCE(SUM(amount_bdt), 0) as total FROM donations WHERE status = 'succeeded'`)
    .get() as { total: number };

  const activeCampaignsCount = db
    .prepare(`SELECT COUNT(*) as cnt FROM campaigns WHERE is_active = 1`)
    .get() as { cnt: number };

  const donorsCount = db
    .prepare(`SELECT COUNT(DISTINCT user_id) as cnt FROM donations WHERE status = 'succeeded'`)
    .get() as { cnt: number };

  const campaigns = db
    .prepare(`SELECT id, title, category, goal_bdt, raised_bdt, is_active FROM campaigns ORDER BY id ASC`)
    .all() as Record<string, unknown>[];

  // Build 7-day donation activity series derived from recent succeeded transactions
  const recentRows = db
    .prepare(
      `SELECT date, amount_bdt FROM donations WHERE status = 'succeeded' ORDER BY date DESC LIMIT 14`,
    )
    .all() as { date: string; amount_bdt: number }[];

  const dayLabels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const dayBuckets = [0, 0, 0, 0, 0, 0, 0];
  for (const r of recentRows) {
    const d = new Date(r.date);
    const idx = (d.getUTCDay() + 6) % 7; // Monday = 0
    dayBuckets[idx] += Number(r.amount_bdt);
  }
  const sevenDayTotal = dayBuckets.reduce((s, v) => s + v, 0);

  // Verified disbursements with donor & receipt references
  const disbursementRows = db
    .prepare(
      `SELECT d.id, d.date, d.type, d.amount_bdt, d.payment_method, d.summary_label, d.anonymous,
              u.name as donor_name, r.receipt_ref
       FROM donations d
       LEFT JOIN users u ON u.id = d.user_id
       LEFT JOIN receipts r ON r.donation_id = d.id
       WHERE d.status = 'succeeded'
       ORDER BY d.date DESC, d.id DESC
       LIMIT 30`,
    )
    .all() as Record<string, unknown>[];

  // Aggregated donor directory
  const donorRows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.phone,
              COUNT(d.id) as donation_count,
              COALESCE(SUM(CASE WHEN d.type = 'zakat' THEN d.amount_bdt ELSE 0 END), 0) as zakat_bdt,
              COALESCE(SUM(CASE WHEN d.type = 'donation' THEN d.amount_bdt ELSE 0 END), 0) as sadaqah_bdt,
              COALESCE(SUM(d.amount_bdt), 0) as total_bdt,
              MAX(d.date) as last_donation_at
       FROM users u
       JOIN donations d ON d.user_id = u.id AND d.status = 'succeeded'
       GROUP BY u.id
       ORDER BY total_bdt DESC`,
    )
    .all() as Record<string, unknown>[];

  // Cross-pillar Volunteer & Blood operational metrics for unified Command Center
  const volStats = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved,
         SUM(CASE WHEN status = 'pending_verification' THEN 1 ELSE 0 END) as pending_verification
       FROM volunteer_profiles`,
    )
    .get() as { total: number; approved: number | null; pending_verification: number | null };

  const volOppStats = db
    .prepare(
      `SELECT COUNT(*) as open_opps FROM volunteer_opportunities WHERE status = 'published'`,
    )
    .get() as { open_opps: number };

  const volPendingApps = db
    .prepare(`SELECT COUNT(*) as cnt FROM volunteer_applications WHERE status = 'pending'`)
    .get() as { cnt: number };

  const volPendingHours = db
    .prepare(`SELECT COUNT(*) as cnt FROM volunteer_attendance WHERE review_status = 'pending_review'`)
    .get() as { cnt: number };

  const bloodDonorStats = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN verification_status = 'verified' THEN 1 ELSE 0 END) as verified,
         SUM(CASE WHEN verification_status = 'pending_verification' THEN 1 ELSE 0 END) as pending_verification
       FROM donor_profiles`,
    )
    .get() as { total: number; verified: number | null; pending_verification: number | null };

  const bloodReqStats = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status NOT IN ('fulfilled', 'cancelled', 'expired', 'closed') THEN 1 ELSE 0 END) as active_cnt,
         SUM(CASE WHEN status = 'pending_review' THEN 1 ELSE 0 END) as pending_review_cnt,
         SUM(CASE WHEN urgency = 'emergency' AND status NOT IN ('fulfilled', 'cancelled', 'expired', 'closed') THEN 1 ELSE 0 END) as emergency_cnt
       FROM blood_requests`,
    )
    .get() as {
      active_cnt: number | null;
      pending_review_cnt: number | null;
      emergency_cnt: number | null;
    };

  const recentAuditLogs = db
    .prepare('SELECT id, action, entity_type, entity_id, created_at FROM audit_logs ORDER BY id DESC LIMIT 15')
    .all() as Record<string, unknown>[];

  const mappedCampaigns = campaigns.map((c) => {
    const goal = Number(c.goal_bdt);
    const raised = Number(c.raised_bdt);
    return {
      id: Number(c.id),
      title: String(c.title),
      category: String(c.category || 'general'),
      goalBdt: goal,
      raisedBdt: raised,
      isActive: Boolean(c.is_active),
      percentFunded: goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0,
    };
  });

  res.json({
    metrics: {
      pendingVerification: pendingCases.length,
      readyToDisburseBdt: Number(readyToDisburse.total),
      activeCampaigns: Number(activeCampaignsCount.cnt),
      activeDonorsCount: Number(donorsCount.cnt),
    },
    platformSummary: {
      volunteers: {
        total: Number(volStats.total || 0),
        approved: Number(volStats.approved || 0),
        pendingVerification: Number(volStats.pending_verification || 0),
        openOpportunities: Number(volOppStats.open_opps || 0),
        pendingApplications: Number(volPendingApps.cnt || 0),
        pendingHourReviews: Number(volPendingHours.cnt || 0),
      },
      blood: {
        totalDonors: Number(bloodDonorStats.total || 0),
        verifiedDonors: Number(bloodDonorStats.verified || 0),
        pendingDonors: Number(bloodDonorStats.pending_verification || 0),
        activeRequests: Number(bloodReqStats.active_cnt || 0),
        pendingReviewRequests: Number(bloodReqStats.pending_review_cnt || 0),
        emergencyRequests: Number(bloodReqStats.emergency_cnt || 0),
      },
    },
    verificationQueue: pendingCases.map((p) => ({
      id: Number(p.id),
      caseRef: String(p.case_ref),
      title: String(p.title),
      submittedBy: String(p.recipient_name),
      receivedLabel: String(p.submitted_date_label),
      amountNeededBdt: Number(p.amount_needed_bdt),
      anonymisedPatientId: String(p.anonymised_patient_id),
    })),
    donationActivity: {
      totalBdt: sevenDayTotal,
      bars: dayLabels.map((label, idx) => ({
        label,
        amountBdt: dayBuckets[idx],
      })),
    },
    campaignWatch: mappedCampaigns.filter((c) => c.isActive).slice(0, 3),
    allCampaigns: mappedCampaigns,
    disbursements: disbursementRows.map((d) => ({
      id: Number(d.id),
      date: String(d.date),
      type: String(d.type) as 'zakat' | 'donation',
      amountBdt: Number(d.amount_bdt),
      paymentMethod: String(d.payment_method),
      summaryLabel: String(d.summary_label),
      donorName: Boolean(d.anonymous) ? 'Anonymous donor' : String(d.donor_name || 'Member'),
      receiptRef: d.receipt_ref ? String(d.receipt_ref) : `TX-${d.id}`,
    })),
    donorsList: donorRows.map((u) => ({
      id: Number(u.id),
      name: String(u.name),
      email: String(u.email),
      phone: u.phone ? String(u.phone) : null,
      donationCount: Number(u.donation_count),
      zakatBdt: Number(u.zakat_bdt),
      sadaqahBdt: Number(u.sadaqah_bdt),
      totalBdt: Number(u.total_bdt),
      lastDonationAt: String(u.last_donation_at),
    })),
    recentAuditLogs,
    config: getZakatConfigFromDb(),
  });
});

router.post('/cases/:id/review', (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const id = parsePositiveIntId(req.params.id, 'case ID');
    const rawDecision = req.body?.decision;
    if (rawDecision !== 'approve' && rawDecision !== 'reject') {
      throw new InputValidationError('INVALID_DECISION', 'Decision must be either approve or reject.');
    }
    const decision = rawDecision === 'approve' ? 'verified' : 'rejected';

    const existing = db.prepare('SELECT id, case_ref FROM patient_cases WHERE id = ?').get(id) as
      | { id: number; case_ref: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Patient case not found.' } });
      return;
    }

    db.prepare(
      `UPDATE patient_cases SET verification_status = ?, hospital_verified = ? WHERE id = ?`,
    ).run(decision, decision === 'verified' ? 1 : 0, id);

    logAuditEvent({
      actorUserId: req.user!.id,
      action: decision === 'verified' ? 'CASE_APPROVED' : 'CASE_REJECTED',
      entityType: 'patient_case',
      entityId: id,
      details: { caseRef: existing.case_ref },
    });

    res.json({ id, verificationStatus: decision });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to review patient case.' } });
  }
});

router.patch('/config', (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const current = getZakatConfigFromDb();
    const body = req.body ?? {};
    const goldPricePerGramBdt =
      body.goldPricePerGramBdt !== undefined
        ? parseFiniteNumber(body.goldPricePerGramBdt, 'Gold price per gram', { min: 100, max: 500_000 })
        : current.goldPricePerGramBdt;
    const silverPricePerGramBdt =
      body.silverPricePerGramBdt !== undefined
        ? parseFiniteNumber(body.silverPricePerGramBdt, 'Silver price per gram', { min: 10, max: 50_000 })
        : current.silverPricePerGramBdt;
    if (body.nisabBasis !== undefined && body.nisabBasis !== 'gold' && body.nisabBasis !== 'silver') {
      throw new InputValidationError('INVALID_NISAB_BASIS', 'Nisab basis must be gold or silver.');
    }

    const next = {
      ...current,
      goldPricePerGramBdt,
      silverPricePerGramBdt,
      nisabBasis:
        body.nisabBasis === 'gold' || body.nisabBasis === 'silver'
          ? body.nisabBasis
          : current.nisabBasis,
      metalPricesUpdatedAt: new Date().toISOString().slice(0, 10),
    };

    db.prepare(
      `INSERT INTO system_config (key, value, updated_at) VALUES ('zakat_config', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(JSON.stringify(next), new Date().toISOString());

    logAuditEvent({
      actorUserId: req.user!.id,
      action: 'ZAKAT_CONFIG_UPDATED',
      entityType: 'system_config',
      entityId: 'zakat_config',
      details: next,
    });

    res.json({ config: next });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to update configuration.' } });
  }
});

// Live Cross-Pillar Operations Analytics
router.get('/analytics', (_req, res) => {
  res.json(getOperationsAnalytics());
});

// Proper Executive Reports (Structured Excel CSV + Branded A4 PDF)
router.get('/reports/disbursements.csv', (req: AuthenticatedRequest, res) => {
  const csv = generateDisbursementsCsvReport(req.user?.name || 'Administrator');
  const dateTag = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Disbursements-Report-${dateTag}.csv"`);
  res.send(csv);
});

router.get('/reports/disbursements.pdf', async (req: AuthenticatedRequest, res) => {
  try {
    const pdf = await generateDisbursementsReportPdf(req.user?.name || 'Administrator');
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Disbursements-Report-${dateTag}.pdf"`);
    res.send(pdf);
  } catch {
    res.status(500).json({ error: { code: 'PDF_ERROR', message: 'Unable to generate Disbursements PDF report.' } });
  }
});

router.get('/reports/humanitarian-impact.pdf', async (req: AuthenticatedRequest, res) => {
  try {
    const pdf = await generateHumanitarianImpactReportPdf(req.user?.name || 'Administrator');
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Manobshetu-Humanitarian-Impact-Report-${dateTag}.pdf"`);
    res.send(pdf);
  } catch {
    res.status(500).json({ error: { code: 'PDF_ERROR', message: 'Unable to generate Humanitarian Impact PDF report.' } });
  }
});

// System Administration: User & Role Access Management (Super Admin only)
router.get('/users', requireRole('admin'), (_req, res) => {
  res.json({ users: listPlatformUsersWithRoles() });
});

router.patch('/users/:id/roles', requireRole('admin'), (req: AuthenticatedRequest, res) => {
  try {
    const targetUserId = parsePositiveIntId(req.params.id, 'user ID');
    const updated = updateUserRoleAndCapabilities(req.user!.id, targetUserId, req.body ?? {});
    res.json({ user: updated });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err instanceof OperationsServiceError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to update user roles.' } });
  }
});

// Payment Reconciliation & Refund Audit Controls
router.get('/reconciliation', (req, res) => {
  const rawStatus = req.query.status ? String(req.query.status).trim().toLowerCase() : undefined;
  const allowedStatuses = new Set(['pending', 'succeeded', 'failed', 'cancelled', 'refunded']);
  const status = rawStatus && allowedStatuses.has(rawStatus) ? rawStatus : undefined;
  res.json(listAllDonationsForAdmin(status));
});

router.post('/reconciliation/:id', requireRole('admin'), (req: AuthenticatedRequest, res) => {
  try {
    const donationId = parsePositiveIntId(req.params.id, 'donation ID');
    const action = req.body?.action === 'refund' ? 'refund' : 'reconcile';
    const reason = req.body?.reason ? String(req.body.reason).slice(0, 500) : '';
    const result = reconcileOrRefundDonation({
      actorUserId: req.user!.id,
      donationId,
      action,
      reason,
    });
    res.json({ reconciliation: result });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err instanceof PaymentError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Reconciliation action failed.' } });
  }
});

// System Readiness & Database Backup (Super Admin — never exposes secret values)
router.get('/system/health', requireRole('admin'), (_req, res) => {
  const db = getDb();
  const counts = {
    users: (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c,
    donations: (db.prepare('SELECT COUNT(*) as c FROM donations').get() as { c: number }).c,
    auditLogs: (db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c,
    activeSessions: (
      db.prepare('SELECT COUNT(*) as c FROM sessions WHERE expires_at > ?').get(new Date().toISOString()) as {
        c: number;
      }
    ).c,
  };
  res.json({
    readiness: getSystemReadinessSummary(getAdminStatusSummary()),
    databaseCounts: counts,
    backups: listDatabaseBackups().slice(0, 7),
    checkedAt: new Date().toISOString(),
  });
});

router.get('/system/backups', requireRole('admin'), (_req, res) => {
  res.json({ backups: listDatabaseBackups() });
});

router.post('/system/backup', requireRole('admin'), (req: AuthenticatedRequest, res) => {
  try {
    const backup = createDatabaseBackup();
    logAuditEvent({
      actorUserId: req.user!.id,
      action: 'DATABASE_BACKUP_CREATED',
      entityType: 'system',
      details: { filename: backup.filename, sizeBytes: backup.sizeBytes, mode: backup.mode },
    });
    res.status(201).json({ backup });
  } catch {
    res.status(500).json({ error: { code: 'BACKUP_FAILED', message: 'Unable to create database backup.' } });
  }
});

router.post('/system/backups/:filename/verify', requireRole('admin'), (req: AuthenticatedRequest, res) => {
  try {
    const filename = String(req.params.filename || '').trim();
    if (!/^manobshetu-backup-[\w-]+\.db$/.test(filename)) {
      throw new InputValidationError('INVALID_FILENAME', 'Invalid backup filename.');
    }
    const result = verifyDatabaseBackupFile(filename);
    res.json({ verification: result });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Backup file could not be verified.' } });
  }
});

export default router;
