import { Router } from 'express';
import { serverConfig } from '../../config';
import { AuthenticatedRequest, requireAuth, requireRole } from '../../middleware/auth';
import { getDb } from '../../db/sqlite/client';
import { getZakatConfigFromDb, loadDonationById, loadUserDonations } from '../../db/sqlite/queries';
import { calculateZakat } from '../../../src/domain/zakat';
import { deriveDonorMetrics, filterYearlyZakatStatement } from '../../../src/domain/transactions';
import {
  buildZakatHistorySummary,
  validateZakatHistoryFilter,
  type ZakatHistoryExportScope,
} from '../../../src/domain/zakatSummary';
import {
  initiateDonationCheckout,
  PaymentError,
  processVerifiedPaymentCallback,
  verifyWebhookSignature,
} from '../../services/zakat/paymentAdapters';
import {
  generateReceiptPdf,
  generateYearlyZakatStatementPdf,
  generateZakatHistorySummaryPdf,
} from '../../services/zakat/pdfService';
import { logAuditEvent } from '../../services/auth/auditService';
import {
  ALLOWED_AUTOPAY_SCHEDULES,
  InputValidationError,
  parseFiniteNumber,
  parsePaginationParam,
  parsePositiveIntId,
  validatePaymentMethod,
} from '../../lib/validation';
import { isCloudSqlConfigured } from '../../db/cloud/client.ts';
import {
  recordDonationToCloudSql,
  saveZakatCalculationToCloudSql,
} from '../../db/cloud/repository.ts';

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
      businessAssets: Number(r.business_assets || 0),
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

router.post('/calculations', async (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const config = getZakatConfigFromDb();
    const body = req.body ?? {};

    const result = calculateZakat(
      {
        cash: parseFiniteNumber(body.cash, 'Cash', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        goldGrams: parseFiniteNumber(body.goldGrams, 'Gold (grams)', { min: 0, max: 1_000_000, defaultValue: 0 }),
        silverGrams: parseFiniteNumber(body.silverGrams, 'Silver (grams)', { min: 0, max: 10_000_000, defaultValue: 0 }),
        investments: parseFiniteNumber(body.investments, 'Investments', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        businessAssets: parseFiniteNumber(body.businessAssets, 'Business assets', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        debts: parseFiniteNumber(body.debts, 'Debts', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        heldFullLunarYear: Boolean(body.heldFullLunarYear),
      },
      config,
    );

    const now = new Date().toISOString();
    const insert = db
      .prepare(
        `INSERT INTO zakat_calculations (
          user_id, cash, gold_g, silver_g, investments, business_assets, debts,
          zakatable_wealth, net_wealth, zakat_due, nisab_basis, nisab_threshold,
          held_full_lunar_year, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        req.user!.id,
        result.cash,
        result.goldGrams,
        result.silverGrams,
        result.investments,
        result.businessAssets,
        result.debts,
        result.zakatableWealth,
        result.netWealth,
        result.zakatDue,
        result.nisabBasis,
        result.nisabThresholdBdt,
        result.heldFullLunarYear ? 1 : 0,
        now,
      );

    if (isCloudSqlConfigured()) {
      try {
        await saveZakatCalculationToCloudSql(
          `user:${req.user!.email.toLowerCase()}`,
          req.user!.email,
          req.user!.name,
          {
            cashBdt: result.cash,
            goldGrams: result.goldGrams,
            silverGrams: result.silverGrams,
            investmentsBdt: result.investments,
            businessAssetsBdt: result.businessAssets,
            debtsBdt: result.debts,
            netWealthBdt: result.netWealth,
            zakatDueBdt: result.zakatDue,
            nisabBasis: result.nisabBasis,
            nisabThresholdBdt: result.nisabThresholdBdt,
            heldFullLunarYear: result.heldFullLunarYear,
          },
        );
      } catch (cloudErr) {
        console.error('Cloud SQL calculation sync failed:', cloudErr instanceof Error ? cloudErr.message : 'Unknown error');
      }
    }

    res.status(201).json({
      calculation: {
        id: Number(insert.lastInsertRowid),
        userId: req.user!.id,
        ...result,
        createdAt: now,
      },
    });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'CALCULATION_ERROR', message: 'Unable to save Zakat calculation.' } });
  }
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
  const statusCounts = {
    verified: succeededDonations.length,
    pending: donations.filter((d) => d.status === 'pending').length,
    failed: donations.filter((d) => d.status === 'failed' || d.status === 'cancelled').length,
    refunded: donations.filter((d) => d.status === 'refunded').length,
  };
  const totalZakatAllTimeBdt = succeededDonations
    .filter((d) => d.type === 'zakat')
    .reduce((sum, d) => sum + d.amountBdt, 0);
  const totalSadaqahAllTimeBdt = succeededDonations
    .filter((d) => d.type === 'donation')
    .reduce((sum, d) => sum + d.amountBdt, 0);

  res.json({
    metrics: {
      ...metrics,
      totalZakatAllTimeBdt,
      totalSadaqahAllTimeBdt,
      statusCounts,
    },
    recentDonations,
    allDonations: donations.slice(0, 30),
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
  const page = parsePaginationParam(req.query.page, 1, 1, 10_000);
  const limit = parsePaginationParam(req.query.limit, 20, 1, 50);
  const statusFilter = String(req.query.status || 'succeeded');
  const allDonations = loadUserDonations(req.user!.id);
  const filtered =
    statusFilter === 'all'
      ? allDonations
      : allDonations.filter((d) => d.status === statusFilter);

  const db = getDb();
  const latestCalc = db
    .prepare('SELECT zakat_due FROM zakat_calculations WHERE user_id = ? ORDER BY id DESC LIMIT 1')
    .get(req.user!.id) as { zakat_due: number } | undefined;
  const metrics = deriveDonorMetrics(allDonations, latestCalc?.zakat_due ?? 0, new Date().getUTCFullYear());

  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit);

  res.json({
    donations: items,
    metrics,
    total: filtered.length,
    page,
    limit,
  });
});

router.get('/donations/:id', (req: AuthenticatedRequest, res) => {
  try {
    const donationId = parsePositiveIntId(req.params.id, 'donation ID');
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
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to load receipt.' } });
  }
});

router.get('/donations/:id/pdf', async (req: AuthenticatedRequest, res) => {
  try {
    const donationId = parsePositiveIntId(req.params.id, 'donation ID');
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
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'PDF_ERROR', message: 'Unable to generate receipt PDF.' } });
  }
});

router.get('/statements/yearly/:year/pdf', async (req: AuthenticatedRequest, res) => {
  try {
    const year = parseFiniteNumber(req.params.year, 'Statement year', { min: 2020, max: 2100 });
    const donations = loadUserDonations(req.user!.id);
    const zakatOnly = filterYearlyZakatStatement(donations, Math.trunc(year));

    const pdfBuffer = await generateYearlyZakatStatementPdf(zakatOnly, Math.trunc(year), req.user!.name, {
      phone: req.user!.phone,
      email: req.user!.email,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="SmartZakat-Statement-${Math.trunc(year)}.pdf"`,
    );
    res.send(pdfBuffer);
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'PDF_ERROR', message: 'Unable to generate yearly statement PDF.' } });
  }
});

