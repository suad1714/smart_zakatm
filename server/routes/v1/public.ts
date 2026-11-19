import { Router } from 'express';
import { getDb } from '../../db/database';
import { getZakatConfigFromDb } from '../../db/queries';

const router = Router();

router.get('/config', (_req, res) => {
  res.json({ config: getZakatConfigFromDb() });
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
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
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
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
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

export default router;
