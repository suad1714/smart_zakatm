import { getDb } from './client';
import {
  AllocationRecord,
  Donation,
  GiftType,
  PaymentMethod,
  PaymentStatus,
  Receipt,
  TransactionMode,
  ZakatConfig,
} from '../../../src/domain/types';
import { serverConfig } from '../../config';

export function getZakatConfigFromDb(): ZakatConfig {
  const db = getDb();
  const row = db
    .prepare('SELECT value FROM system_config WHERE key = ?')
    .get('zakat_config') as { value: string } | undefined;
  if (!row) return serverConfig.defaultZakatConfig;
  try {
    return { ...serverConfig.defaultZakatConfig, ...JSON.parse(row.value) };
  } catch {
    return serverConfig.defaultZakatConfig;
  }
}

export function loadDonationById(donationId: number): Donation | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM donations WHERE id = ?').get(donationId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  return hydrateDonations([row])[0] ?? null;
}

export function loadUserDonations(userId: number): Donation[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM donations WHERE user_id = ? ORDER BY date DESC, id DESC')
    .all(userId) as Record<string, unknown>[];
  return hydrateDonations(rows);
}

function hydrateDonations(rows: Record<string, unknown>[]): Donation[] {
  if (rows.length === 0) return [];
  const db = getDb();

  const ids = rows.map((r) => Number(r.id));
  const placeholders = ids.map(() => '?').join(',');

  const allocRows = db
    .prepare(
      `SELECT a.*, r.name as recipient_name
       FROM allocations a
       JOIN recipients r ON r.id = a.recipient_id
       WHERE a.donation_id IN (${placeholders})
       ORDER BY a.id ASC`,
    )
    .all(...ids) as Record<string, unknown>[];

  const receiptRows = db
    .prepare(`SELECT * FROM receipts WHERE donation_id IN (${placeholders})`)
    .all(...ids) as Record<string, unknown>[];

  const allocsByDonation = new Map<number, AllocationRecord[]>();
  for (const a of allocRows) {
    const dId = Number(a.donation_id);
    const list = allocsByDonation.get(dId) ?? [];
    list.push({
      id: Number(a.id),
      donationId: dId,
      recipientId: Number(a.recipient_id),
      recipientName: String(a.recipient_name),
      caseId: a.case_id ? Number(a.case_id) : null,
      campaignId: a.campaign_id ? Number(a.campaign_id) : null,
      billOrCampaignRef: String(a.bill_or_campaign_ref),
      anonymisedPatientId: a.anonymised_patient_id ? String(a.anonymised_patient_id) : null,
      amountBdt: Number(a.amount_bdt),
      percent: Number(a.percent),
    });
    allocsByDonation.set(dId, list);
  }

  const receiptByDonation = new Map<number, Receipt>();
  for (const r of receiptRows) {
    const dId = Number(r.donation_id);
    receiptByDonation.set(dId, {
      id: Number(r.id),
      donationId: dId,
      receiptRef: String(r.receipt_ref),
      issuedAt: String(r.issued_at),
      verificationToken: String(r.verification_token),
      scholarEligibilityNote: r.scholar_eligibility_note
        ? String(r.scholar_eligibility_note)
        : null,
    });
  }

  return rows.map((d) => {
    const id = Number(d.id);
    return {
      id,
      userId: Number(d.user_id),
      date: String(d.date),
      type: String(d.type) as GiftType,
      amountBdt: Number(d.amount_bdt),
      anonymous: Boolean(d.anonymous),
      recurring: Boolean(d.recurring),
      paymentMethod: String(d.payment_method) as PaymentMethod,
      status: String(d.status) as PaymentStatus,
      providerReference: d.provider_reference ? String(d.provider_reference) : null,
      isSandbox: Boolean(d.is_sandbox),
      transactionMode: (d.transaction_mode
        ? String(d.transaction_mode)
        : Boolean(d.is_sandbox)
          ? 'mock'
          : 'live') as TransactionMode,
      expiresAt: d.expires_at ? String(d.expires_at) : null,
      isDemo: Boolean(d.is_demo),
      planId: d.plan_id ? Number(d.plan_id) : null,
      summaryLabel: String(d.summary_label),
      peopleHelpedEstimate: Number(d.people_helped_estimate),
      refundedAt: d.refunded_at ? String(d.refunded_at) : null,
      refundReason: d.refund_reason ? String(d.refund_reason) : null,
      reconciledAt: d.reconciled_at ? String(d.reconciled_at) : null,
      allocations: allocsByDonation.get(id) ?? [],
      receipt: receiptByDonation.get(id) ?? null,
    };
  });
}
