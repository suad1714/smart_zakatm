import crypto from 'node:crypto';
import { serverConfig } from '../config';
import { getDb } from '../db/database';
import {
  AllocationInput,
  ComputedAllocation,
  GiftType,
  PaymentMethod,
  PaymentStatus,
  Recipient,
} from '../../src/domain/types';
import { computeAllocationAmounts, validateAllocations } from '../../src/domain/allocations';
import { logAuditEvent } from './auditService';

export interface PaymentProviderAdapter {
  method: PaymentMethod;
  displayName: string;
  isSandbox: boolean;
  initiatePayment(params: {
    donationId: number;
    amountBdt: number;
    currency: 'BDT';
    reference: string;
  }): {
    providerReference: string;
    checkoutMode: 'sandbox_confirmation';
  };
}

class SandboxAdapter implements PaymentProviderAdapter {
  constructor(
    public method: PaymentMethod,
    public displayName: string,
    private prefix: string,
  ) {}

  isSandbox = true;

  initiatePayment(params: { donationId: number; amountBdt: number; reference: string }) {
    const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase();
    return {
      providerReference: `${this.prefix}-SBX-${params.donationId}-${randomPart}`,
      checkoutMode: 'sandbox_confirmation' as const,
    };
  }
}

const ADAPTERS: Record<PaymentMethod, PaymentProviderAdapter> = {
  bkash: new SandboxAdapter('bkash', 'bKash (Sandbox)', 'BK'),
  nagad: new SandboxAdapter('nagad', 'Nagad (Sandbox)', 'NG'),
  card: new SandboxAdapter('card', 'Card Gateway (Tokenised Sandbox)', 'CD'),
  bank_transfer: new SandboxAdapter('bank_transfer', 'Bank Transfer (Sandbox)', 'BT'),
};

export function getPaymentAdapter(method: PaymentMethod): PaymentProviderAdapter {
  return ADAPTERS[method];
}

export function signWebhookPayload(payload: string): string {
  return crypto.createHmac('sha256', serverConfig.webhookSecret).update(payload).digest('hex');
}

export function verifyWebhookSignature(rawPayload: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = signWebhookPayload(rawPayload);
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export class PaymentError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
  ) {
    super(message);
  }
}

