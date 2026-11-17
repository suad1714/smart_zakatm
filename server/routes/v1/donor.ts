import { Router } from 'express';
import { AuthenticatedRequest, requireAuth, requireRole } from '../../middleware/auth';
import { getDb } from '../../db/database';
import { getZakatConfigFromDb, loadDonationById, loadUserDonations } from '../../db/queries';
import { calculateZakat } from '../../../src/domain/zakat';
import { deriveDonorMetrics, filterYearlyZakatStatement } from '../../../src/domain/transactions';
import {
  initiateDonationCheckout,
  PaymentError,
  processVerifiedPaymentCallback,
  verifyWebhookSignature,
} from '../../services/paymentAdapters';
import { generateReceiptPdf, generateYearlyZakatStatementPdf } from '../../services/pdfService';
import { logAuditEvent } from '../../services/auditService';

const router = Router();
router.use(requireAuth, requireRole('donor'));

router.get('/calculations', (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM zakat_calculations WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 20')
    .all(req.user!.id) as Record<string, unknown>[];

  res.json({
    calculations: rows.map((r) => ({
      id: Number(r.id),
      userId: Number(r.user_id),
      cash: Number(r.cash),
      goldGrams: Number(r.gold_g),
      silverGrams: Number(r.silver_g),
      investments: Number(r.investments),
      debts: Number(r.debts),
      zakatableWealth: Number(r.zakatable_wealth),
      netWealth: Number(r.net_wealth),
      zakatDue: Number(r.zakat_due),
      nisabBasis: String(r.nisab_basis),
      nisabThresholdBdt: Number(r.nisab_threshold),
      heldFullLunarYear: Boolean(r.held_full_lunar_year),
      createdAt: String(r.created_at),
    })),
  });
});

router.post('/calculations', (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const config = getZakatConfigFromDb();
  const body = req.body ?? {};

  const result = calculateZakat(
    {
      cash: Number(body.cash || 0),
      goldGrams: Number(body.goldGrams || 0),
      silverGrams: Number(body.silverGrams || 0),
      investments: Number(body.investments || 0),
      debts: Number(body.debts || 0),
      heldFullLunarYear: Boolean(body.heldFullLunarYear),
    },
    config,
  );

  const now = new Date().toISOString();
  const insert = db
    .prepare(
      `INSERT INTO zakat_calculations (
        user_id, cash, gold_g, silver_g, investments, debts,
        zakatable_wealth, net_wealth, zakat_due, nisab_basis, nisab_threshold,
        held_full_lunar_year, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      req.user!.id,
      result.cash,
      result.goldGrams,
      result.silverGrams,
      result.investments,
      result.debts,
      result.zakatableWealth,
      result.netWealth,
      result.zakatDue,
      result.nisabBasis,
      result.nisabThresholdBdt,
      result.heldFullLunarYear ? 1 : 0,
      now,
    );

  res.status(201).json({
    calculation: {
      id: Number(insert.lastInsertRowid),
      userId: req.user!.id,
      ...result,
      createdAt: now,
    },
  });
});

router.get('/dashboard', (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const donations = loadUserDonations(req.user!.id);

  const latestCalc = db
    .prepare('SELECT zakat_due, created_at FROM zakat_calculations WHERE user_id = ? ORDER BY id DESC LIMIT 1')
    .get(req.user!.id) as { zakat_due: number; created_at: string } | undefined;

  const latestZakatDue = latestCalc ? Number(latestCalc.zakat_due) : 0;
  const currentYear = new Date().getUTCFullYear();
  const metrics = deriveDonorMetrics(donations, latestZakatDue, currentYear);

  const activeAutoPay = db
    .prepare(
      `SELECT * FROM auto_pay_plans WHERE user_id = ? AND status IN ('active', 'paused') ORDER BY id DESC LIMIT 1`,
    )
    .get(req.user!.id) as Record<string, unknown> | undefined;

  const succeededDonations = donations.filter((d) => d.status === 'succeeded');
  const recentDonations = succeededDonations.slice(0, 5);

  res.json({
    metrics,
    recentDonations,
    impactDonations: succeededDonations,
    autoPay: activeAutoPay
      ? {
          id: Number(activeAutoPay.id),
          userId: Number(activeAutoPay.user_id),
          title: String(activeAutoPay.title),
          amountBdt: Number(activeAutoPay.amount_bdt),
          schedule: String(activeAutoPay.schedule),
          method: String(activeAutoPay.method),
          nextRunAt: String(activeAutoPay.next_run_at),
          noticeSentAt: activeAutoPay.notice_sent_at ? String(activeAutoPay.notice_sent_at) : null,
          failedAttempts: Number(activeAutoPay.failed_attempts),
          maxRetries: Number(activeAutoPay.max_retries),
          status: String(activeAutoPay.status),
          createdAt: String(activeAutoPay.created_at),
        }
      : null,
  });
});

router.get('/donations', (req: AuthenticatedRequest, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
  const allDonations = loadUserDonations(req.user!.id);
  const succeeded = allDonations.filter((d) => d.status === 'succeeded');

  const db = getDb();
  const latestCalc = db
    .prepare('SELECT zakat_due FROM zakat_calculations WHERE user_id = ? ORDER BY id DESC LIMIT 1')
    .get(req.user!.id) as { zakat_due: number } | undefined;
  const metrics = deriveDonorMetrics(allDonations, latestCalc?.zakat_due ?? 0, new Date().getUTCFullYear());

  const start = (page - 1) * limit;
  const items = succeeded.slice(start, start + limit);

  res.json({
    donations: items,
    metrics,
    total: succeeded.length,
    page,
    limit,
  });
});

router.get('/donations/:id', (req: AuthenticatedRequest, res) => {
  const donationId = Number(req.params.id);
  const donation = loadDonationById(donationId);
  if (!donation) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Receipt not found.' } });
    return;
  }
  // BR-15: Only the receipt owner may view a private receipt
  if (donation.userId !== req.user!.id) {
    res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Only the receipt owner may view this receipt.' } });
    return;
  }
  res.json({ donation });
});

router.get('/donations/:id/pdf', async (req: AuthenticatedRequest, res) => {
  const donationId = Number(req.params.id);
  const donation = loadDonationById(donationId);
  if (!donation || donation.status !== 'succeeded' || !donation.receipt) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Verified receipt not found.' } });
    return;
  }
  if (donation.userId !== req.user!.id) {
    res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Only the receipt owner may download this PDF.' } });
    return;
  }

  const pdfBuffer = await generateReceiptPdf(donation, req.user!.name, {
    phone: req.user!.phone,
    email: req.user!.email,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="SmartZakat-Receipt-${donation.receipt.receiptRef}.pdf"`,
  );
  res.send(pdfBuffer);
});

