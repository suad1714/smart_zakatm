import { Router } from 'express';
import { getPaymentAvailability, serverConfig } from '../../config';
import { getDb } from '../../db/sqlite/client';
import { getZakatConfigFromDb } from '../../db/sqlite/queries';
import { verifyPublicCode } from '../../services/operations/operationsService';
import { createRateLimiter } from '../../middleware/rateLimit';
import { parsePaginationParam } from '../../lib/validation';

const router = Router();

const publicVerifyLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'public_verify',
});

router.get('/config', (_req, res) => {
  res.json({ config: getZakatConfigFromDb() });
});

router.get('/payment-providers', (_req, res) => {
  const availability = getPaymentAvailability(
    process.env,
    serverConfig.nodeEnv,
    serverConfig.paymentMode,
  );
  res.json(availability);
});

router.get('/impact', (_req, res) => {
  const db = getDb();
  const totals = db
    .prepare(
      `SELECT COALESCE(SUM(amount_bdt), 0) as total_donated,
              COALESCE(SUM(people_helped_estimate), 0) as people_helped,
              COUNT(*) as total_transactions
       FROM donations WHERE status = 'succeeded'`,
    )
    .get() as { total_donated: number; people_helped: number; total_transactions: number };

  const hospitals = db
    .prepare(`SELECT COUNT(*) as cnt FROM recipients WHERE type = 'hospital' AND is_active = 1`)
    .get() as { cnt: number };

  const activeCases = db
    .prepare(`SELECT COUNT(*) as cnt FROM patient_cases WHERE verification_status = 'verified'`)
    .get() as { cnt: number };

  const approvedVolunteers = db
    .prepare(`SELECT COUNT(*) as cnt FROM volunteer_profiles WHERE status = 'approved'`)
    .get() as { cnt: number };

  const openOpportunities = db
    .prepare(`SELECT COUNT(*) as cnt FROM volunteer_opportunities WHERE status = 'published'`)
    .get() as { cnt: number };

  const verifiedBloodDonors = db
    .prepare(`SELECT COUNT(*) as cnt FROM donor_profiles WHERE verification_status = 'verified'`)
    .get() as { cnt: number };

  const activeBloodRequests = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM blood_requests WHERE status NOT IN ('fulfilled', 'cancelled', 'expired', 'closed')`,
    )
    .get() as { cnt: number };

  res.json({
    impact: {
      totalDonatedBdt: Number(totals.total_donated),
      patientsHelped: Number(totals.people_helped),
      partnerHospitals: Number(hospitals.cnt),
      verifiedCasesCount: Number(activeCases.cnt),
      totalVerifiedTransactions: Number(totals.total_transactions),
      approvedVolunteers: Number(approvedVolunteers.cnt),
      openOpportunities: Number(openOpportunities.cnt),
      verifiedBloodDonors: Number(verifiedBloodDonors.cnt),
      activeBloodRequests: Number(activeBloodRequests.cnt),
      refreshedAt: new Date().toISOString(),
    },
  });
});

router.get('/recipients', (req, res) => {
  const db = getDb();
  const scholarOnly = req.query.scholarApproved === 'true';
  const rows = (
    scholarOnly
      ? db.prepare('SELECT * FROM recipients WHERE is_active = 1 AND scholar_approved = 1 ORDER BY id ASC').all()
      : db.prepare('SELECT * FROM recipients WHERE is_active = 1 ORDER BY id ASC').all()
  ) as Record<string, unknown>[];

  res.json({
    recipients: rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      nameBn: String(r.name_bn),
      type: String(r.type),
      category: String(r.category),
      categoryBn: String(r.category_bn),
      defaultPercent: Number(r.default_percent),
      scholarApproved: Boolean(r.scholar_approved),
      isActive: Boolean(r.is_active),
    })),
  });
});

router.get('/campaigns', (req, res) => {
  const db = getDb();
  const category = req.query.category ? String(req.query.category) : 'all';
  const page = parsePaginationParam(req.query.page, 1, 1, 10_000);
  const limit = parsePaginationParam(req.query.limit, 20, 1, 50);
  const offset = (page - 1) * limit;

  const where =
    category !== 'all'
      ? 'WHERE c.is_active = 1 AND c.verified_partner = 1 AND c.category = ?'
      : 'WHERE c.is_active = 1 AND c.verified_partner = 1';

  const params = category !== 'all' ? [category, limit, offset] : [limit, offset];
  const rows = db
    .prepare(
      `SELECT c.*, r.name as recipient_name
       FROM campaigns c
       JOIN recipients r ON r.id = c.recipient_id
       ${where}
       ORDER BY c.id ASC
       LIMIT ? OFFSET ?`,
    )
    .all(...params) as Record<string, unknown>[];

  res.json({
    campaigns: rows.map((c) => {
      const goal = Number(c.goal_bdt);
      const raised = Number(c.raised_bdt);
      return {
        id: Number(c.id),
        recipientId: Number(c.recipient_id),
        recipientName: String(c.recipient_name),
        title: String(c.title),
        titleBn: String(c.title_bn),
        category: String(c.category),
        goalBdt: goal,
        raisedBdt: raised,
        percentFunded: goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0,
        verifiedPartner: Boolean(c.verified_partner),
        isActive: Boolean(c.is_active),
        isDemo: Boolean(c.is_demo),
        imageUrl: String(c.image_url),
      };
    }),
    page,
    limit,
  });
});

router.get('/cases', (req, res) => {
  const db = getDb();
  const category = req.query.category ? String(req.query.category) : 'all';
  const page = parsePaginationParam(req.query.page, 1, 1, 10_000);
  const limit = parsePaginationParam(req.query.limit, 20, 1, 50);
  const offset = (page - 1) * limit;

  // BR-13: only hospital-verified cases are displayed; patient identity never shown
  const where =
    category !== 'all'
      ? `WHERE p.hospital_verified = 1 AND p.verification_status = 'verified' AND p.category = ?`
      : `WHERE p.hospital_verified = 1 AND p.verification_status = 'verified'`;

  const params = category !== 'all' ? [category, limit, offset] : [limit, offset];
  const rows = db
    .prepare(
      `SELECT p.*, r.name as recipient_name, r.scholar_approved
       FROM patient_cases p
       JOIN recipients r ON r.id = p.recipient_id
       ${where}
       ORDER BY p.id ASC
       LIMIT ? OFFSET ?`,
    )
    .all(...params) as Record<string, unknown>[];

  res.json({
    cases: rows.map((p) => {
      const needed = Number(p.amount_needed_bdt);
      const raised = Number(p.raised_bdt);
      return {
        id: Number(p.id),
        recipientId: Number(p.recipient_id),
        recipientName: String(p.recipient_name),
        caseRef: String(p.case_ref),
        title: String(p.title),
        titleBn: String(p.title_bn),
        category: String(p.category),
        amountNeededBdt: needed,
        raisedBdt: raised,
        percentFunded: needed > 0 ? Math.min(100, Math.round((raised / needed) * 100)) : 0,
        hospitalVerified: Boolean(p.hospital_verified),
        scholarApprovedRecipient: Boolean(p.scholar_approved),
        anonymisedPatientId: String(p.anonymised_patient_id),
        billRef: String(p.bill_ref),
        summary: String(p.summary),
        summaryBn: String(p.summary_bn),
        verificationStatus: String(p.verification_status),
        submittedDateLabel: String(p.submitted_date_label),
        isDemo: Boolean(p.is_demo),
        imageUrl: String(p.image_url),
      };
    }),
    page,
    limit,
  });
});

// Privacy-safe public verification for Volunteer IDs (VOL-*), Certificates (CERT-*), Blood Requests (BR-*), and Receipts (ZK-*/DN-*)
router.get('/verify/:code', publicVerifyLimiter, (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9#-]{4,40}$/.test(code)) {
    res.status(400).json({
      error: {
        code: 'INVALID_CODE_FORMAT',
        message: 'Verification code format is invalid.',
      },
    });
    return;
  }
  const result = verifyPublicCode(code);
  if (!result) {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'No matching verified record found for this code.',
      },
    });
    return;
  }
  res.json({ verification: result });
});

// Public Transparency Ledger (100% live database aggregates — zero fabricated numbers or donor/patient PII)
router.get('/transparency', (_req, res) => {
  const db = getDb();

  const financial = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'succeeded' THEN amount_bdt ELSE 0 END), 0) as total_verified_bdt,
         COALESCE(SUM(CASE WHEN status = 'succeeded' AND type = 'zakat' THEN amount_bdt ELSE 0 END), 0) as total_zakat_bdt,
         COALESCE(SUM(CASE WHEN status = 'succeeded' AND type = 'donation' THEN amount_bdt ELSE 0 END), 0) as total_sadaqah_bdt,
         SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) as verified_transactions,
         SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END) as refunded_transactions,
         COALESCE(SUM(CASE WHEN status = 'succeeded' THEN people_helped_estimate ELSE 0 END), 0) as estimated_patients_supported
       FROM donations`,
    )
    .get() as Record<string, unknown>;

  const allocationByRecipient = db
    .prepare(
      `SELECT r.id, r.name, r.name_bn, r.type, r.category, r.scholar_approved,
              COALESCE(SUM(CASE WHEN d.status = 'succeeded' THEN a.amount_bdt ELSE 0 END), 0) as allocated_bdt,
              COUNT(DISTINCT CASE WHEN d.status = 'succeeded' THEN d.id END) as transaction_count
       FROM recipients r
       LEFT JOIN allocations a ON a.recipient_id = r.id
       LEFT JOIN donations d ON d.id = a.donation_id
       WHERE r.is_active = 1
       GROUP BY r.id
       ORDER BY allocated_bdt DESC, r.id ASC`,
    )
    .all() as Record<string, unknown>[];

  const campaigns = db
    .prepare(
      `SELECT c.id, c.title, c.title_bn, c.category, c.goal_bdt, c.raised_bdt, r.name as recipient_name
       FROM campaigns c
       JOIN recipients r ON r.id = c.recipient_id
       WHERE c.is_active = 1 AND c.verified_partner = 1
       ORDER BY c.id ASC`,
    )
    .all() as Record<string, unknown>[];

  const cases = db
    .prepare(
      `SELECT p.id, p.case_ref, p.title, p.title_bn, p.category, p.amount_needed_bdt, p.raised_bdt,
              p.anonymised_patient_id, r.name as recipient_name
       FROM patient_cases p
       JOIN recipients r ON r.id = p.recipient_id
       WHERE p.hospital_verified = 1 AND p.verification_status = 'verified'
       ORDER BY p.id ASC`,
    )
    .all() as Record<string, unknown>[];

  const volunteerMetrics = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM volunteer_profiles WHERE status = 'approved') as approved_volunteers,
         (SELECT COALESCE(SUM(approved_hours), 0) FROM volunteer_attendance WHERE review_status = 'approved') as verified_hours,
         (SELECT COUNT(*) FROM volunteer_certificates WHERE status = 'active') as certificates_issued`,
    )
    .get() as Record<string, unknown>;

  const bloodMetrics = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM donor_profiles WHERE verification_status = 'verified') as verified_donors,
         (SELECT COUNT(*) FROM donation_records WHERE verified_status = 'verified') as verified_blood_donations,
         (SELECT COUNT(*) FROM hospitals WHERE is_active = 1) as directory_hospitals`,
    )
    .get() as Record<string, unknown>;

  const recentReceipts = db
    .prepare(
      `SELECT r.receipt_ref, r.issued_at, d.type, d.amount_bdt, d.summary_label
       FROM receipts r
       JOIN donations d ON d.id = r.donation_id
       WHERE d.status = 'succeeded'
       ORDER BY r.issued_at DESC
       LIMIT 6`,
    )
    .all() as Record<string, unknown>[];

  res.json({
    transparency: {
      financial: {
        totalVerifiedBdt: Number(financial.total_verified_bdt || 0),
        totalZakatBdt: Number(financial.total_zakat_bdt || 0),
        totalSadaqahBdt: Number(financial.total_sadaqah_bdt || 0),
        verifiedTransactions: Number(financial.verified_transactions || 0),
        refundedTransactions: Number(financial.refunded_transactions || 0),
        estimatedPatientsSupported: Number(financial.estimated_patients_supported || 0),
      },
      recipients: allocationByRecipient.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        nameBn: String(r.name_bn),
        type: String(r.type),
        category: String(r.category),
        scholarApproved: Boolean(r.scholar_approved),
        allocatedBdt: Number(r.allocated_bdt || 0),
        transactionCount: Number(r.transaction_count || 0),
      })),
      campaigns: campaigns.map((c) => {
        const goal = Number(c.goal_bdt);
        const raised = Number(c.raised_bdt);
        return {
          id: Number(c.id),
          title: String(c.title),
          titleBn: String(c.title_bn),
          category: String(c.category),
          recipientName: String(c.recipient_name),
          goalBdt: goal,
          raisedBdt: raised,
          percentFunded: goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0,
        };
      }),
      cases: cases.map((p) => {
        const needed = Number(p.amount_needed_bdt);
        const raised = Number(p.raised_bdt);
        return {
          id: Number(p.id),
          caseRef: String(p.case_ref),
          title: String(p.title),
          titleBn: String(p.title_bn),
          category: String(p.category),
          anonymisedPatientId: String(p.anonymised_patient_id),
          recipientName: String(p.recipient_name),
          amountNeededBdt: needed,
          raisedBdt: raised,
          percentFunded: needed > 0 ? Math.min(100, Math.round((raised / needed) * 100)) : 0,
        };
      }),
      volunteers: {
        approvedVolunteers: Number(volunteerMetrics.approved_volunteers || 0),
        verifiedHours: Number(volunteerMetrics.verified_hours || 0),
        certificatesIssued: Number(volunteerMetrics.certificates_issued || 0),
      },
      blood: {
        verifiedDonors: Number(bloodMetrics.verified_donors || 0),
        verifiedBloodDonations: Number(bloodMetrics.verified_blood_donations || 0),
        directoryHospitals: Number(bloodMetrics.directory_hospitals || 0),
      },
      recentVerifiedReceipts: recentReceipts.map((r) => ({
        receiptRef: String(r.receipt_ref),
        issuedAt: String(r.issued_at),
        type: String(r.type) as 'zakat' | 'donation',
        amountBdt: Number(r.amount_bdt),
        summaryLabel: String(r.summary_label),
      })),
      generatedAt: new Date().toISOString(),
    },
  });
});

export default router;