export function initiateDonationCheckout(params: {
  userId: number;
  type: GiftType;
  amountBdt: number;
  anonymous: boolean;
  recurring: boolean;
  paymentMethod: PaymentMethod;
  idempotencyKey: string;
  planId?: number | null;
  allocations: AllocationInput[];
}): {
  donationId: number;
  status: PaymentStatus;
  providerReference: string;
  webhookPayload: string;
  webhookSignature: string;
  isDuplicate: boolean;
} {
  const db = getDb();

  const actor = db
    .prepare('SELECT role FROM users WHERE id = ?')
    .get(params.userId) as { role: string } | undefined;
  if (!actor || actor.role !== 'donor') {
    throw new PaymentError(
      'DONOR_ROLE_REQUIRED',
      'Administrator and scholar accounts cannot donate. Please sign in with a donor account.',
      403,
    );
  }

  if (!params.idempotencyKey || params.idempotencyKey.trim().length < 6) {
    throw new PaymentError('MISSING_IDEMPOTENCY_KEY', 'A unique idempotency key is required.');
  }

  // Idempotency guard against duplicate submissions (SRS 6.2)
  const existing = db
    .prepare('SELECT id, status, provider_reference FROM donations WHERE idempotency_key = ?')
    .get(params.idempotencyKey) as Record<string, unknown> | undefined;

  if (existing) {
    const payload = JSON.stringify({
      donationId: Number(existing.id),
      providerReference: String(existing.provider_reference),
      outcome: 'succeeded',
    });
    return {
      donationId: Number(existing.id),
      status: String(existing.status) as PaymentStatus,
      providerReference: String(existing.provider_reference),
      webhookPayload: payload,
      webhookSignature: signWebhookPayload(payload),
      isDuplicate: true,
    };
  }

  if (!Number.isFinite(params.amountBdt) || params.amountBdt < serverConfig.defaultZakatConfig.minDonationBdt) {
    throw new PaymentError(
      'BELOW_MINIMUM',
      `Minimum contribution amount is BDT ${serverConfig.defaultZakatConfig.minDonationBdt}.`,
    );
  }

  // Load recipients map
  const recipientRows = db.prepare('SELECT * FROM recipients').all() as Record<string, unknown>[];
  const recipientsById = new Map<number, Recipient>();
  for (const r of recipientRows) {
    recipientsById.set(Number(r.id), {
      id: Number(r.id),
      name: String(r.name),
      nameBn: String(r.name_bn),
      type: String(r.type) as 'hospital' | 'charity',
      category: String(r.category),
      categoryBn: String(r.category_bn),
      defaultPercent: Number(r.default_percent),
      scholarApproved: Boolean(r.scholar_approved),
      isActive: Boolean(r.is_active),
    });
  }

  const validation = validateAllocations(params.allocations, recipientsById, params.type);
  if (!validation.valid) {
    throw new PaymentError(
      validation.errorCode || 'INVALID_ALLOCATION',
      validation.errorCode === 'UNAPPROVED_RECIPIENT'
        ? 'Only scholar-approved recipients may receive Zakat.'
        : 'Allocation percentages must total exactly 100%.',
    );
  }

  // Validate any referenced PatientCase against remaining need (BR-12, BR-13)
  const computed: ComputedAllocation[] = computeAllocationAmounts(
    params.amountBdt,
    params.allocations,
    recipientsById,
    (item, recipient) => {
      if (item.caseId) {
        const pCase = db
          .prepare('SELECT * FROM patient_cases WHERE id = ? AND verification_status = ?')
          .get(item.caseId, 'verified') as Record<string, unknown> | undefined;
        if (!pCase) {
          throw new PaymentError('UNVERIFIED_CASE', 'Only hospital-verified cases may be funded.');
        }
        return {
          billOrCampaignRef: `${recipient.name} - ${String(pCase.bill_ref)} (${String(pCase.title)})`,
          anonymisedPatientId: String(pCase.anonymised_patient_id),
        };
      }
      if (item.campaignId) {
        const camp = db
          .prepare('SELECT * FROM campaigns WHERE id = ? AND is_active = 1')
          .get(item.campaignId) as Record<string, unknown> | undefined;
        if (!camp) {
          throw new PaymentError('INVALID_CAMPAIGN', 'Selected campaign is not active.');
        }
        return {
          billOrCampaignRef: `${String(camp.title)} (Campaign)`,
          anonymisedPatientId: null,
        };
      }
      return {
        billOrCampaignRef: `${recipient.name} - ${recipient.category}`,
        anonymisedPatientId: null,
      };
    },
  );

  // Verify single-case funding does not exceed remaining need
  for (const row of computed) {
    if (row.caseId) {
      const pCase = db
        .prepare('SELECT amount_needed_bdt, raised_bdt FROM patient_cases WHERE id = ?')
        .get(row.caseId) as { amount_needed_bdt: number; raised_bdt: number } | undefined;
      if (pCase) {
        const remaining = Math.max(0, pCase.amount_needed_bdt - pCase.raised_bdt);
        if (row.amountBdt > remaining) {
          throw new PaymentError(
            'EXCEEDS_CASE_NEED',
            `Amount BDT ${row.amountBdt} exceeds the remaining case need of BDT ${remaining}.`,
          );
        }
      }
    }
  }

  const now = new Date().toISOString();
  const activeCount = computed.length;
  const summaryLabel =
    activeCount === 1
      ? computed[0].billOrCampaignRef.split(' (')[0]
      : `${activeCount} recipients`;
  const peopleEstimate = Math.max(1, Math.round(params.amountBdt / 2500));

  const adapter = getPaymentAdapter(params.paymentMethod);

  // Create pending donation record first (never recorded as succeeded before confirmation!)
  const insertRes = db
    .prepare(
      `INSERT INTO donations (
        user_id, date, type, amount_bdt, anonymous, recurring, payment_method, status,
        provider_reference, idempotency_key, is_sandbox, is_demo, plan_id,
        summary_label, people_helped_estimate, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?, 0, ?, ?, ?, ?)`,
    )
    .run(
      params.userId,
      now,
      params.type,
      Math.round(params.amountBdt),
      params.anonymous ? 1 : 0,
      params.recurring ? 1 : 0,
      params.paymentMethod,
      params.idempotencyKey,
      adapter.isSandbox ? 1 : 0,
      params.planId ?? null,
      summaryLabel,
      peopleEstimate,
      now,
    );

  const donationId = Number(insertRes.lastInsertRowid);
  const initResult = adapter.initiatePayment({
    donationId,
    amountBdt: Math.round(params.amountBdt),
    currency: 'BDT',
    reference: params.idempotencyKey,
  });

  db.prepare('UPDATE donations SET provider_reference = ? WHERE id = ?').run(
    initResult.providerReference,
    donationId,
  );

  const insertAlloc = db.prepare(
    `INSERT INTO allocations (
      donation_id, recipient_id, case_id, campaign_id, bill_or_campaign_ref,
      anonymised_patient_id, amount_bdt, percent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const a of computed) {
    insertAlloc.run(
      donationId,
      a.recipientId,
      a.caseId,
      a.campaignId,
      a.billOrCampaignRef,
      a.anonymisedPatientId,
      a.amountBdt,
      a.percent,
    );
  }

  const webhookPayload = JSON.stringify({
    donationId,
    providerReference: initResult.providerReference,
    outcome: 'succeeded',
  });

  return {
    donationId,
    status: 'pending',
    providerReference: initResult.providerReference,
    webhookPayload,
    webhookSignature: signWebhookPayload(webhookPayload),
    isDuplicate: false,
  };
}

export function processVerifiedPaymentCallback(params: {
  donationId: number;
  providerReference: string;
  outcome: 'succeeded' | 'failed' | 'cancelled';
  actorUserId?: number | null;
}): {
  donationId: number;
  status: PaymentStatus;
  receiptRef: string | null;
} {
  const db = getDb();
  const donation = db
    .prepare('SELECT * FROM donations WHERE id = ?')
    .get(params.donationId) as Record<string, unknown> | undefined;

  if (!donation) {
    throw new PaymentError('NOT_FOUND', 'Donation transaction not found.', 404);
  }

  // Idempotent replay protection if already finalized
  if (donation.status === 'succeeded') {
    const existingReceipt = db
      .prepare('SELECT receipt_ref FROM receipts WHERE donation_id = ?')
      .get(params.donationId) as { receipt_ref: string } | undefined;
    return {
      donationId: params.donationId,
      status: 'succeeded',
      receiptRef: existingReceipt?.receipt_ref ?? null,
    };
  }

  if (params.outcome !== 'succeeded') {
    db.prepare('UPDATE donations SET status = ? WHERE id = ?').run(params.outcome, params.donationId);
    logAuditEvent({
      actorUserId: params.actorUserId ?? Number(donation.user_id),
      action: `PAYMENT_${params.outcome.toUpperCase()}`,
      entityType: 'donation',
      entityId: params.donationId,
      details: { providerReference: params.providerReference },
    });
    return {
      donationId: params.donationId,
      status: params.outcome,
      receiptRef: null,
    };
  }

  // Verified success: update donation, update case/campaign funding, and issue receipt
  const now = new Date().toISOString();
  db.prepare('UPDATE donations SET status = ?, provider_reference = ? WHERE id = ?').run(
    'succeeded',
    params.providerReference,
    params.donationId,
  );

  const allocRows = db
    .prepare('SELECT * FROM allocations WHERE donation_id = ?')
    .all(params.donationId) as Record<string, unknown>[];

  for (const a of allocRows) {
    if (a.case_id) {
      db.prepare('UPDATE patient_cases SET raised_bdt = raised_bdt + ? WHERE id = ?').run(
        Number(a.amount_bdt),
        Number(a.case_id),
      );
    }
    if (a.campaign_id) {
      db.prepare('UPDATE campaigns SET raised_bdt = raised_bdt + ? WHERE id = ?').run(
        Number(a.amount_bdt),
        Number(a.campaign_id),
      );
    }
  }

  const prefix = donation.type === 'zakat' ? 'ZK' : 'DN';
  const receiptRef = `${prefix}-${10500 + params.donationId}`;
  const verificationToken = crypto.randomBytes(12).toString('hex');
  // BR-14: scholar-eligibility note appears only for Zakat gifts
  const scholarNote =
    donation.type === 'zakat'
      ? 'Scholar-reviewed distribution with payments made directly to verified providers.'
      : null;

  db.prepare(
    `INSERT INTO receipts (donation_id, receipt_ref, issued_at, verification_token, scholar_eligibility_note)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(params.donationId, receiptRef, now, verificationToken, scholarNote);

  logAuditEvent({
    actorUserId: params.actorUserId ?? Number(donation.user_id),
    action: 'PAYMENT_SUCCEEDED_RECEIPT_ISSUED',
    entityType: 'donation',
    entityId: params.donationId,
    details: { receiptRef, amountBdt: Number(donation.amount_bdt), type: String(donation.type) },
  });

  return {
    donationId: params.donationId,
    status: 'succeeded',
    receiptRef,
  };
}
