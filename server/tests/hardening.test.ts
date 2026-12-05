import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { serverConfig, validateSecretStrength } from '../config';
import { resetDbForTests, getDb } from '../db/sqlite/client';
import { consumeRateLimit } from '../middleware/rateLimit';
import { createSession, hashSessionToken } from '../middleware/auth';
import {
  authenticateWithPassword,
  changeUserPassword,
  issueOtpCode,
  registerDonorAccount,
  resetPasswordWithOtp,
  AuthError,
} from '../services/auth/authService';
import {
  initiateDonationCheckout,
  processVerifiedPaymentCallback,
  reconcileOrRefundDonation,
  PaymentError,
} from '../services/zakat/paymentAdapters';
import { verifyPublicCode } from '../services/operations/operationsService';
import { loadUserDonations } from '../db/sqlite/queries';
import { generateZakatHistorySummaryPdf } from '../services/zakat/pdfService';
import { buildZakatHistorySummary } from '../../src/domain/zakatSummary';

serverConfig.sqliteDbPath = ':memory:';
resetDbForTests(null as unknown as DatabaseSync);
getDb();

function sessionExists(token: string): boolean {
  const rawRow = getDb().prepare('SELECT token FROM sessions WHERE token = ?').get(token) as
    | { token: string }
    | undefined;
  assert.equal(rawRow, undefined, 'Raw session token must never be stored in plaintext');
  const hashedRow = getDb()
    .prepare('SELECT token FROM sessions WHERE token = ?')
    .get(hashSessionToken(token)) as { token: string } | undefined;
  return Boolean(hashedRow);
}

test('validateSecretStrength enforces strong production secrets and falls back safely when unset', () => {
  assert.throws(
    () =>
      validateSecretStrength(
        'SESSION_SECRET',
        'dev-session-secret-change-in-production',
        'production',
      ),
    /SESSION_SECRET/,
  );

  assert.throws(
    () => validateSecretStrength('WEBHOOK_SECRET', 'short', 'production'),
    /WEBHOOK_SECRET/,
  );

  const fallbackSession = validateSecretStrength('SESSION_SECRET', undefined, 'production');
  const fallbackWebhook = validateSecretStrength('WEBHOOK_SECRET', '', 'production');
  assert.equal(fallbackSession.length, 64);
  assert.equal(fallbackWebhook.length, 64);
  assert.notEqual(fallbackSession, fallbackWebhook);

  assert.doesNotThrow(() =>
    validateSecretStrength(
      'SESSION_SECRET',
      'prod-session-secret-0123456789abcdef0123456789',
      'production',
    ),
  );
});

test('SQLite persistent rate limiter enforces request budget and tracks remaining quota', () => {
  const key = 'test:rate:127.0.0.1';
  const r1 = consumeRateLimit(key, 60_000, 2);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);

  const r2 = consumeRateLimit(key, 60_000, 2);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);

  const r3 = consumeRateLimit(key, 60_000, 2);
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);
  assert.ok(r3.retryAfterSec >= 1);
});

test('Password change and OTP reset revoke other sessions and invalidate old OTPs', () => {
  const user = registerDonorAccount({
    name: 'Security Check Donor',
    email: 'sec-check@example.com',
    phone: '+8801712345678',
    password: 'InitialPass123!',
  });

  const sessA = createSession(user.id);
  const sessB = createSession(user.id);
  assert.equal(sessionExists(sessA), true);
  assert.equal(sessionExists(sessB), true);

  // Changing password keeps current session when passed as 4th arg and revokes others
  changeUserPassword(user.id, 'InitialPass123!', 'UpdatedPass456!', sessA);
  assert.equal(sessionExists(sessA), true);
  assert.equal(sessionExists(sessB), false);

  // Old password rejected, new password accepted
  assert.throws(
    () => authenticateWithPassword('sec-check@example.com', 'InitialPass123!'),
    (err: unknown) => err instanceof AuthError && err.code === 'INVALID_CREDENTIALS',
  );
  const authed = authenticateWithPassword('sec-check@example.com', 'UpdatedPass456!');
  assert.equal(authed.id, user.id);

  // Issuing second OTP invalidates first OTP
  const otp1 = issueOtpCode('sec-check@example.com', 'reset');
  const otp2 = issueOtpCode('sec-check@example.com', 'reset');
  assert.throws(
    () => resetPasswordWithOtp('sec-check@example.com', otp1.sandboxOtpPreview, 'ThirdPass789!'),
    (err: unknown) => err instanceof AuthError && err.code === 'INVALID_OTP',
  );
  resetPasswordWithOtp('sec-check@example.com', otp2.sandboxOtpPreview, 'ThirdPass789!');
  // All sessions revoked on password reset
  assert.equal(sessionExists(sessA), false);
});

