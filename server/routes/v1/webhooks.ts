import { Router } from 'express';
import { createRateLimiter } from '../../middleware/rateLimit';
import { InputValidationError, parsePositiveIntId, validatePaymentMethod } from '../../lib/validation';
import { logSecurityEvent } from '../../services/auth/auditService';
import {
  PaymentError,
  processVerifiedPaymentCallback,
  verifyWebhookSignature,
} from '../../services/zakat/paymentAdapters';

const router = Router();

const webhookLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyPrefix: 'payment_webhook',
});

interface RawBodyRequest extends Express.Request {
  rawBody?: string;
}

router.post('/payments/:provider', webhookLimiter, (req, res) => {
  try {
    validatePaymentMethod(req.params.provider, 'webhook provider');
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(400).json({ error: { code: 'INVALID_PROVIDER', message: 'Unsupported payment provider.' } });
    return;
  }

  const signature = req.header('x-webhook-signature');
  const rawPayload = (req as unknown as RawBodyRequest).rawBody ?? JSON.stringify(req.body ?? {});

  if (!verifyWebhookSignature(rawPayload, signature)) {
    logSecurityEvent({
      event: 'INVALID_WEBHOOK_SIGNATURE',
      severity: 'high',
      path: req.originalUrl,
      ip: req.ip || req.socket.remoteAddress || 'unknown',
    });
    res.status(401).json({
      error: {
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'Payment webhook signature verification failed.',
      },
    });
    return;
  }

  try {
    const { donationId: rawDonationId, providerReference, outcome } = req.body ?? {};
    const donationId = parsePositiveIntId(rawDonationId, 'donation ID');
    const validOutcome =
      outcome === 'succeeded' || outcome === 'failed' || outcome === 'cancelled'
        ? outcome
        : 'failed';

    const result = processVerifiedPaymentCallback({
      donationId,
      providerReference: String(providerReference || ''),
      outcome: validOutcome,
    });
    res.json(result);
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err instanceof PaymentError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'WEBHOOK_ERROR', message: 'Callback processing failed.' } });
  }
});

export default router;
