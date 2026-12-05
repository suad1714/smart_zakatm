import { Router } from 'express';
import { requireFirebaseAuth, type AuthRequest } from '../../middleware/firebaseAuth.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';
import {
  InputValidationError,
  parseFiniteNumber,
  validatePaymentMethod,
} from '../../lib/validation.ts';
import {
  getUserCloudProfileBundle,
  listUserDonationsFromCloudSql,
  listUserZakatCalculationsFromCloudSql,
  recordDonationToCloudSql,
  saveZakatCalculationToCloudSql,
} from '../../db/cloud/repository.ts';

const router = Router();

const cloudLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'cloudsql',
});

router.use(requireFirebaseAuth, cloudLimiter);

router.get('/profile', async (req: AuthRequest, res) => {
  try {
    const uid = req.firebaseUser!.uid;
    const bundle = await getUserCloudProfileBundle(uid);
    res.json(bundle);
  } catch (error) {
    console.error('Failed to fetch Cloud SQL profile:', error instanceof Error ? error.message : 'Unknown error');
    res.status(500).json({
      error: {
        code: 'CLOUD_PROFILE_ERROR',
        message: 'Unable to load your profile data right now.',
      },
    });
  }
});

router.get('/zakat-calculations', async (req: AuthRequest, res) => {
  try {
    const calculations = await listUserZakatCalculationsFromCloudSql(req.firebaseUser!.uid);
    res.json({ calculations });
  } catch (error) {
    console.error('Failed to fetch Zakat calculations:', error instanceof Error ? error.message : 'Unknown error');
    res.status(500).json({
      error: {
        code: 'CLOUD_QUERY_ERROR',
        message: 'Unable to load saved calculations right now.',
      },
    });
  }
});

router.post('/zakat-calculations', async (req: AuthRequest, res) => {
  try {
    const body = req.body ?? {};
    const rawBasis = String(body.nisabBasis || 'silver').trim().toLowerCase();
    if (rawBasis !== 'gold' && rawBasis !== 'silver') {
      throw new InputValidationError('INVALID_NISAB_BASIS', 'Nisab basis must be gold or silver.');
    }

    const saved = await saveZakatCalculationToCloudSql(
      req.firebaseUser!.uid,
      req.firebaseUser!.email || `${req.firebaseUser!.uid}@users.manobshetu.local`,
      req.firebaseUser!.name || 'Manobshetu Member',
      {
        cashBdt: parseFiniteNumber(body.cashBdt ?? body.cash, 'Cash', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        goldGrams: parseFiniteNumber(body.goldGrams, 'Gold (grams)', { min: 0, max: 1_000_000, defaultValue: 0 }),
        silverGrams: parseFiniteNumber(body.silverGrams, 'Silver (grams)', { min: 0, max: 10_000_000, defaultValue: 0 }),
        investmentsBdt: parseFiniteNumber(body.investmentsBdt ?? body.investments, 'Investments', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        businessAssetsBdt: parseFiniteNumber(body.businessAssetsBdt ?? body.businessAssets, 'Business assets', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        debtsBdt: parseFiniteNumber(body.debtsBdt ?? body.debts, 'Debts', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        netWealthBdt: parseFiniteNumber(body.netWealthBdt ?? body.netWealth, 'Net wealth', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        zakatDueBdt: parseFiniteNumber(body.zakatDueBdt ?? body.zakatDue, 'Zakat due', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        nisabBasis: rawBasis,
        nisabThresholdBdt: parseFiniteNumber(body.nisabThresholdBdt, 'Nisab threshold', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
        heldFullLunarYear: Boolean(body.heldFullLunarYear ?? true),
      },
    );
    res.status(201).json({ calculation: saved });
  } catch (error) {
    if (error instanceof InputValidationError) {
      res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
      return;
    }
    console.error('Failed to save Zakat calculation to Cloud SQL:', error instanceof Error ? error.message : 'Unknown error');
    res.status(500).json({
      error: {
        code: 'CLOUD_WRITE_ERROR',
        message: 'Unable to save calculation right now.',
      },
    });
  }
});

router.get('/donations', async (req: AuthRequest, res) => {
  try {
    const items = await listUserDonationsFromCloudSql(req.firebaseUser!.uid);
    res.json({ donations: items });
  } catch (error) {
    console.error('Failed to fetch donations from Cloud SQL:', error instanceof Error ? error.message : 'Unknown error');
    res.status(500).json({
      error: {
        code: 'CLOUD_QUERY_ERROR',
        message: 'Unable to load donation records right now.',
      },
    });
  }
});

router.post('/donations', async (req: AuthRequest, res) => {
  try {
    const body = req.body ?? {};
    const amountBdt = parseFiniteNumber(body.amountBdt, 'Donation amount', { min: 100, max: 100_000_000 });
    const paymentMethod = validatePaymentMethod(body.paymentMethod || 'bkash');
    const summaryLabel = String(body.summaryLabel || 'Verified Allocation').trim().slice(0, 120) || 'Verified Allocation';

    // Never trust client-supplied completion statuses; new direct cloud records start as pending until verified.
    const saved = await recordDonationToCloudSql(
      req.firebaseUser!.uid,
      req.firebaseUser!.email || `${req.firebaseUser!.uid}@users.manobshetu.local`,
      req.firebaseUser!.name || 'Manobshetu Member',
      {
        type: body.type === 'donation' ? 'donation' : 'zakat',
        amountBdt,
        paymentMethod,
        status: 'pending',
        receiptRef: null,
        summaryLabel,
        anonymous: Boolean(body.anonymous),
      },
    );
    res.status(201).json({ donation: saved });
  } catch (error) {
    if (error instanceof InputValidationError) {
      res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
      return;
    }
    console.error('Failed to record donation to Cloud SQL:', error instanceof Error ? error.message : 'Unknown error');
    res.status(500).json({
      error: {
        code: 'CLOUD_WRITE_ERROR',
        message: 'Unable to record donation right now.',
      },
    });
  }
});

export default router;
