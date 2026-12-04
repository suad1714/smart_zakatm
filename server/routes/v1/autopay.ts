import { Router } from 'express';
import { AuthenticatedRequest, requireAuth, requireRole } from '../../middleware/auth';
import { getDb } from '../../db/sqlite/client';
import { logAuditEvent } from '../../services/auth/auditService';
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
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db
    .prepare('SELECT * FROM auto_pay_plans WHERE id = ? AND user_id = ?')
    .get(id, req.user!.id) as Record<string, unknown> | undefined;

  if (!existing) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Auto-Pay plan not found.' } });
    return;
  }

  const body = req.body ?? {};
  const amountBdt = body.amountBdt !== undefined ? Math.max(100, Math.round(Number(body.amountBdt))) : Number(existing.amount_bdt);
  const method = body.method ? String(body.method) : String(existing.method);
  const schedule = body.schedule ? String(body.schedule) : String(existing.schedule);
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
});

router.post('/:id/cancel', (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const id = Number(req.params.id);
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
});

router.post('/:id/simulate-notice', (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const id = Number(req.params.id);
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
});

router.post('/:id/simulate-failure', (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const id = Number(req.params.id);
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
});

export default router;
