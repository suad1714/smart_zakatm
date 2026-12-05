import { Router } from 'express';
import { AuthenticatedRequest, requireAuth, requireRole } from '../../middleware/auth';
import { getDb } from '../../db/sqlite/client';
import { getZakatConfigFromDb, loadUserDonations } from '../../db/sqlite/queries';
import { computeRamadanPlanProgress } from '../../../src/domain/transactions';
import { logAuditEvent } from '../../services/auth/auditService';
import { RamadanPlan, Reminder } from '../../../src/domain/types';
import {
  InputValidationError,
  parseFiniteNumber,
  parsePositiveIntId,
} from '../../lib/validation';

const router = Router();
router.use(requireAuth, requireRole('donor'));

function loadPlanForUser(userId: number, year: number): RamadanPlan | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM ramadan_plans WHERE user_id = ? AND year = ? ORDER BY id DESC LIMIT 1')
    .get(userId, year) as Record<string, unknown> | undefined;

  if (!row) return null;

  let linkedZakatDueBdt: number | null = null;
  if (row.saved_zakat_calculation_id) {
    const calc = db
      .prepare('SELECT zakat_due FROM zakat_calculations WHERE id = ? AND user_id = ?')
      .get(Number(row.saved_zakat_calculation_id), userId) as { zakat_due: number } | undefined;
    linkedZakatDueBdt = calc ? Number(calc.zakat_due) : null;
  }

  const reminderRows = db
    .prepare('SELECT * FROM reminders WHERE plan_id = ? AND user_id = ? ORDER BY id ASC')
    .all(Number(row.id), userId) as Record<string, unknown>[];

  const reminders: Reminder[] = reminderRows.map((r) => ({
    id: Number(r.id),
    userId: Number(r.user_id),
    planId: Number(r.plan_id),
    label: String(r.label),
    channel: String(r.channel) as Reminder['channel'],
    scheduledAt: String(r.scheduled_at),
    status: String(r.status) as Reminder['status'],
    consent: Boolean(r.consent),
    createdAt: String(r.created_at),
  }));

  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    year: Number(row.year),
    targetAmountBdt: Number(row.target_amount_bdt),
    plannedAmountBdt: Number(row.planned_amount_bdt),
    savedZakatCalculationId: row.saved_zakat_calculation_id
      ? Number(row.saved_zakat_calculation_id)
      : null,
    linkedZakatDueBdt,
    status: String(row.status) as RamadanPlan['status'],
    notes: String(row.notes),
    updatedAt: String(row.updated_at),
    reminders,
  };
}

router.get('/ramadan', (req: AuthenticatedRequest, res) => {
  try {
    const config = getZakatConfigFromDb();
    const year = Math.trunc(
      parseFiniteNumber(req.query.year ?? config.ramadanYear, 'Year', { min: 2020, max: 2100 }),
    );
    const db = getDb();

    let plan = loadPlanForUser(req.user!.id, year);
    if (!plan) {
      // Initialize an empty draft plan view without forcing fake target obligations
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO ramadan_plans (user_id, year, target_amount_bdt, planned_amount_bdt, saved_zakat_calculation_id, status, notes, updated_at)
         VALUES (?, ?, 0, 0, NULL, 'active', '', ?)`,
      ).run(req.user!.id, year, now);
      plan = loadPlanForUser(req.user!.id, year)!;
    }

    const donations = loadUserDonations(req.user!.id);
    const progress = computeRamadanPlanProgress(plan, donations);

    const savedCalculations = db
      .prepare('SELECT id, zakat_due, net_wealth, created_at FROM zakat_calculations WHERE user_id = ? ORDER BY id DESC LIMIT 10')
      .all(req.user!.id) as Record<string, unknown>[];

    res.json({
      plan,
      progress,
      calendar: {
        year: config.ramadanYear,
        startDate: config.ramadanStartDate,
        endDate: config.ramadanEndDate,
        note: 'Ramadan dates depend on local moon sighting and administrator-configured calendar settings.',
      },
      savedCalculations: savedCalculations.map((c) => ({
        id: Number(c.id),
        zakatDue: Number(c.zakat_due),
        netWealth: Number(c.net_wealth),
        createdAt: String(c.created_at),
      })),
    });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to load Ramadan plan.' } });
  }
});

router.put('/ramadan', (req: AuthenticatedRequest, res) => {
  try {
    const config = getZakatConfigFromDb();
    const body = req.body ?? {};
    const year = Math.trunc(
      parseFiniteNumber(body.year ?? config.ramadanYear, 'Year', { min: 2020, max: 2100 }),
    );
    const targetAmountBdt = Math.round(
      parseFiniteNumber(body.targetAmountBdt, 'Target amount', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
    );
    const plannedAmountBdt = Math.round(
      parseFiniteNumber(body.plannedAmountBdt, 'Planned amount', { min: 0, max: 1_000_000_000, defaultValue: 0 }),
    );
    const savedCalcId =
      body.savedZakatCalculationId !== undefined &&
      body.savedZakatCalculationId !== null &&
      body.savedZakatCalculationId !== ''
        ? parsePositiveIntId(body.savedZakatCalculationId, 'saved calculation ID')
        : null;
    const notes = String(body.notes || '').slice(0, 500);
    const now = new Date().toISOString();

    const db = getDb();
    if (savedCalcId !== null) {
      const ownCalc = db
        .prepare('SELECT id FROM zakat_calculations WHERE id = ? AND user_id = ?')
        .get(savedCalcId, req.user!.id);
      if (!ownCalc) {
        res.status(403).json({
          error: {
            code: 'FORBIDDEN',
            message: 'You cannot link another user’s Zakat calculation to your Ramadan plan.',
          },
        });
        return;
      }
    }

    const existing = db
      .prepare('SELECT id FROM ramadan_plans WHERE user_id = ? AND year = ?')
      .get(req.user!.id, year) as { id: number } | undefined;

    if (existing) {
      db.prepare(
        `UPDATE ramadan_plans
         SET target_amount_bdt = ?, planned_amount_bdt = ?, saved_zakat_calculation_id = ?, notes = ?, updated_at = ?
         WHERE id = ?`,
      ).run(targetAmountBdt, plannedAmountBdt, savedCalcId, notes, now, existing.id);
    } else {
      db.prepare(
        `INSERT INTO ramadan_plans (user_id, year, target_amount_bdt, planned_amount_bdt, saved_zakat_calculation_id, status, notes, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      ).run(req.user!.id, year, targetAmountBdt, plannedAmountBdt, savedCalcId, notes, now);
    }

    const plan = loadPlanForUser(req.user!.id, year)!;
    const donations = loadUserDonations(req.user!.id);
    res.json({ plan, progress: computeRamadanPlanProgress(plan, donations) });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to update Ramadan plan.' } });
  }
});

