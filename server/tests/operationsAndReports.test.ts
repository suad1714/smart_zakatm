import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { serverConfig } from '../config';
import { getDb, resetDbForTests } from '../db/sqlite/client';
import { createApiApp } from '../app';
import { escapeCsvCell } from '../services/operations/reportService';

async function startTestServer() {
  serverConfig.sqliteDbPath = ':memory:';
  resetDbForTests(null as unknown as ReturnType<typeof getDb>);
  const db = getDb();
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, baseUrl, db };
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

test('CSV formula-injection escaping and RFC-4180 quoting', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A5)'), `"'=SUM(A1:A5)"`);
  assert.equal(escapeCsvCell('+cmd|\' /C calc\'!A0'), `"'+cmd|' /C calc'!A0"`);
  assert.equal(escapeCsvCell('-2+3'), `"'-2+3"`);
  assert.equal(escapeCsvCell('@evil'), `"'@evil"`);
  assert.equal(escapeCsvCell('Dhaka, "BD"'), `"Dhaka, ""BD"""`);
  assert.equal(escapeCsvCell('Normal Text'), '"Normal Text"');
  assert.equal(escapeCsvCell(null), '""');
});

test('Executive Reports: All structured CSV and A4 PDF reports + analytics return real verified output', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const adminLogin = await reqJson<{ sessionToken: string }>(baseUrl, '/api/v1/auth/login', {
      method: 'POST',
      body: { identifier: 'admin@smartzakat.org', password: 'AdminPass123!' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.sessionToken;

    // 1. Live analytics endpoint
    const analytics = await reqJson<{
      summary: {
        totalDisbursedBdt: number;
        approvedVolunteers: number;
        totalVerifiedHours: number;
        certificatesIssued: number;
        verifiedBloodDonors: number;
      };
      volunteersByDistrict: unknown[];
      donorsByBloodGroup: unknown[];
    }>(baseUrl, '/api/v1/admin/analytics', { token: adminToken });
    assert.equal(analytics.status, 200);
    assert.ok(analytics.data.summary.totalDisbursedBdt > 0);
    assert.ok(analytics.data.summary.totalVerifiedHours >= 5);
    assert.ok(analytics.data.summary.certificatesIssued >= 1);
    assert.ok(analytics.data.volunteersByDistrict.length > 0);
    assert.ok(analytics.data.donorsByBloodGroup.length > 0);

    // 2. Structured CSV reports (UTF-8 BOM, headers, executive summary, totals, no phone leaks)
    const csvPaths = [
      '/api/v1/admin/reports/disbursements.csv',
      '/api/v1/volunteers/admin/export-hours',
      '/api/v1/blood/admin/export-donations',
      '/api/v1/blood/admin/export?kind=requests',
      '/api/v1/blood/admin/export?kind=donors',
    ];
    for (const p of csvPaths) {
      const res = await fetch(`${baseUrl}${p}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(res.status, 200, `Expected 200 for ${p}`);
      assert.match(res.headers.get('content-type') || '', /text\/csv/i);
      const rawBuf = Buffer.from(await res.arrayBuffer());
      assert.equal(rawBuf[0], 0xef, `Expected UTF-8 BOM byte 0 on ${p}`);
      assert.equal(rawBuf[1], 0xbb, `Expected UTF-8 BOM byte 1 on ${p}`);
      assert.equal(rawBuf[2], 0xbf, `Expected UTF-8 BOM byte 2 on ${p}`);
      const text = rawBuf.toString('utf8');
      assert.ok(text.includes('Manobshetu'), `Expected organization header on ${p}`);
      assert.ok(text.includes('EXECUTIVE SUMMARY'), `Expected executive summary on ${p}`);
      assert.ok(
        text.includes('GRAND TOTAL') || text.includes('TOTAL') || text.includes('SUMMARY'),
        `Expected summary/totals row on ${p}`,
      );
      if (p.includes('/blood/')) {
        // Never leak seeded donor phone numbers in blood exports
        assert.ok(!text.includes('+8801711000'), `Donor phone leaked in ${p}`);
      }
    }

    // 3. Branded A4 PDF reports
    const pdfPaths = [
      '/api/v1/admin/reports/disbursements.pdf',
      '/api/v1/volunteers/admin/export-report.pdf',
      '/api/v1/blood/admin/export-report.pdf',
      '/api/v1/admin/reports/humanitarian-impact.pdf',
    ];
    for (const p of pdfPaths) {
      const res = await fetch(`${baseUrl}${p}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(res.status, 200, `Expected 200 for ${p}`);
      assert.match(res.headers.get('content-type') || '', /application\/pdf/i);
      const buf = Buffer.from(await res.arrayBuffer());
      assert.ok(buf.subarray(0, 5).toString('utf8') === '%PDF-', `Expected %PDF- header for ${p}`);
      assert.ok(buf.byteLength > 2000, `Expected substantial PDF body for ${p}, got ${buf.byteLength}`);
    }
  } finally {
    server.close();
  }
});

test('Volunteer Operations: Categories, Teams, QR Attendance, Verified Certificates, Digital ID & Privacy-Safe Verify', async () => {
  const { server, baseUrl, db } = await startTestServer();
  try {
    const adminLogin = await reqJson<{ sessionToken: string }>(baseUrl, '/api/v1/auth/login', {
      method: 'POST',
      body: { identifier: 'admin@smartzakat.org', password: 'AdminPass123!' },
    });
    const adminToken = adminLogin.data.sessionToken;

    const rahimLogin = await reqJson<{ sessionToken: string; user: { id: number } }>(
      baseUrl,
      '/api/v1/auth/login',
      {
        method: 'POST',
        body: { identifier: 'rahim@example.com', password: 'DonorPass123!' },
      },
    );
    const rahimToken = rahimLogin.data.sessionToken;

    // 1. Seeded 14 volunteer categories + create new category
    const catsRes = await reqJson<{ categories: { id: number; name: string }[] }>(
      baseUrl,
      '/api/v1/volunteers/categories',
    );
    assert.equal(catsRes.status, 200);
    assert.ok(catsRes.data.categories.length >= 14);

    const newCat = await reqJson<{ category: { id: number; name: string } }>(
      baseUrl,
      '/api/v1/volunteers/admin/categories',
      {
        method: 'POST',
        token: adminToken,
        body: { name: 'Disaster River Rescue', nameBn: 'নদী উদ্ধার দল', description: 'Flood boat logistics' },
      },
    );
    assert.equal(newCat.status, 201);

    // 2. Volunteer Teams CRUD
    const teamsRes = await reqJson<{ teams: { id: number; name: string }[] }>(
      baseUrl,
      '/api/v1/volunteers/teams',
      { token: adminToken },
    );
    assert.equal(teamsRes.status, 200);
    assert.ok(teamsRes.data.teams.length >= 2);

    const createTeam = await reqJson<{ team: { id: number } }>(
      baseUrl,
      '/api/v1/volunteers/admin/teams',
      {
        method: 'POST',
        token: adminToken,
        body: { name: 'Winter Blanket Rapid Unit', objective: 'North Bengal distribution' },
      },
    );
    assert.equal(createTeam.status, 201);

    // 3. QR Attendance check-in / duplicate guard / check-out (never auto-approves hours) / expiry guard
    const volDash = await reqJson<{
      profile: { id: number; volunteerCode: string };
      assignments: { id: number; opportunityId: number; attendance?: { reviewStatus: string } }[];
    }>(baseUrl, '/api/v1/volunteers/dashboard', { token: rahimToken });
    assert.equal(volDash.status, 200);
    const openAssignment = volDash.data.assignments.find(
      (a) => a.attendance?.reviewStatus !== 'approved',
    );
    assert.ok(openAssignment, 'Expected an open assignment for Rahim');

    const genIn = await reqJson<{ token: { tokenCode: string } }>(
      baseUrl,
      `/api/v1/volunteers/admin/opportunities/${openAssignment.opportunityId}/qr-token`,
      {
        method: 'POST',
        token: adminToken,
        body: { actionType: 'check_in', ttlMinutes: 60 },
      },
    );
    assert.equal(genIn.status, 201);
    const checkInCode = genIn.data.token.tokenCode;

    const redeemIn = await reqJson<{ attendance: { attendanceStatus: string } }>(
      baseUrl,
      '/api/v1/volunteers/attendance/qr-redeem',
      { method: 'POST', token: rahimToken, body: { tokenCode: checkInCode } },
    );
    assert.equal(redeemIn.status, 200);

    // Duplicate check-in must be rejected
    const dupIn = await reqJson(baseUrl, '/api/v1/volunteers/attendance/qr-redeem', {
      method: 'POST',
      token: rahimToken,
      body: { tokenCode: checkInCode },
    });
    assert.equal(dupIn.status, 409);

    // Generate & redeem check-out token -> reviewStatus stays pending_review (never self-approved)
    const genOut = await reqJson<{ token: { tokenCode: string } }>(
      baseUrl,
      `/api/v1/volunteers/admin/opportunities/${openAssignment.opportunityId}/qr-token`,
      {
        method: 'POST',
        token: adminToken,
        body: { actionType: 'check_out', ttlMinutes: 60 },
      },
    );
    assert.equal(genOut.status, 201);
    const redeemOut = await reqJson<{ attendance: { reviewStatus?: string; review_status?: string } }>(
      baseUrl,
      '/api/v1/volunteers/attendance/qr-redeem',
      { method: 'POST', token: rahimToken, body: { tokenCode: genOut.data.token.tokenCode } },
    );
    assert.equal(redeemOut.status, 200);
    assert.equal(
      redeemOut.data.attendance.reviewStatus || redeemOut.data.attendance.review_status,
      'pending_review',
    );

    // Expired token must be rejected
    db.prepare(
      `INSERT INTO volunteer_attendance_tokens (opportunity_id, token_code, action_type, expires_at, created_by, is_active, created_at)
       VALUES (?, 'QR-EXPIRED-TEST', 'check_in', datetime('now', '-2 hours'), 1, 1, datetime('now', '-3 hours'))`,
    ).run(openAssignment.opportunityId);
    const expRes = await reqJson(baseUrl, '/api/v1/volunteers/attendance/qr-redeem', {
      method: 'POST',
      token: rahimToken,
      body: { tokenCode: 'QR-EXPIRED-TEST' },
    });
    assert.equal(expRes.status, 400);

    // 4. Verified Certificates: cannot issue for volunteer with 0 verified hours
    const freshVolRow = db
      .prepare(
        `SELECT id FROM volunteer_profiles WHERE volunteer_code != 'VOL-1001' LIMIT 1`,
      )
      .get() as { id: number } | undefined;
    if (freshVolRow) {
      const zeroHoursCert = await reqJson(baseUrl, '/api/v1/volunteers/admin/certificates', {
        method: 'POST',
        token: adminToken,
        body: { volunteerId: freshVolRow.id, title: 'Should Fail Zero Hours' },
      });
      assert.equal(zeroHoursCert.status, 400);
    }

    // Valid certificate PDF + Digital Volunteer ID PDF for Rahim (VOL-1001)
    const myCerts = await reqJson<{ certificates: { id: number; certificateCode: string }[] }>(
      baseUrl,
      '/api/v1/volunteers/certificates/mine',
      { token: rahimToken },
    );
    assert.equal(myCerts.status, 200);
    assert.ok(myCerts.data.certificates.length >= 1);

    const certPdf = await fetch(
      `${baseUrl}/api/v1/volunteers/certificates/${myCerts.data.certificates[0].id}/pdf`,
      { headers: { Authorization: `Bearer ${rahimToken}` } },
    );
    assert.equal(certPdf.status, 200);
    assert.equal(Buffer.from(await certPdf.arrayBuffer()).subarray(0, 5).toString('utf8'), '%PDF-');

    const idPdf = await fetch(`${baseUrl}/api/v1/volunteers/id-card/pdf`, {
      headers: { Authorization: `Bearer ${rahimToken}` },
    });
    assert.equal(idPdf.status, 200);
    assert.equal(Buffer.from(await idPdf.arrayBuffer()).subarray(0, 5).toString('utf8'), '%PDF-');

    // 5. Privacy-Safe Public Verification (CERT, VOL, BR) — no phone/email/emergency leaks
    for (const code of ['CERT-2026-1001', 'VOL-1001', 'BR-1001']) {
      const vRes = await reqJson<{ verification: Record<string, unknown> }>(
        baseUrl,
        `/api/v1/public/verify/${code}`,
      );
      assert.equal(vRes.status, 200, `Expected 200 verifying ${code}`);
      const payloadStr = JSON.stringify(vRes.data.verification);
      assert.ok(!payloadStr.includes('+880'), `Phone leaked on /verify/${code}`);
      assert.ok(!payloadStr.includes('@example.com'), `Email leaked on /verify/${code}`);
      assert.equal(vRes.data.verification.phone, undefined);
      assert.equal(vRes.data.verification.emergencyContact, undefined);
    }
  } finally {
    server.close();
  }
});

test('Blood Directory, Blood Donation Camps & Super Admin RBAC Safeguards', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const adminLogin = await reqJson<{ sessionToken: string; user: { id: number } }>(
      baseUrl,
      '/api/v1/auth/login',
      {
        method: 'POST',
        body: { identifier: 'admin@smartzakat.org', password: 'AdminPass123!' },
      },
    );
    const adminToken = adminLogin.data.sessionToken;
    const adminId = adminLogin.data.user.id;

    const rahimLogin = await reqJson<{ sessionToken: string; user: { id: number } }>(
      baseUrl,
      '/api/v1/auth/login',
      {
        method: 'POST',
        body: { identifier: 'rahim@example.com', password: 'DonorPass123!' },
      },
    );
    const rahimToken = rahimLogin.data.sessionToken;
    const rahimId = rahimLogin.data.user.id;

    // 1. Seeded hospitals + create hospital
    const hosps = await reqJson<{ hospitals: unknown[] }>(baseUrl, '/api/v1/blood/hospitals');
    assert.equal(hosps.status, 200);
    assert.ok(hosps.data.hospitals.length >= 6);

    const createHosp = await reqJson(baseUrl, '/api/v1/blood/admin/hospitals', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Rajshahi Medical College Hospital',
        division: 'Rajshahi',
        district: 'Rajshahi',
        address: 'Laxmipur, Rajshahi',
        contactPhone: '+880721-772150',
        hasBloodBank: true,
      },
    });
    assert.equal(createHosp.status, 201);

    // 2. Seeded blood donation camps + slot registration + duplicate guard
    const camps = await reqJson<{ camps: { id: number; remainingSlots: number }[] }>(
      baseUrl,
      '/api/v1/blood/camps',
    );
    assert.equal(camps.status, 200);
    assert.ok(camps.data.camps.length >= 2);

    const campId = camps.data.camps[0].id;
    const regCamp = await reqJson(baseUrl, `/api/v1/blood/camps/${campId}/register`, {
      method: 'POST',
      token: rahimToken,
      body: { notes: 'Morning slot preferred' },
    });
    assert.equal(regCamp.status, 201);

    const dupCamp = await reqJson(baseUrl, `/api/v1/blood/camps/${campId}/register`, {
      method: 'POST',
      token: rahimToken,
      body: {},
    });
    assert.equal(dupCamp.status, 409);

    // 3. Public verified emergency blood requests never expose phone numbers
    const pubReq = await reqJson<{ requests: Record<string, unknown>[] }>(
      baseUrl,
      '/api/v1/blood/requests/public',
    );
    assert.equal(pubReq.status, 200);
    assert.ok(!JSON.stringify(pubReq.data.requests).includes('+880'));

    // 4. Super Admin RBAC: non-admin blocked, admin can update member roles, self-demotion blocked
    const forbiddenUsers = await reqJson(baseUrl, '/api/v1/admin/users', { token: rahimToken });
    assert.equal(forbiddenUsers.status, 403);

    const usersRes = await reqJson<{ users: { id: number; role: string }[] }>(
      baseUrl,
      '/api/v1/admin/users',
      { token: adminToken },
    );
    assert.equal(usersRes.status, 200);
    assert.ok(usersRes.data.users.length >= 2);

    const selfDemote = await reqJson(baseUrl, `/api/v1/admin/users/${adminId}/roles`, {
      method: 'PATCH',
      token: adminToken,
      body: { role: 'donor', capabilities: [] },
    });
    assert.equal(selfDemote.status, 400);

    const grantCap = await reqJson<{ user: { capabilities: string[] } }>(
      baseUrl,
      `/api/v1/admin/users/${rahimId}/roles`,
      {
        method: 'PATCH',
        token: adminToken,
        body: { role: 'donor', capabilities: ['volunteer_coordinator'] },
      },
    );
    assert.equal(grantCap.status, 200);
    assert.ok(grantCap.data.user.capabilities.includes('volunteer_coordinator'));
  } finally {
    server.close();
  }
});