router.get('/statements/yearly/:year/pdf', async (req: AuthenticatedRequest, res) => {
  const year = Number(req.params.year) || new Date().getUTCFullYear();
  const donations = loadUserDonations(req.user!.id);
  const zakatOnly = filterYearlyZakatStatement(donations, year);

  const pdfBuffer = await generateYearlyZakatStatementPdf(zakatOnly, year, req.user!.name, {
    phone: req.user!.phone,
    email: req.user!.email,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="SmartZakat-Statement-${year}.pdf"`,
  );
  res.send(pdfBuffer);
});

router.post('/donations/checkout', (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body ?? {};
    const result = initiateDonationCheckout({
      userId: req.user!.id,
      type: body.type === 'donation' ? 'donation' : 'zakat',
      amountBdt: Number(body.amountBdt),
      anonymous: Boolean(body.anonymous),
      recurring: Boolean(body.recurring),
      paymentMethod: body.paymentMethod || 'bkash',
      idempotencyKey: String(body.idempotencyKey || ''),
      planId: body.planId ? Number(body.planId) : null,
      allocations: Array.isArray(body.allocations) ? body.allocations : [],
    });

    // Optional Auto-Pay enrollment when requested
    if (body.autoPaySchedule && !result.isDuplicate) {
      const db = getDb();
      const nextRun = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      db.prepare(
        `INSERT INTO auto_pay_plans (
          user_id, title, amount_bdt, schedule, method, next_run_at,
          failed_attempts, max_retries, status, allocations_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 3, 'active', ?, ?)`,
      ).run(
        req.user!.id,
        body.autoPaySchedule === 'monthly' ? 'Monthly Giving' : 'Ramadan 2027',
        Math.round(Number(body.amountBdt)),
        String(body.autoPaySchedule),
        body.paymentMethod || 'bkash',
        nextRun,
        JSON.stringify(body.allocations || []),
        new Date().toISOString(),
      );
      logAuditEvent({
        actorUserId: req.user!.id,
        action: 'AUTOPAY_ENROLLED',
        entityType: 'auto_pay_plan',
        details: { amountBdt: Number(body.amountBdt), schedule: body.autoPaySchedule },
      });
    }

    res.status(201).json(result);
  } catch (err) {
    if (err instanceof PaymentError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'CHECKOUT_ERROR', message: 'Could not initiate payment.' } });
  }
});

router.post('/donations/sandbox-confirm', (req: AuthenticatedRequest, res) => {
  try {
    const { donationId, providerReference, outcome, webhookPayload, webhookSignature } = req.body ?? {};
    const donation = loadDonationById(Number(donationId));
    if (!donation || donation.userId !== req.user!.id) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Pending donation not found.' } });
      return;
    }

    if (!verifyWebhookSignature(String(webhookPayload || ''), String(webhookSignature || ''))) {
      res.status(401).json({
        error: { code: 'INVALID_SIGNATURE', message: 'Signed callback verification failed.' },
      });
      return;
    }

    const validOutcome =
      outcome === 'succeeded' || outcome === 'failed' || outcome === 'cancelled'
        ? outcome
        : 'failed';

    const finalized = processVerifiedPaymentCallback({
      donationId: Number(donationId),
      providerReference: String(providerReference || donation.providerReference || ''),
      outcome: validOutcome,
      actorUserId: req.user!.id,
    });

    res.json(finalized);
  } catch (err) {
    if (err instanceof PaymentError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'CONFIRM_ERROR', message: 'Payment confirmation failed.' } });
  }
});

export default router;
