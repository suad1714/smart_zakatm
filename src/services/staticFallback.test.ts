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

test('staticFallback supports full donor, payment, PDF, planner, assistant, and admin flows', async () => {
  memStorage.clear();

  // 1. Public impact & config
  const impact = handleStaticApiRequest<{ impact: { totalDonatedBdt: number } }>(
    '/api/v1/public/impact',
    { method: 'GET' },
    null,
    'g_test',
  );
  assert.equal(impact.impact.totalDonatedBdt, 87500);

  // 2. Donor login
  const loginRes = handleStaticApiRequest<{ user: { role: string }; sessionToken: string }>(
    '/api/v1/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ identifier: 'rahim@example.com', password: 'DonorPass123!' }),
    },
    null,
    'g_test',
  );
  assert.equal(loginRes.user.role, 'donor');
  const donorToken = loginRes.sessionToken;

  // 3. Checkout + sandbox confirmation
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

  // 4. Client PDF receipt & statement generation
  const receiptBlob = generateStaticPdfBlob(
    `/api/v1/donor/donations/${checkoutRes.donationId}/pdf`,
    donorToken,
  );
  const receiptPdfText = await receiptBlob.text();
  assert.ok(receiptPdfText.startsWith('%PDF-1.4'));
  assert.ok(receiptPdfText.includes('Rahim Ahmed'));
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

  // 6. Admin login & config update
  const adminLogin = handleStaticApiRequest<{ user: { role: string }; sessionToken: string }>(
    '/api/v1/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ identifier: 'admin@smartzakat.org', password: 'AdminPass123!' }),
    },
    null,
    'g_test',
  );
  assert.equal(adminLogin.user.role, 'admin');
  const overview = handleStaticApiRequest<{ metrics: { pendingVerification: number } }>(
    '/api/v1/admin/overview',
    { method: 'GET' },
    adminLogin.sessionToken,
    'g_test',
  );
  assert.equal(overview.metrics.pendingVerification, 3);
});
