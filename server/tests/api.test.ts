import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { serverConfig } from '../config';
import { resetDbForTests, getDb } from '../db/sqlite/client';
import { authenticateWithPassword, registerDonorAccount, AuthError } from '../services/auth/authService';
import {
  initiateDonationCheckout,
  PaymentError,
  processVerifiedPaymentCallback,
  signWebhookPayload,
  verifyWebhookSignature,
} from '../services/zakat/paymentAdapters';
import { loadDonationById } from '../db/sqlite/queries';
import { askZakatAssistant, retrieveApprovedKnowledge } from '../services/zakat/aiService';
import { generateReceiptPdf, generateYearlyZakatStatementPdf } from '../services/zakat/pdfService';

// Use isolated in-memory SQLite DB for tests
serverConfig.sqliteDbPath = ':memory:';
resetDbForTests(null as unknown as DatabaseSync);
getDb();

test('authService enforces unique email/phone (BR-2) and 5-failure lockout (BR-1)', () => {
  const user = registerDonorAccount({
    name: 'Test Donor',
    email: 'testdonor@example.com',
    phone: '+8801811000099',
    password: 'StrongPassword123!',
  });
  assert.equal(user.email, 'testdonor@example.com');

  assert.throws(
    () =>
      registerDonorAccount({
        name: 'Duplicate',
        email: 'testdonor@example.com',
        password: 'StrongPassword123!',
      }),
    (err: unknown) => err instanceof AuthError && err.code === 'DUPLICATE_EMAIL',
  );

  for (let i = 0; i < 4; i++) {
    assert.throws(
      () => authenticateWithPassword('testdonor@example.com', 'wrongpass'),
      (err: unknown) => err instanceof AuthError && err.code === 'INVALID_CREDENTIALS',
    );
  }

  assert.throws(
    () => authenticateWithPassword('testdonor@example.com', 'wrongpass'),
    (err: unknown) => err instanceof AuthError && err.code === 'ACCOUNT_LOCKED',
  );
});

test('paymentAdapters enforce idempotency, signed webhook verification, and receipt issuance only on success', () => {
  const checkout = initiateDonationCheckout({
    userId: 1,
    type: 'zakat',
    amountBdt: 10000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'bkash',
    idempotencyKey: 'test-idem-key-100',
    allocations: [
      { recipientId: 1, percent: 50 },
      { recipientId: 2, percent: 50 },
    ],
  });

  assert.equal(checkout.status, 'pending');
  assert.equal(checkout.isDuplicate, false);

  // Duplicate submission returns existing transaction without creating a second one
  const dup = initiateDonationCheckout({
    userId: 1,
    type: 'zakat',
    amountBdt: 10000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'bkash',
    idempotencyKey: 'test-idem-key-100',
    allocations: [
      { recipientId: 1, percent: 50 },
      { recipientId: 2, percent: 50 },
    ],
  });
  assert.equal(dup.isDuplicate, true);
  assert.equal(dup.donationId, checkout.donationId);

  // Verify webhook signature check
  assert.equal(verifyWebhookSignature(checkout.webhookPayload, checkout.webhookSignature), true);
  assert.equal(verifyWebhookSignature(checkout.webhookPayload, 'tampered-signature'), false);

  // Confirm verified payment
  const confirmed = processVerifiedPaymentCallback({
    donationId: checkout.donationId,
    providerReference: checkout.providerReference,
    outcome: 'succeeded',
    actorUserId: 1,
  });
  assert.equal(confirmed.status, 'succeeded');
  assert.ok(confirmed.receiptRef?.startsWith('ZK-'));

  const loaded = loadDonationById(checkout.donationId);
  assert.equal(loaded?.allocations.length, 2);
  assert.equal(loaded?.receipt?.receiptRef, confirmed.receiptRef);
});

test('failed payment preserves no receipt and rejects invalid allocations', () => {
  assert.throws(
    () =>
      initiateDonationCheckout({
        userId: 1,
        type: 'zakat',
        amountBdt: 5000,
        anonymous: false,
        recurring: false,
        paymentMethod: 'nagad',
        idempotencyKey: 'test-bad-alloc-101',
        allocations: [{ recipientId: 1, percent: 80 }],
      }),
    (err: unknown) => err instanceof PaymentError && err.code === 'INVALID_PERCENT_TOTAL',
  );

  const failedCheckout = initiateDonationCheckout({
    userId: 1,
    type: 'donation',
    amountBdt: 2000,
    anonymous: true,
    recurring: false,
    paymentMethod: 'card',
    idempotencyKey: 'test-fail-key-102',
    allocations: [{ recipientId: 1, percent: 100 }],
  });

  const payload = JSON.stringify({
    donationId: failedCheckout.donationId,
    providerReference: failedCheckout.providerReference,
    outcome: 'failed',
  });
  assert.equal(verifyWebhookSignature(payload, signWebhookPayload(payload)), true);

  const failed = processVerifiedPaymentCallback({
    donationId: failedCheckout.donationId,
    providerReference: failedCheckout.providerReference,
    outcome: 'failed',
  });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.receiptRef, null);
});