router.get('/zakat-history/pdf', async (req: AuthenticatedRequest, res) => {
  try {
    const rawScope = String(req.query.scope || 'all').toLowerCase();
    const scope: ZakatHistoryExportScope =
      rawScope === 'year' || rawScope === 'custom' ? rawScope : 'all';
    const year = req.query.year ? Number(req.query.year) : undefined;
    const fromDate = typeof req.query.from === 'string' ? req.query.from.trim() : undefined;
    const toDate = typeof req.query.to === 'string' ? req.query.to.trim() : undefined;

    const validationError = validateZakatHistoryFilter({ scope, year, fromDate, toDate });
    if (validationError) {
      res.status(400).json({ error: { code: 'INVALID_FILTER', message: validationError } });
      return;
    }

    const db = getDb();
    const donations = loadUserDonations(req.user!.id);
    const latestCalcRow = db
      .prepare(
        `SELECT zakat_due, net_wealth, nisab_basis, nisab_threshold, created_at
         FROM zakat_calculations
         WHERE user_id = ?
         ORDER BY id DESC LIMIT 1`,
      )
      .get(req.user!.id) as Record<string, unknown> | undefined;

    const latestCalc = latestCalcRow
      ? {
          zakatDue: Number(latestCalcRow.zakat_due || 0),
          netWealth: Number(latestCalcRow.net_wealth || 0),
          nisabBasis: String(latestCalcRow.nisab_basis || 'silver'),
          nisabThresholdBdt: Number(latestCalcRow.nisab_threshold || 0),
          createdAt: String(latestCalcRow.created_at || ''),
        }
      : null;

    const summary = buildZakatHistorySummary(donations, latestCalc, {
      scope,
      year,
      fromDate,
      toDate,
    });

    const pdfBuffer = await generateZakatHistorySummaryPdf(summary, req.user!.name, {
      phone: req.user!.phone,
      email: req.user!.email,
    });

    logAuditEvent({
      actorUserId: req.user!.id,
      action: 'ZAKAT_HISTORY_PDF_EXPORTED',
      entityType: 'zakat_history_summary',
      details: {
        scope,
        periodCode: summary.periodCode,
        transactionCount: summary.transactionCount,
        totalZakatPaidBdt: summary.totalZakatPaidBdt,
      },
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Manobshetu-Zakat-History-${summary.filenameSlug}.pdf"`,
    );
    res.send(pdfBuffer);
  } catch {
    res.status(500).json({ error: { code: 'PDF_ERROR', message: 'Unable to export Zakat history PDF.' } });
  }
});

router.post('/donations/checkout', (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body ?? {};
    const amountBdt = parseFiniteNumber(body.amountBdt, 'Donation amount', { min: 100, max: 100_000_000 });
    const paymentMethod = validatePaymentMethod(body.paymentMethod || 'bkash');
    const planId = body.planId !== undefined && body.planId !== null && body.planId !== ''
      ? parsePositiveIntId(body.planId, 'Ramadan plan ID')
      : null;

    const db = getDb();
    if (planId !== null) {
      const ownPlan = db
        .prepare('SELECT id FROM ramadan_plans WHERE id = ? AND user_id = ?')
        .get(planId, req.user!.id);
      if (!ownPlan) {
        res.status(403).json({
          error: { code: 'FORBIDDEN', message: 'You cannot link a donation to another user’s Ramadan plan.' },
        });
        return;
      }
    }

    if (body.autoPaySchedule !== undefined && body.autoPaySchedule !== null && body.autoPaySchedule !== '') {
      if (!(ALLOWED_AUTOPAY_SCHEDULES as readonly string[]).includes(String(body.autoPaySchedule))) {
        throw new InputValidationError('INVALID_SCHEDULE', 'Unsupported Auto-Pay schedule.');
      }
    }

    const result = initiateDonationCheckout({
      userId: req.user!.id,
      type: body.type === 'donation' ? 'donation' : 'zakat',
      amountBdt,
      anonymous: Boolean(body.anonymous),
      recurring: Boolean(body.recurring),
      paymentMethod,
      idempotencyKey: String(body.idempotencyKey || ''),
      planId,
      allocations: Array.isArray(body.allocations) ? body.allocations : [],
    });

    // Optional Auto-Pay enrollment when requested
    if (body.autoPaySchedule && !result.isDuplicate) {
      const nextRun = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      db.prepare(
        `INSERT INTO auto_pay_plans (
          user_id, title, amount_bdt, schedule, method, next_run_at,
          failed_attempts, max_retries, status, allocations_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 3, 'active', ?, ?)`,
      ).run(
        req.user!.id,
        body.autoPaySchedule === 'monthly' ? 'Monthly Giving' : 'Ramadan 2027',
        Math.round(amountBdt),
        String(body.autoPaySchedule),
        paymentMethod,
        nextRun,
        JSON.stringify(body.allocations || []),
        new Date().toISOString(),
      );
      logAuditEvent({
        actorUserId: req.user!.id,
        action: 'AUTOPAY_ENROLLED',
        entityType: 'auto_pay_plan',
        details: { amountBdt, schedule: body.autoPaySchedule },
      });
    }

    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err instanceof PaymentError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'CHECKOUT_ERROR', message: 'Could not initiate payment.' } });
  }
});

