import { Router } from 'express';
import { requireFirebaseAuth, type AuthRequest } from '../../middleware/firebaseAuth.ts';
import {
  getUserCloudProfileBundle,
  listUserDonationsFromCloudSql,
  listUserZakatCalculationsFromCloudSql,
  recordDonationToCloudSql,
  saveZakatCalculationToCloudSql,
} from '../../db/cloud/repository.ts';

const router = Router();
router.use(requireFirebaseAuth);

router.get('/profile', async (req: AuthRequest, res) => {
  try {
    const uid = req.firebaseUser!.uid;
    const bundle = await getUserCloudProfileBundle(uid);
    res.json(bundle);
  } catch (error) {
    console.error('Failed to fetch Cloud SQL profile:', error);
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
    console.error('Failed to fetch Zakat calculations:', error);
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
    const saved = await saveZakatCalculationToCloudSql(
      req.firebaseUser!.uid,
      req.firebaseUser!.email || `${req.firebaseUser!.uid}@users.manobshetu.local`,
      req.firebaseUser!.name || 'Manobshetu Member',
      {
        cashBdt: Number(body.cashBdt || body.cash || 0),
        goldGrams: Number(body.goldGrams || 0),
        silverGrams: Number(body.silverGrams || 0),
        investmentsBdt: Number(body.investmentsBdt || body.investments || 0),
        businessAssetsBdt: Number(body.businessAssetsBdt || body.businessAssets || 0),
        debtsBdt: Number(body.debtsBdt || body.debts || 0),
        netWealthBdt: Number(body.netWealthBdt || body.netWealth || 0),
        zakatDueBdt: Number(body.zakatDueBdt || body.zakatDue || 0),
        nisabBasis: String(body.nisabBasis || 'silver'),
        nisabThresholdBdt: Number(body.nisabThresholdBdt || 0),
        heldFullLunarYear: Boolean(body.heldFullLunarYear ?? true),
      },
    );
    res.status(201).json({ calculation: saved });
  } catch (error) {
    console.error('Failed to save Zakat calculation to Cloud SQL:', error);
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
    console.error('Failed to fetch donations from Cloud SQL:', error);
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
    const amountBdt = Number(body.amountBdt);
    if (!Number.isFinite(amountBdt) || amountBdt <= 0) {
      res.status(400).json({
        error: { code: 'INVALID_AMOUNT', message: 'Donation amount must be a positive number.' },
      });
      return;
    }
    const saved = await recordDonationToCloudSql(
      req.firebaseUser!.uid,
      req.firebaseUser!.email || `${req.firebaseUser!.uid}@users.manobshetu.local`,
      req.firebaseUser!.name || 'Manobshetu Member',
      {
        type: body.type === 'donation' ? 'donation' : 'zakat',
        amountBdt,
        paymentMethod: String(body.paymentMethod || 'bkash'),
        status: String(body.status || 'succeeded'),
        receiptRef: body.receiptRef ? String(body.receiptRef) : null,
        summaryLabel: String(body.summaryLabel || 'Verified Allocation'),
        anonymous: Boolean(body.anonymous),
      },
    );
    res.status(201).json({ donation: saved });
  } catch (error) {
    console.error('Failed to record donation to Cloud SQL:', error);
    res.status(500).json({
      error: {
        code: 'CLOUD_WRITE_ERROR',
        message: 'Unable to record donation right now.',
      },
    });
  }
});

export default router;
