import { Router } from 'express';
import {
  PaymentError,
  processVerifiedPaymentCallback,
  verifyWebhookSignature,
} from '../../services/zakat/paymentAdapters';

const router = Router();

interface RawBodyRequest extends Express.Request {
  rawBody?: string;
}

router.post('/payments/:provider', (req, res) => {
  const signature = req.header('x-webhook-signature');
  const rawPayload = (req as unknown as RawBodyRequest).rawBody ?? JSON.stringify(req.body ?? {});

  if (!verifyWebhookSignature(rawPayload, signature)) {
    res.status(401).json({
      error: {
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'Payment webhook signature verification failed.',
      },
    });
    return;
  }

  try {
    const { donationId, providerReference, outcome } = req.body ?? {};
    const validOutcome =
      outcome === 'succeeded' || outcome === 'failed' || outcome === 'cancelled'
        ? outcome
        : 'failed';

    const result = processVerifiedPaymentCallback({
      donationId: Number(donationId),
      providerReference: String(providerReference || ''),
      outcome: validOutcome,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof PaymentError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'WEBHOOK_ERROR', message: 'Callback processing failed.' } });
  }
});

export default router;
