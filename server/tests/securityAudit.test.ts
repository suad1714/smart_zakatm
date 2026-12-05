import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { serverConfig } from '../config';
import {
  createDatabaseBackup,
  getDb,
  resetDbForTests,
  verifyDatabaseBackupFile,
} from '../db/sqlite/client';
import { createApiApp } from '../app';
import { hashSessionToken } from '../middleware/auth';
import { scrubSensitiveFields } from '../services/auth/auditService';
import { AuthError, issueOtpCode, registerDonorAccount, verifyOtpLogin } from '../services/auth/authService';
import { isSafeWebUrl, sanitizeCsvCell } from '../lib/validation';

async function startTestApp(options: { adminPassword?: string | null } = {}) {
  const prevAdminPass = process.env.ADMIN_INITIAL_PASSWORD;
  if (options.adminPassword === null) {
    delete process.env.ADMIN_INITIAL_PASSWORD;
  } else {
    process.env.ADMIN_INITIAL_PASSWORD = options.adminPassword || 'ProjectCse309';
  }
  serverConfig.sqliteDbPath = ':memory:';
  resetDbForTests(null as unknown as DatabaseSync);
  const db = getDb();
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    server,
    baseUrl,
    db,
    cleanup() {
      server.close();
      if (prevAdminPass === undefined) {
        delete process.env.ADMIN_INITIAL_PASSWORD;
      } else {
        process.env.ADMIN_INITIAL_PASSWORD = prevAdminPass;
      }
    },
  };
}

function getCookieValue(res: globalThis.Response, name: string): string | undefined {
  const setCookie = res.headers.get('set-cookie') || '';
  const regex = new RegExp(`(?:^|,\\s*)${name}=([^;]+)`);
  const match = setCookie.match(regex);
  return match?.[1];
}

test('Security Audit: HttpOnly cookies, SHA-256 hashed session tokens, and JSON token omission', async () => {
  const ctx = await startTestApp();
  try {
    const res = await fetch(`${ctx.baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Cookie Security Donor',
        email: 'cookie-sec@example.com',
        phone: '+8801710000001',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.sessionToken, undefined, 'Session token must NOT appear in JSON responses');

    const rawCookieHeader = res.headers.get('set-cookie') || '';
    assert.match(rawCookieHeader, /sz_session=/);
    assert.match(rawCookieHeader, /HttpOnly/i);
    const token = getCookieValue(res, 'sz_session');
    assert.ok(token && token.length >= 32);

    // Raw token must never be stored in sessions table; only SHA-256 hash is persisted
    const rawInDb = ctx.db.prepare('SELECT token FROM sessions WHERE token = ?').get(token);
    assert.equal(rawInDb, undefined);
    const hashInDb = ctx.db.prepare('SELECT token FROM sessions WHERE token = ?').get(hashSessionToken(token));
    assert.ok(hashInDb);

    // Cookie authenticates subsequent /me requests cleanly
    const meRes = await fetch(`${ctx.baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: `sz_session=${token}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as { user: { email: string } | null };
    assert.equal(meBody.user?.email, 'cookie-sec@example.com');
  } finally {
    ctx.cleanup();
  }
});

test('Security Audit: First-run admin setup claim flow when ADMIN_INITIAL_PASSWORD is unset', async () => {
  const ctx = await startTestApp({ adminPassword: null });
  try {
    const statusBefore = await fetch(`${ctx.baseUrl}/api/v1/auth/admin-setup-status`);
    assert.equal(statusBefore.status, 200);
    const beforeData = (await statusBefore.json()) as { needsClaim: boolean; adminEmail: string | null };
    assert.equal(beforeData.needsClaim, true);
    assert.equal(beforeData.adminEmail, 'manobshetuadmin@gmail.com');

    // Login before claim must fail with ADMIN_SETUP_REQUIRED
    const preLogin = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'manobshetuadmin@gmail.com', password: 'ProjectCse309' }),
    });
    assert.equal(preLogin.status, 403);
    const preData = (await preLogin.json()) as { error: { code: string } };
    assert.equal(preData.error.code, 'ADMIN_SETUP_REQUIRED');

    // Weak password rejected on claim
    const weakClaim = await fetch(`${ctx.baseUrl}/api/v1/auth/admin-claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'password123' }),
    });
    assert.equal(weakClaim.status, 400);

    // Valid strong password claims the admin account once
    const validClaim = await fetch(`${ctx.baseUrl}/api/v1/auth/admin-claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'ClaimedAdminPass#2026' }),
    });
    assert.equal(validClaim.status, 201);
    assert.ok(getCookieValue(validClaim, 'sz_session'));

    // Second claim must be blocked (409)
    const secondClaim = await fetch(`${ctx.baseUrl}/api/v1/auth/admin-claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'AnotherStrongPass#2026' }),
    });
    assert.equal(secondClaim.status, 409);
  } finally {
    ctx.cleanup();
  }
});