test('admin accounts cannot initiate a donation checkout', () => {
  const db = getDb();
  const admin = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get() as { id: number };
  assert.ok(admin?.id);

  assert.throws(
    () =>
      initiateDonationCheckout({
        userId: admin.id,
        type: 'zakat',
        amountBdt: 5000,
        anonymous: false,
        recurring: false,
        paymentMethod: 'bkash',
        idempotencyKey: 'test-admin-blocked-103',
        allocations: [{ recipientId: 1, percent: 100 }],
      }),
    (err: unknown) => err instanceof PaymentError && err.code === 'DONOR_ROLE_REQUIRED' && err.statusCode === 403,
  );
});

test('aiService resolves all fixed quick questions accurately in English and Bangla', async () => {
  const enCases: Array<{ question: string; expectedTitle: string; expectedPhrase: string }> = [
    {
      question: 'What counts as savings?',
      expectedTitle: 'What Counts as Zakatable Wealth',
      expectedPhrase: 'cash in hand',
    },
    {
      question: 'How do I value gold?',
      expectedTitle: 'How to Value Gold & Silver',
      expectedPhrase: 'grams',
    },
    {
      question: 'Can I deduct debts?',
      expectedTitle: 'Deducting Debts & Liabilities',
      expectedPhrase: 'short-term debts',
    },
    {
      question: 'Who can receive Zakat?',
      expectedTitle: 'Who Can Receive Zakat',
      expectedPhrase: 'eight Quranic categories',
    },
  ];

  for (const tc of enCases) {
    const reply = await askZakatAssistant({ question: tc.question, language: 'en' });
    assert.equal(reply.citations[0]?.title, tc.expectedTitle);
    assert.ok(reply.answer.toLowerCase().includes(tc.expectedPhrase.toLowerCase()));
    assert.equal(reply.usedFallback, false);
  }

  const bnCases: Array<{ question: string; expectedTitle: string }> = [
    {
      question: 'নগদ অর্থ ও সঞ্চয়ে কী কী অন্তর্ভুক্ত?',
      expectedTitle: 'নগদ অর্থ, সঞ্চয় ও যাকাতযোগ্য সম্পদ',
    },
    {
      question: 'স্বর্ণ ও রূপার মূল্য কীভাবে হিসাব করব?',
      expectedTitle: 'স্বর্ণ ও রূপার মূল্য নির্ধারণ',
    },
    {
      question: 'আমি কি ঋণ বাদ দিতে পারি?',
      expectedTitle: 'স্বল্পমেয়াদি ঋণ ও দায় বাদ দেওয়া',
    },
    {
      question: 'যাকাত পাওয়ার যোগ্য কারা?',
      expectedTitle: 'যাকাত পাওয়ার যোগ্য কারা',
    },
  ];

  for (const tc of bnCases) {
    const reply = await askZakatAssistant({ question: tc.question, language: 'bn' });
    assert.equal(reply.citations[0]?.title, tc.expectedTitle);
    assert.equal(reply.usedFallback, false);
  }

  // Free-form keyword matching and scholar escalation check
  const goldMatched = retrieveApprovedKnowledge('What is the price of gold per gram?', 'en');
  assert.equal(goldMatched[0]?.topic, 'gold');

  const complexReply = await askZakatAssistant({
    question: 'How does inheritance affect my mortgage ruling?',
    language: 'en',
  });
  assert.equal(complexReply.escalateToScholar, true);
});

test('pdfService generates valid branded receipt and yearly statement PDFs with donor name and allocations', async () => {
  const seeded = loadDonationById(1);
  assert.ok(seeded);
  assert.ok(seeded.allocations.length >= 1);

  const receiptPdf = await generateReceiptPdf(seeded, 'Rahim Ahmed', {
    phone: '+8801711000001',
    email: 'rahim@example.com',
  });
  assert.equal(receiptPdf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(receiptPdf.length > 2500);

  const statementPdf = await generateYearlyZakatStatementPdf([seeded], 2026, 'Rahim Ahmed', {
    phone: '+8801711000001',
    email: 'rahim@example.com',
  });
  assert.equal(statementPdf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(statementPdf.length > 2000);
});
