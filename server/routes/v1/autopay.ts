import { Router } from 'express';
import { AuthenticatedRequest, requireAuth, requireRole } from '../../middleware/auth';
import { getDb } from '../../db/sqlite/client';
import { logAuditEvent } from '../../services/auth/auditService';
import {
  ALLOWED_AUTOPAY_SCHEDULES,
  InputValidationError,
  parseFiniteNumber,
  parsePositiveIntId,
  validatePaymentMethod,
} from '../../lib/validation';
import {
  applyAutoPayFailure,
  AUTOPAY_MAX_FAILED_RETRIES,
  canCancelAutoPayBeforeExecution,
  isAutoPayNoticeRequired,
} from '../../../src/domain/transactions';
import { AutoPayPlan, AutoPaySchedule, PaymentMethod } from '../../../src/domain/types';

const router = Router();
router.use(requireAuth, requireRole('donor'));

function mapAutoPay(row: Record<string, unknown>): AutoPayPlan {
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    title: String(row.title),
    amountBdt: Number(row.amount_bdt),
    schedule: String(row.schedule) as AutoPaySchedule,
    method: String(row.method) as PaymentMethod,
    nextRunAt: String(row.next_run_at),
    noticeSentAt: row.notice_sent_at ? String(row.notice_sent_at) : null,
    failedAttempts: Number(row.failed_attempts),
    maxRetries: Number(row.max_retries),
    status: String(row.status) as AutoPayPlan['status'],
    createdAt: String(row.created_at),
  };
}

router.get('/', (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM auto_pay_plans WHERE user_id = ? ORDER BY id DESC')
    .all(req.user!.id) as Record<string, unknown>[];

  const plans = rows.map(mapAutoPay);
  res.json({
    plans: plans.map((p) => ({
      ...p,
      noticeRequiredSoon: isAutoPayNoticeRequired(p),
      canCancelBeforeRun: canCancelAutoPayBeforeExecution(p),
    })),
  });
});

router.patch('/:id', (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const id = parsePositiveIntId(req.params.id, 'Auto-Pay plan ID');
    const existing = db
      .prepare('SELECT * FROM auto_pay_plans WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Auto-Pay plan not found.' } });
      return;
    }

    const body = req.body ?? {};
    const amountBdt =
      body.amountBdt !== undefined
        ? Math.round(parseFiniteNumber(body.amountBdt, 'Auto-Pay amount', { min: 100, max: 100_000_000 }))
        : Number(existing.amount_bdt);
    const method =
      body.method !== undefined ? validatePaymentMethod(body.method) : String(existing.method);
    const schedule =
      body.schedule !== undefined ? String(body.schedule).trim() : String(existing.schedule);
    if (!(ALLOWED_AUTOPAY_SCHEDULES as readonly string[]).includes(schedule)) {
      throw new InputValidationError('INVALID_SCHEDULE', 'Unsupported Auto-Pay schedule.');
    }
    const status =
      body.status === 'active' || body.status === 'paused' || body.status === 'cancelled'
        ? body.status
        : String(existing.status);

    db.prepare(
      `UPDATE auto_pay_plans SET amount_bdt = ?, method = ?, schedule = ?, status = ? WHERE id = ?`,
    ).run(amountBdt, method, schedule, status, id);

    logAuditEvent({
      actorUserId: req.user!.id,
      action: 'AUTOPAY_UPDATED',
      entityType: 'auto_pay_plan',
      entityId: id,
      details: { amountBdt, method, schedule, status },
    });

    const updated = db.prepare('SELECT * FROM auto_pay_plans WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ plan: mapAutoPay(updated) });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to update Auto-Pay plan.' } });
  }
});

router.post('/:id/cancel', (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const id = parsePositiveIntId(req.params.id, 'Auto-Pay plan ID');
    const existing = db
      .prepare('SELECT * FROM auto_pay_plans WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Auto-Pay plan not found.' } });
      return;
    }

    const mapped = mapAutoPay(existing);
    if (!canCancelAutoPayBeforeExecution(mapped)) {
      res.status(400).json({ error: { code: 'CANNOT_CANCEL', message: 'Plan is already cancelled or executed.' } });
      return;
    }

    db.prepare(`UPDATE auto_pay_plans SET status = 'cancelled' WHERE id = ?`).run(id);
    logAuditEvent({
      actorUserId: req.user!.id,
      action: 'AUTOPAY_CANCELLED',
      entityType: 'auto_pay_plan',
      entityId: id,
    });

    const updated = db.prepare('SELECT * FROM auto_pay_plans WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ plan: mapAutoPay(updated) });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to cancel Auto-Pay plan.' } });
  }
});

router.post('/:id/simulate-notice', (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const id = parsePositiveIntId(req.params.id, 'Auto-Pay plan ID');
    const existing = db
      .prepare('SELECT * FROM auto_pay_plans WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Auto-Pay plan not found.' } });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE auto_pay_plans SET notice_sent_at = ? WHERE id = ?').run(now, id);
    const updated = db.prepare('SELECT * FROM auto_pay_plans WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({
      plan: mapAutoPay(updated),
      noticeMessage: `Advance 3-day notice logged at ${now}. You may cancel before execution.`,
    });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to record notice.' } });
  }
});

router.post('/:id/simulate-failure', (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const id = parsePositiveIntId(req.params.id, 'Auto-Pay plan ID');
    const existing = db
      .prepare('SELECT * FROM auto_pay_plans WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Auto-Pay plan not found.' } });
      return;
    }

    const current = mapAutoPay(existing);
    if (current.failedAttempts >= AUTOPAY_MAX_FAILED_RETRIES) {
      res.status(400).json({
        error: {
          code: 'MAX_RETRIES_REACHED',
          message: 'Failed Auto-Pay retries cannot exceed three attempts (SRS BR-17).',
        },
      });
      return;
    }

    const next = applyAutoPayFailure(current);
    db.prepare('UPDATE auto_pay_plans SET failed_attempts = ?, status = ? WHERE id = ?').run(
      next.failedAttempts,
      next.status,
      id,
    );
    res.json({ plan: next });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to update retry status.' } });
  }
});

export default router;