test('Security Audit: Password policy, OTP 5-attempt lockout, and locked-account OTP protection', async () => {
  const ctx = await startTestApp();
  try {
    // Weak passwords rejected on registration
    for (const weak of ['1234567', 'password123', 'aaaaaaaa']) {
      const regRes = await fetch(`${ctx.baseUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Weak Pass User',
          email: `weak-${weak}@example.com`,
          password: weak,
        }),
      });
      assert.equal(regRes.status, 400);
      const errBody = (await regRes.json()) as { error: { code: string } };
      assert.equal(errBody.error.code, 'WEAK_PASSWORD');
    }

    const user = registerDonorAccount({
      name: 'OTP Security Donor',
      email: 'otp-sec@example.com',
      phone: '+8801710000002',
      password: 'StrongPassword123!',
    });

    const otp = issueOtpCode('+8801710000002', 'login');
    for (let i = 0; i < 4; i++) {
      assert.throws(
        () => verifyOtpLogin('+8801710000002', '000000'),
        (err: unknown) => err instanceof AuthError && err.code === 'INVALID_OTP',
      );
    }
    assert.throws(
      () => verifyOtpLogin('+8801710000002', '000000'),
      (err: unknown) => err instanceof AuthError && err.code === 'OTP_LOCKED' && err.statusCode === 429,
    );

    // Even the previously valid code must now fail after 5 failed attempts
    assert.throws(
      () => verifyOtpLogin('+8801710000002', otp.sandboxOtpPreview),
      (err: unknown) => err instanceof AuthError && err.code === 'INVALID_OTP',
    );

    // Locked account cannot bypass password lockout via OTP
    const otpFresh = issueOtpCode('+8801710000002', 'login');
    ctx.db
      .prepare('UPDATE users SET locked_until = ? WHERE id = ?')
      .run(new Date(Date.now() + 10 * 60_000).toISOString(), user.id);

    assert.throws(
      () => verifyOtpLogin('+8801710000002', otpFresh.sandboxOtpPreview),
      (err: unknown) => err instanceof AuthError && err.code === 'ACCOUNT_LOCKED' && err.statusCode === 423,
    );
  } finally {
    ctx.cleanup();
  }
});

test('Security Audit: IDOR protection across donations, receipts, Ramadan plans, and calculations', async () => {
  const ctx = await startTestApp();
  try {
    const regA = await fetch(`${ctx.baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Donor A',
        email: 'idor-a@example.com',
        phone: '+8801710000011',
        password: 'StrongPassword123!',
      }),
    });
    const cookieA = `sz_session=${getCookieValue(regA, 'sz_session')}`;

    const regB = await fetch(`${ctx.baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Donor B',
        email: 'idor-b@example.com',
        phone: '+8801710000012',
        password: 'StrongPassword123!',
      }),
    });
    const cookieB = `sz_session=${getCookieValue(regB, 'sz_session')}`;

    // Donor A creates a calculation, a Ramadan plan, and a donation
    const calcA = await fetch(`${ctx.baseUrl}/api/v1/donor/calculations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ cash: 250000, heldFullLunarYear: true }),
    });
    assert.equal(calcA.status, 201);
    const calcIdA = ((await calcA.json()) as { calculation: { id: number } }).calculation.id;

    const planA = await fetch(`${ctx.baseUrl}/api/v1/planner/ramadan`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(planA.status, 200);
    const planIdA = ((await planA.json()) as { plan: { id: number } }).plan.id;

    const checkoutA = await fetch(`${ctx.baseUrl}/api/v1/donor/donations/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        type: 'zakat',
        amountBdt: 5000,
        paymentMethod: 'bkash',
        idempotencyKey: 'idor-test-a-1',
        planId: planIdA,
        allocations: [{ recipientId: 1, percent: 100 }],
      }),
    });
    assert.equal(checkoutA.status, 201);
    const checkoutDataA = (await checkoutA.json()) as {
      donationId: number;
      providerReference: string;
      webhookPayload: string;
      webhookSignature: string;
    };

    await fetch(`${ctx.baseUrl}/api/v1/donor/donations/sandbox-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        donationId: checkoutDataA.donationId,
        providerReference: checkoutDataA.providerReference,
        outcome: 'succeeded',
        webhookPayload: checkoutDataA.webhookPayload,
        webhookSignature: checkoutDataA.webhookSignature,
      }),
    });

    // Donor B cannot inspect Donor A's donation or download its PDF
    const viewOtherDonation = await fetch(`${ctx.baseUrl}/api/v1/donor/donations/${checkoutDataA.donationId}`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(viewOtherDonation.status, 403);

    const viewOtherPdf = await fetch(`${ctx.baseUrl}/api/v1/donor/donations/${checkoutDataA.donationId}/pdf`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(viewOtherPdf.status, 403);

    // Donor B cannot link Donor A's saved calculation to B's Ramadan plan
    const linkOtherCalc = await fetch(`${ctx.baseUrl}/api/v1/planner/ramadan`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        targetAmountBdt: 10000,
        plannedAmountBdt: 5000,
        savedZakatCalculationId: calcIdA,
      }),
    });
    assert.equal(linkOtherCalc.status, 403);

    // Donor B cannot link Donor A's Ramadan plan to B's donation checkout
    const linkOtherPlan = await fetch(`${ctx.baseUrl}/api/v1/donor/donations/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        type: 'zakat',
        amountBdt: 2000,
        paymentMethod: 'nagad',
        idempotencyKey: 'idor-test-b-1',
        planId: planIdA,
        allocations: [{ recipientId: 1, percent: 100 }],
      }),
    });
    assert.equal(linkOtherPlan.status, 403);
  } finally {
    ctx.cleanup();
  }
});

test('Security Audit: Validation bounds, safe URLs, CSV formula neutralization, and signed guest cookies', async () => {
  const ctx = await startTestApp();
  try {
    // URL safety checks
    assert.equal(isSafeWebUrl('https://manobshetu.org/about'), true);
    assert.equal(isSafeWebUrl('/src/assets/logo.png', { allowRelativePath: true }), true);
    assert.equal(isSafeWebUrl('javascript:alert(1)', { allowRelativePath: true }), false);
    assert.equal(isSafeWebUrl('data:text/html,<script>alert(1)</script>', { allowRelativePath: true }), false);
    assert.equal(isSafeWebUrl('//evil.example/phish', { allowRelativePath: true }), false);

    // CSV formula neutralization (including leading whitespace variants)
    assert.equal(sanitizeCsvCell('=1+1'), `"'=1+1"`);
    assert.equal(sanitizeCsvCell('  =SUM(A1:A2)'), `"'  =SUM(A1:A2)"`);
    assert.equal(sanitizeCsvCell('\t@cmd'), `"'\\t@cmd"`.replace('\\t', '\t'));

    const adminRes = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'manobshetuadmin@gmail.com', password: 'ProjectCse309' }),
    });
    const adminCookie = `sz_session=${getCookieValue(adminRes, 'sz_session')}`;

    const donorRes = await fetch(`${ctx.baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Validation Donor',
        email: 'val-sec@example.com',
        phone: '+8801710000021',
        password: 'StrongPassword123!',
      }),
    });
    const donorCookie = `sz_session=${getCookieValue(donorRes, 'sz_session')}`;

    // Invalid IDs return 400 rather than NaN/500
    for (const badId of ['abc', '-1', '0', '1.5']) {
      const badRes = await fetch(`${ctx.baseUrl}/api/v1/donor/donations/${badId}`, {
        headers: { Cookie: donorCookie },
      });
      assert.equal(badRes.status, 400);
    }

    // Invalid numeric inputs return 400 on calculations
    const badCalc = await fetch(`${ctx.baseUrl}/api/v1/donor/calculations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: donorCookie, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ cash: 'not-a-number', heldFullLunarYear: true }),
    });
    assert.equal(badCalc.status, 400);

    // Unsafe URLs rejected on hospital creation & volunteer registration
    const unsafeHospital = await fetch(`${ctx.baseUrl}/api/v1/blood/admin/hospitals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        name: 'Test Hospital',
        division: 'Dhaka',
        district: 'Dhaka',
        address: '123 Road',
        contactPhone: '+8801710000022',
        website: 'javascript:alert(document.cookie)',
      }),
    });
    assert.equal(unsafeHospital.status, 400);

    const unsafeVol = await fetch(`${ctx.baseUrl}/api/v1/volunteers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: donorCookie, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        fullName: 'Validation Donor',
        phone: '+8801710000021',
        email: 'val-sec@example.com',
        district: 'Dhaka',
        workingArea: 'Mirpur',
        profilePictureUrl: 'javascript:alert(1)',
      }),
    });
    assert.equal(unsafeVol.status, 400);

    // AI Assistant issues HMAC-signed HttpOnly sz_guest cookie and ignores tampered guest cookies
    const askRes = await fetch(`${ctx.baseUrl}/api/v1/assistant/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What counts as savings?', language: 'en' }),
    });
    assert.equal(askRes.status, 200);
    const guestSetCookie = askRes.headers.get('set-cookie') || '';
    assert.match(guestSetCookie, /sz_guest=/);
    assert.match(guestSetCookie, /HttpOnly/i);
    const guestCookieVal = getCookieValue(askRes, 'sz_guest');
    assert.ok(guestCookieVal && guestCookieVal.includes('.'));

    // Tampered signature yields empty conversation rather than accessing legitimate session
    const [guestIdPart] = guestCookieVal.split('.');
    const forgedLatest = await fetch(`${ctx.baseUrl}/api/v1/assistant/conversations/latest`, {
      headers: { Cookie: `sz_guest=${guestIdPart}.forgedsignature0000` },
    });
    assert.equal(forgedLatest.status, 200);
    const forgedBody = (await forgedLatest.json()) as { messages: unknown[] };
    assert.equal(forgedBody.messages.length, 0);

    const legitLatest = await fetch(`${ctx.baseUrl}/api/v1/assistant/conversations/latest`, {
      headers: { Cookie: `sz_guest=${guestCookieVal}` },
    });
    assert.equal(legitLatest.status, 200);
    const legitBody = (await legitLatest.json()) as { messages: unknown[] };
    assert.ok(legitBody.messages.length >= 2);
  } finally {
    ctx.cleanup();
  }
});

