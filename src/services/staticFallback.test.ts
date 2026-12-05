import test from 'node:test';
import assert from 'node:assert/strict';

const memStorage = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => memStorage.get(k) ?? null,
  setItem: (k: string, v: string) => {
    memStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memStorage.delete(k);
  },
  clear: () => {
    memStorage.clear();
  },
  key: (i: number) => Array.from(memStorage.keys())[i] ?? null,
  get length() {
    return memStorage.size;
  },
};

import { generateStaticPdfBlob, handleStaticApiRequest } from './staticFallback';

test('staticFallback starts clean with zero demo totals and supports donor, payment, PDF, planner, and AI flows', async () => {
  memStorage.clear();

  // 1. Public impact starts cleanly at 0 donated (no fabricated demo data)
  const impact = handleStaticApiRequest<{ impact: { totalDonatedBdt: number } }>(
    '/api/v1/public/impact',
    { method: 'GET' },
    null,
    'g_test',
  );
  assert.equal(impact.impact.totalDonatedBdt, 0);

  // 2. Register a fresh donor
  const regRes = handleStaticApiRequest<{ user: { role: string }; sessionToken: string }>(
    '/api/v1/auth/register',
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Tariq Ahmed',
        email: 'tariq@example.com',
        phone: '+8801812345678',
        password: 'DonorPass123!',
      }),
    },
    null,
    'g_test',
  );
  assert.equal(regRes.user.role, 'donor');
  const donorToken = regRes.sessionToken;

  // 3. Checkout + confirmation
  const checkoutRes = handleStaticApiRequest<{
    donationId: number;
    providerReference: string;
    webhookPayload: string;
    webhookSignature: string;
  }>(
    '/api/v1/donor/donations/checkout',
    {
      method: 'POST',
      body: JSON.stringify({
        type: 'zakat',
        amountBdt: 10000,
        paymentMethod: 'bkash',
        idempotencyKey: 'static_test_key_1',
        allocations: [
          { recipientId: 1, percent: 60 },
          { recipientId: 2, percent: 40 },
        ],
      }),
    },
    donorToken,
    'g_test',
  );
  const confirmRes = handleStaticApiRequest<{ status: string; receiptRef: string }>(
    '/api/v1/donor/donations/sandbox-confirm',
    {
      method: 'POST',
      body: JSON.stringify({
        donationId: checkoutRes.donationId,
        providerReference: checkoutRes.providerReference,
        outcome: 'succeeded',
        webhookPayload: checkoutRes.webhookPayload,
        webhookSignature: checkoutRes.webhookSignature,
      }),
    },
    donorToken,
    'g_test',
  );
  assert.equal(confirmRes.status, 'succeeded');
  assert.ok(confirmRes.receiptRef.startsWith('ZK-'));

  const updatedImpact = handleStaticApiRequest<{ impact: { totalDonatedBdt: number } }>(
    '/api/v1/public/impact',
    { method: 'GET' },
    null,
    'g_test',
  );
  assert.equal(updatedImpact.impact.totalDonatedBdt, 10000);

  // 4. Client PDF receipt & statement generation
  const receiptBlob = generateStaticPdfBlob(
    `/api/v1/donor/donations/${checkoutRes.donationId}/pdf`,
    donorToken,
  );
  const receiptPdfText = await receiptBlob.text();
  assert.ok(receiptPdfText.startsWith('%PDF-1.4'));
  assert.ok(receiptPdfText.includes('Tariq Ahmed'));
  assert.ok(receiptPdfText.includes('WHERE YOUR MONEY WENT'));
  assert.ok(receiptPdfText.includes('%%EOF'));

  const stmtBlob = generateStaticPdfBlob('/api/v1/donor/statements/yearly/2026/pdf', donorToken);
  const stmtPdfText = await stmtBlob.text();
  assert.ok(stmtPdfText.includes('YEARLY STATEMENT'));

  // 5. AI Assistant & Ramadan Planner
  const aiRes = handleStaticApiRequest<{ assistantMessage: { messageText: string } }>(
    '/api/v1/assistant/ask',
    {
      method: 'POST',
      body: JSON.stringify({ question: 'How do I value gold?', language: 'en' }),
    },
    donorToken,
    'g_test',
  );
  assert.ok(aiRes.assistantMessage.messageText.includes('Vori'));

  const plannerRes = handleStaticApiRequest<{ plan: { year: number } }>(
    '/api/v1/planner/ramadan?year=2027',
    { method: 'GET' },
    donorToken,
    'g_test',
  );
  assert.equal(plannerRes.plan.year, 2027);

  // 6. Admin route enforces RBAC against donor accounts
  assert.throws(
    () =>
      handleStaticApiRequest(
        '/api/v1/admin/overview',
        { method: 'GET' },
        donorToken,
        'g_test',
      ),
    (err: unknown) => (err as { status?: number })?.status === 403,
  );
});
