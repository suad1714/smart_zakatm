import { Router } from 'express';
import { AuthenticatedRequest, requireRole } from '../../middleware/auth';
import { getDb } from '../../db/database';
import { getZakatConfigFromDb } from '../../db/queries';
import { logAuditEvent } from '../../services/auditService';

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
    .prepare(`SELECT id, title, goal_bdt, raised_bdt FROM campaigns WHERE is_active = 1 ORDER BY id ASC LIMIT 3`)
    .all() as Record<string, unknown>[];

  // Build 7-day donation activity series derived from recent succeeded transactions + baseline slots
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

  const recentAuditLogs = db
    .prepare('SELECT id, action, entity_type, entity_id, created_at FROM audit_logs ORDER BY id DESC LIMIT 10')
    .all() as Record<string, unknown>[];

  res.json({
    metrics: {
      pendingVerification: pendingCases.length,
      readyToDisburseBdt: Number(readyToDisburse.total),
      activeCampaigns: Number(activeCampaignsCount.cnt),
      activeDonorsCount: Number(donorsCount.cnt),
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
    campaignWatch: campaigns.map((c) => {
      const goal = Number(c.goal_bdt);
      const raised = Number(c.raised_bdt);
      return {
        id: Number(c.id),
        title: String(c.title),
        goalBdt: goal,
        raisedBdt: raised,
        percentFunded: goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0,
      };
    }),
    recentAuditLogs,
    config: getZakatConfigFromDb(),
  });
});

router.post('/cases/:id/review', (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const decision = req.body?.decision === 'approve' ? 'verified' : 'rejected';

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
});

router.patch('/config', (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const current = getZakatConfigFromDb();
  const body = req.body ?? {};
  const next = {
    ...current,
    goldPricePerGramBdt: body.goldPricePerGramBdt
      ? Math.max(100, Number(body.goldPricePerGramBdt))
      : current.goldPricePerGramBdt,
    silverPricePerGramBdt: body.silverPricePerGramBdt
      ? Math.max(10, Number(body.silverPricePerGramBdt))
      : current.silverPricePerGramBdt,
    nisabBasis:
      body.nisabBasis === 'gold' || body.nisabBasis === 'silver'
        ? body.nisabBasis
        : current.nisabBasis,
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
});

export default router;