test('Security Audit: CORS, CSRF, security headers, log scrubbing, and backup verification', async () => {
  const ctx = await startTestApp();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manobshetu-sec-backup-'));
  const prevDbPath = serverConfig.sqliteDbPath;
  try {
    // 1. Security headers on API responses
    const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.ok(healthRes.headers.get('content-security-policy')?.includes("object-src 'none'"));
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(healthRes.headers.get('permissions-policy')?.includes('camera=()'));
    assert.equal(healthRes.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');

    // 2. Cross-site CORS / CSRF requests blocked even with X-Requested-With
    const evilCors = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ identifier: 'manobshetuadmin@gmail.com', password: 'ProjectCse309' }),
    });
    assert.equal(evilCors.status, 403);

    // 3. Path traversal rejected on backup verification endpoint
    const adminRes = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'manobshetuadmin@gmail.com', password: 'ProjectCse309' }),
    });
    const adminCookie = `sz_session=${getCookieValue(adminRes, 'sz_session')}`;

    const traversalRes = await fetch(`${ctx.baseUrl}/api/v1/admin/system/backups/..%2F..%2Fetc%2Fpasswd/verify`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'X-Requested-With': 'XMLHttpRequest' },
    });
    assert.equal(traversalRes.status, 400);

    // 4. Scrubbed logging redacts sensitive fields recursively
    const scrubbed = scrubSensitiveFields({
      email: 'donor@example.com',
      password: 'SecretValue123',
      nested: { sessionToken: 'raw-tok', otpCode: '123456', safeNote: 'ok' },
    });
    assert.equal(scrubbed.password, '[redacted]');
    assert.deepEqual(scrubbed.nested, {
      sessionToken: '[redacted]',
      otpCode: '[redacted]',
      safeNote: 'ok',
    });

    // 5. File-backed backup creates valid SQLite file with restricted 0o600 permissions
    serverConfig.sqliteDbPath = path.join(tempDir, 'test.db');
    resetDbForTests(null as unknown as DatabaseSync);
    getDb();
    const created = createDatabaseBackup();
    assert.equal(created.mode, 'sqlite_file');
    const verified = verifyDatabaseBackupFile(created.filename);
    assert.equal(verified.valid, true);
    assert.ok(verified.sizeBytes > 0);
    const mode = fs.statSync(path.join(tempDir, 'backups', created.filename)).mode & 0o777;
    assert.equal(mode, 0o600);
  } finally {
    resetDbForTests(null as unknown as DatabaseSync);
    serverConfig.sqliteDbPath = prevDbPath;
    fs.rmSync(tempDir, { recursive: true, force: true });
    ctx.cleanup();
  }
});