test('Payment callback rejects mismatched providerReference and atomic refund adjusts campaign totals', () => {
  const db = getDb();
  const admin = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get() as { id: number };
  const donor = registerDonorAccount({
    name: 'Refund Test Donor',
    email: 'refund-donor@example.com',
    phone: '+8801712345679',
    password: 'DonorPass123!',
  });

  const beforeCampaign = db
    .prepare('SELECT raised_bdt FROM campaigns WHERE id = 1')
    .get() as { raised_bdt: number };

  const checkout = initiateDonationCheckout({
    userId: donor.id,
    type: 'donation',
    amountBdt: 5000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'bkash',
    idempotencyKey: 'hardening-refund-test-1',
    allocations: [{ recipientId: 1, campaignId: 1, percent: 100 }],
  });

  // Tampered providerReference must be rejected
  assert.throws(
    () =>
      processVerifiedPaymentCallback({
        donationId: checkout.donationId,
        providerReference: 'FORGED-REF-999',
        outcome: 'succeeded',
      }),
    (err: unknown) => err instanceof PaymentError && err.code === 'PROVIDER_REFERENCE_MISMATCH',
  );

  // Valid confirmation succeeds and increments campaign raised_bdt
  const confirmed = processVerifiedPaymentCallback({
    donationId: checkout.donationId,
    providerReference: checkout.providerReference,
    outcome: 'succeeded',
  });
  assert.equal(confirmed.status, 'succeeded');
  assert.ok(confirmed.receiptRef);

  const afterConfirm = db
    .prepare('SELECT raised_bdt FROM campaigns WHERE id = 1')
    .get() as { raised_bdt: number };
  assert.equal(afterConfirm.raised_bdt, beforeCampaign.raised_bdt + 5000);

  // Reconcile then refund atomically restores campaign raised_bdt
  reconcileOrRefundDonation({
    donationId: checkout.donationId,
    action: 'reconcile',
    actorUserId: admin.id,
  });
  reconcileOrRefundDonation({
    donationId: checkout.donationId,
    action: 'refund',
    reason: 'Duplicate gateway charge verified against settlement report',
    actorUserId: admin.id,
  });

  const afterRefund = db
    .prepare('SELECT raised_bdt FROM campaigns WHERE id = 1')
    .get() as { raised_bdt: number };
  assert.equal(afterRefund.raised_bdt, beforeCampaign.raised_bdt);
});

test('Public verification supports verified Zakat receipts without exposing donor PII', () => {
  const donor = registerDonorAccount({
    name: 'Privacy Verified Donor',
    email: 'privacy-verify@example.com',
    phone: '+8801712345680',
    password: 'DonorPass123!',
  });

  const checkout = initiateDonationCheckout({
    userId: donor.id,
    type: 'zakat',
    amountBdt: 12000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'bkash',
    idempotencyKey: 'hardening-verify-receipt-1',
    allocations: [
      { recipientId: 1, percent: 50 },
      { recipientId: 2, percent: 50 },
    ],
  });
  const confirmed = processVerifiedPaymentCallback({
    donationId: checkout.donationId,
    providerReference: checkout.providerReference,
    outcome: 'succeeded',
    actorUserId: donor.id,
  });
  assert.ok(confirmed.receiptRef);

  const verified = verifyPublicCode(confirmed.receiptRef);
  assert.ok(verified);
  assert.equal(verified.kind, 'receipt');
  if (verified.kind === 'receipt') {
    assert.equal(verified.code, confirmed.receiptRef);
    assert.equal(verified.verified, true);
    assert.equal(verified.giftType, 'zakat');
    assert.equal(verified.amountBdt, 12000);
    assert.ok(verified.scholarEligibilityNote);
    assert.equal(verified.allocations.length, 2);
    // Ensure zero donor PII leaked
    const serialized = JSON.stringify(verified);
    assert.equal(serialized.includes(donor.email), false);
    assert.equal(serialized.includes(donor.name), false);
  }
});

test('generateZakatHistorySummaryPdf renders valid PDF summaries for all-time and empty custom ranges', async () => {
  const donor = registerDonorAccount({
    name: 'Summary Pdf Donor',
    email: 'summary-pdf@example.com',
    phone: '+8801712345681',
    password: 'DonorPass123!',
  });

  for (const [idx, amountBdt] of [15000, 10000].entries()) {
    const c = initiateDonationCheckout({
      userId: donor.id,
      type: 'zakat',
      amountBdt,
      anonymous: false,
      recurring: false,
      paymentMethod: 'bkash',
      idempotencyKey: `hardening-summary-pdf-${idx}`,
      allocations: [{ recipientId: 1, percent: 100 }],
    });
    processVerifiedPaymentCallback({
      donationId: c.donationId,
      providerReference: c.providerReference,
      outcome: 'succeeded',
      actorUserId: donor.id,
    });
  }

  const donations = loadUserDonations(donor.id);
  const allTimeSummary = buildZakatHistorySummary(
    donations,
    { zakatDue: 12500, nisabBasis: 'silver', createdAt: '2026-03-01T00:00:00.000Z' },
    { scope: 'all', currentYear: 2026 },
  );
  assert.equal(allTimeSummary.transactionCount, 2);
  assert.equal(allTimeSummary.totalZakatPaidBdt, 25000);

  const allTimePdf = await generateZakatHistorySummaryPdf(allTimeSummary, donor.name, {
    phone: donor.phone,
    email: donor.email,
  });
  assert.ok(Buffer.isBuffer(allTimePdf));
  assert.equal(allTimePdf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(allTimePdf.length > 2500);

  const emptySummary = buildZakatHistorySummary(donations, null, {
    scope: 'custom',
    fromDate: '2020-01-01',
    toDate: '2020-12-31',
    currentYear: 2026,
  });
  assert.equal(emptySummary.transactionCount, 0);
  const emptyPdf = await generateZakatHistorySummaryPdf(emptySummary, donor.name);
  assert.equal(emptyPdf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(emptyPdf.length > 1500);
});