router.post('/ramadan/reminders', (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body ?? {};
    const consent = Boolean(body.consent);
    // BR-21: reminders require explicit user consent
    if (!consent) {
      res.status(400).json({
        error: {
          code: 'CONSENT_REQUIRED',
          message: 'Explicit opt-in consent is required to schedule reminders.',
        },
      });
      return;
    }

    const db = getDb();
    const planId = parsePositiveIntId(body.planId, 'Ramadan plan ID');
    const plan = db
      .prepare('SELECT id FROM ramadan_plans WHERE id = ? AND user_id = ?')
      .get(planId, req.user!.id);
    if (!plan) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Ramadan plan not found.' } });
      return;
    }

    const channel =
      body.channel === 'sms' || body.channel === 'in_app' ? body.channel : 'email';
    const label = String(body.label || 'Ramadan Zakat reminder').trim().slice(0, 140) || 'Ramadan Zakat reminder';
    const scheduledAt = String(body.scheduledAt || new Date(Date.now() + 7 * 86400000).toISOString()).trim();
    if (Number.isNaN(new Date(scheduledAt).getTime())) {
      throw new InputValidationError('INVALID_DATE', 'Reminder scheduled date is invalid.');
    }
    const now = new Date().toISOString();

    const insert = db
      .prepare(
        `INSERT INTO reminders (user_id, plan_id, label, channel, scheduled_at, status, consent, created_at)
         VALUES (?, ?, ?, ?, ?, 'active', 1, ?)`,
      )
      .run(req.user!.id, planId, label, channel, scheduledAt, now);

    logAuditEvent({
      actorUserId: req.user!.id,
      action: 'REMINDER_CREATED',
      entityType: 'reminder',
      entityId: Number(insert.lastInsertRowid),
      details: { channel, scheduledAt },
    });

    res.status(201).json({
      reminder: {
        id: Number(insert.lastInsertRowid),
        userId: req.user!.id,
        planId,
        label,
        channel,
        scheduledAt,
        status: 'active',
        consent: true,
        createdAt: now,
      },
    });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to create reminder.' } });
  }
});

router.patch('/ramadan/reminders/:id', (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const id = parsePositiveIntId(req.params.id, 'reminder ID');
    const existing = db
      .prepare('SELECT * FROM reminders WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Reminder not found.' } });
      return;
    }

    const body = req.body ?? {};
    const label = body.label ? String(body.label).trim().slice(0, 140) : String(existing.label);
    const channel =
      body.channel === 'email' || body.channel === 'sms' || body.channel === 'in_app'
        ? body.channel
        : String(existing.channel);
    const scheduledAt = body.scheduledAt ? String(body.scheduledAt).trim() : String(existing.scheduled_at);
    if (Number.isNaN(new Date(scheduledAt).getTime())) {
      throw new InputValidationError('INVALID_DATE', 'Reminder scheduled date is invalid.');
    }
    const status =
      body.status === 'active' || body.status === 'paused' || body.status === 'disabled'
        ? body.status
        : String(existing.status);

    db.prepare(
      `UPDATE reminders SET label = ?, channel = ?, scheduled_at = ?, status = ? WHERE id = ?`,
    ).run(label, channel, scheduledAt, status, id);

    logAuditEvent({
      actorUserId: req.user!.id,
      action: 'REMINDER_UPDATED',
      entityType: 'reminder',
      entityId: id,
      details: { status, channel },
    });

    res.json({
      reminder: {
        id,
        userId: req.user!.id,
        planId: Number(existing.plan_id),
        label,
        channel,
        scheduledAt,
        status,
        consent: Boolean(existing.consent),
        createdAt: String(existing.created_at),
      },
    });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to update reminder.' } });
  }
});

router.delete('/ramadan/reminders/:id', (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const id = parsePositiveIntId(req.params.id, 'reminder ID');
    const result = db.prepare('DELETE FROM reminders WHERE id = ? AND user_id = ?').run(id, req.user!.id);
    if (result.changes === 0) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Reminder not found.' } });
      return;
    }
    logAuditEvent({
      actorUserId: req.user!.id,
      action: 'REMINDER_DELETED',
      entityType: 'reminder',
      entityId: id,
    });
    res.json({ deleted: true });
  } catch (err) {
    if (err instanceof InputValidationError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to delete reminder.' } });
  }
});

export default router;