router.post('/donations/sandbox-confirm', async (req: AuthenticatedRequest, res) => {
  try {
    if (serverConfig.paymentMode === 'live') {
      res.status(403).json({
        error: {
          code: 'SANDBOX_DISABLED',
          message: 'Sandbox confirmation is disabled while live payment verification is active.',
        },
      });
      return;
    }

    const { donationId: rawDonationId, providerReference, outcome, webhookPayload, webhookSignature } = req.body ?? {};
    const donationId = parsePositiveIntId(rawDonationId, 'donation ID');
    const donation = loadDonationById(donationId);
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

    // Bind signed payload strictly to this exact donation & provider reference
    try {
      const signed = JSON.parse(String(webhookPayload || '{}')) as {
        donationId?: number;
        providerReference?: string;
      };
      if (
        Number(signed.donationId) !== donation.id ||
        (donation.providerReference && String(signed.providerReference) !== donation.providerReference)
      ) {
        res.status(401).json({
          error: { code: 'PAYLOAD_MISMATCH', message: 'Signed callback does not match this transaction.' },
        });
        return;
      }
    } catch {
      res.status(400).json({ error: { code: 'INVALID_PAYLOAD', message: 'Malformed webhook payload.' } });
      return;
    }

    const validOutcome =
      outcome === 'succeeded' || outcome === 'failed' || outcome === 'cancelled'
        ? outcome
        : 'failed';

    const finalized = processVerifiedPaymentCallback({
      donationId,
      providerReference: String(providerReference || donation.providerReference || ''),
      outcome: validOutcome,
      actorUserId: req.user!.id,
    });

    if (isCloudSqlConfigured() && finalized.status === 'succeeded') {
      try {
        await recordDonationToCloudSql(
          `user:${req.user!.email.toLowerCase()}`,
          req.user!.email,
          req.user!.name,
          {
            type: donation.type,
            amountBdt: donation.amountBdt,
            paymentMethod: donation.paymentMethod,
            status: finalized.status,
            receiptRef: finalized.receiptRef ?? null,
            summaryLabel: donation.summaryLabel,
            anonymous: donation.anonymous,
          },
        );
      } catch (cloudErr) {
        console.error('Cloud SQL donation sync failed:', cloudErr instanceof Error ? cloudErr.message : 'Unknown error');
      }
    }

    res.json(finalized);
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err instanceof PaymentError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'CONFIRM_ERROR', message: 'Payment confirmation failed.' } });
  }
});

export default router;
