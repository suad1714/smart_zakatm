import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { serverConfig } from '../config';
import { getDb, resetDbForTests } from '../db/sqlite/client';
import { createApiApp } from '../app';
import { escapeCsvCell } from '../services/operations/reportService';

const ADMIN_EMAIL = 'manobshetuadmin@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_INITIAL_PASSWORD || 'ProjectCse309';

async function startTestServer() {
  process.env.ADMIN_INITIAL_PASSWORD = ADMIN_PASSWORD;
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

function extractSessionCookie(res: globalThis.Response): string | undefined {
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(/(?:^|,\s*)(sz_session=[^;]+)/);
  return match?.[1];
}

function authHeaders(token?: string): Record<string, string> {
  if (!token) return {};
  if (token.startsWith('sz_session=')) {
    return { Cookie: token, 'X-Requested-With': 'XMLHttpRequest' };
  }
  return { Authorization: `Bearer ${token}` };
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; data: T; cookie?: string }> {
  const headers: Record<string, string> = { ...authHeaders(options.token) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, data, cookie: extractSessionCookie(res) };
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
    const adminLogin = await reqJson(baseUrl, '/api/v1/auth/login', {
      method: 'POST',
      body: { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.cookie;
    assert.ok(adminToken, 'Expected HttpOnly session cookie on admin login');

    // Seed real operational records via live APIs (since DB launches cleanly without demo data)
    const memberPhone = '+8801999111222';
    const memberReg = await reqJson(baseUrl, '/api/v1/auth/register', {
      method: 'POST',
      body: {
        name: 'Report Test Member',
        email: 'report-member@example.com',
        phone: memberPhone,
        password: 'UserPass123!',
      },
    });
    assert.equal(memberReg.status, 201);
    const memberToken = memberReg.cookie;
    assert.ok(memberToken, 'Expected HttpOnly session cookie on member registration');

    // Zakat donation
    const checkout = await reqJson<{
      donationId: number;
      providerReference: string;
      webhookPayload: string;
      webhookSignature: string;
    }>(baseUrl, '/api/v1/donor/donations/checkout', {
      method: 'POST',
      token: memberToken,
      body: {
        type: 'zakat',
        amountBdt: 15000,
        paymentMethod: 'bkash',
        idempotencyKey: 'report-test-zakat-1',
        allocations: [{ recipientId: 1, percent: 100 }],
      },
    });
    await reqJson(baseUrl, '/api/v1/donor/donations/sandbox-confirm', {
      method: 'POST',
      token: memberToken,
      body: {
        donationId: checkout.data.donationId,
        providerReference: checkout.data.providerReference,
        outcome: 'succeeded',
        webhookPayload: checkout.data.webhookPayload,
        webhookSignature: checkout.data.webhookSignature,
      },
    });

    // Volunteer lifecycle + approved hours + certificate
    const regVol = await reqJson<{ profile: { id: number } }>(
      baseUrl,
      '/api/v1/volunteers/register',
      {
        method: 'POST',
        token: memberToken,
        body: {
          fullName: 'Report Test Member',
          phone: memberPhone,
          email: 'report-member@example.com',
          district: 'Dhaka',
          workingArea: 'Mirpur',
          skills: 'Logistics',
        },
      },
    );
    const volId = regVol.data.profile.id;
    await reqJson(baseUrl, `/api/v1/volunteers/admin/volunteers/${volId}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'approved' },
    });
    const opps = await reqJson<{ opportunities: { id: number }[] }>(
      baseUrl,
      '/api/v1/volunteers/opportunities',
    );
    const oppId = opps.data.opportunities[0].id;
    const apply = await reqJson<{ application: { id: number } }>(
      baseUrl,
      `/api/v1/volunteers/opportunities/${oppId}/apply`,
      { method: 'POST', token: memberToken, body: { message: 'Ready' } },
    );
    const assign = await reqJson<{ assignment: { id: number } }>(
      baseUrl,
      `/api/v1/volunteers/admin/applications/${apply.data.application.id}/review`,
      { method: 'POST', token: adminToken, body: { decision: 'assigned', teamName: 'Relief Team' } },
    );
    const att = await reqJson<{ attendance: { id: number } }>(
      baseUrl,
      `/api/v1/volunteers/assignments/${assign.data.assignment.id}/attendance`,
      { method: 'POST', token: memberToken, body: { action: 'submit_hours', submittedHours: 6 } },
    );
    await reqJson(baseUrl, `/api/v1/volunteers/admin/attendance/${att.data.attendance.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { reviewDecision: 'approved', approvedHours: 6 },
    });
    await reqJson(baseUrl, '/api/v1/volunteers/admin/certificates', {
      method: 'POST',
      token: adminToken,
      body: { volunteerId: volId, title: 'Community Relief Certificate' },
    });

    // Blood donor + request + confirmed donation
    const regBlood = await reqJson<{ profile: { id: number } }>(
      baseUrl,
      '/api/v1/blood/donor/register',
      {
        method: 'POST',
        token: memberToken,
        body: {
          fullName: 'Report Test Member',
          phone: memberPhone,
          email: 'report-member@example.com',
          bloodGroup: 'O+',
          division: 'Dhaka',
          district: 'Dhaka',
          upazila: 'Mirpur',
          area: 'Mirpur 10',
        },
      },
    );
    const donorProfileId = regBlood.data.profile.id;
    await reqJson(baseUrl, `/api/v1/blood/admin/donors/${donorProfileId}/verification`, {
      method: 'PATCH',
      token: adminToken,
      body: { verificationStatus: 'verified' },
    });
    const reqBlood = await reqJson<{ request: { id: number } }>(baseUrl, '/api/v1/blood/requests', {
      method: 'POST',
      token: memberToken,
      body: {
        bloodGroup: 'O+',
        unitsNeeded: 1,
        patientName: 'Patient R',
        hospitalName: 'Dhaka Medical College Hospital',
        hospitalAddress: 'Secretariat Rd',
        district: 'Dhaka',
        requiredDate: '2026-12-20',
        requiredTime: '10:00',
        contactName: 'Coordinator',
        contactPhone: '+8801888111222',
        urgency: 'urgent',
      },
    });
    await reqJson(baseUrl, `/api/v1/blood/admin/requests/${reqBlood.data.request.id}/review`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'approved' },
    });
    await reqJson(baseUrl, '/api/v1/blood/admin/donations/confirm', {
      method: 'POST',
      token: adminToken,
      body: {
        donorId: donorProfileId,
        bloodRequestId: reqBlood.data.request.id,
        donationDate: '2026-12-01',
        hospitalLocation: 'Dhaka Medical College Hospital',
        units: 1,
      },
    });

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
    assert.ok(analytics.data.summary.totalDisbursedBdt >= 15000);
    assert.ok(analytics.data.summary.totalVerifiedHours >= 6);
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
      const csvRes: globalThis.Response = await fetch(`${baseUrl}${p}`, {
        headers: authHeaders(adminToken),
      });
      assert.equal(csvRes.status, 200, `Expected 200 for ${p}`);
      assert.match(csvRes.headers.get('content-type') || '', /text\/csv/i);
      const rawBuf = Buffer.from(await csvRes.arrayBuffer());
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
        assert.ok(!text.includes(memberPhone), `Donor phone leaked in ${p}`);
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
      const pdfRes: globalThis.Response = await fetch(`${baseUrl}${p}`, {
        headers: authHeaders(adminToken),
      });
      assert.equal(pdfRes.status, 200, `Expected 200 for ${p}`);
      assert.match(pdfRes.headers.get('content-type') || '', /application\/pdf/i);
      const buf = Buffer.from(await pdfRes.arrayBuffer());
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
    const adminLogin = await reqJson(baseUrl, '/api/v1/auth/login', {
      method: 'POST',
      body: { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    const adminToken = adminLogin.cookie;

    const regA = await reqJson(baseUrl, '/api/v1/auth/register', {
      method: 'POST',
      body: {
        name: 'Volunteer Alpha',
        email: 'vol.alpha@example.com',
        phone: '+8801755000111',
        password: 'DonorPass123!',
      },
    });
    const tokenA = regA.cookie;

    const regB = await reqJson(baseUrl, '/api/v1/auth/register', {
      method: 'POST',
      body: {
        name: 'Volunteer Beta',
        email: 'vol.beta@example.com',
        phone: '+8801755000222',
        password: 'DonorPass123!',
      },
    });
    const tokenB = regB.cookie;

    // Register and approve Volunteer A + register Volunteer B (0 hours)
    const volA = await reqJson<{ profile: { id: number; volunteerCode: string } }>(
      baseUrl,
      '/api/v1/volunteers/register',
      {
        method: 'POST',
        token: tokenA,
        body: {
          fullName: 'Volunteer Alpha',
          phone: '+8801755000111',
          email: 'vol.alpha@example.com',
          district: 'Dhaka',
          workingArea: 'Dhanmondi',
          skills: 'Logistics',
        },
      },
    );
    const volAId = volA.data.profile.id;
    const volACode = volA.data.profile.volunteerCode;
    await reqJson(baseUrl, `/api/v1/volunteers/admin/volunteers/${volAId}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'approved' },
    });

    const volB = await reqJson<{ profile: { id: number } }>(
      baseUrl,
      '/api/v1/volunteers/register',
      {
        method: 'POST',
        token: tokenB,
        body: {
          fullName: 'Volunteer Beta',
          phone: '+8801755000222',
          email: 'vol.beta@example.com',
          district: 'Dhaka',
          workingArea: 'Banani',
        },
      },
    );
    const volBId = volB.data.profile.id;
    await reqJson(baseUrl, `/api/v1/volunteers/admin/volunteers/${volBId}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'approved' },
    });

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

    // 3. Apply & assign Volunteer A, then QR Attendance check-in / duplicate guard / check-out / expiry guard
    const opps = await reqJson<{ opportunities: { id: number }[] }>(
      baseUrl,
      '/api/v1/volunteers/opportunities',
    );
    const oppId = opps.data.opportunities[0].id;
    const applyRes = await reqJson<{ application: { id: number } }>(
      baseUrl,
      `/api/v1/volunteers/opportunities/${oppId}/apply`,
      { method: 'POST', token: tokenA, body: { message: 'Ready for duty' } },
    );
    await reqJson(baseUrl, `/api/v1/volunteers/admin/applications/${applyRes.data.application.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'assigned', teamName: 'Operations Team' },
    });

    const volDash = await reqJson<{
      profile: { id: number; volunteerCode: string };
      assignments: { id: number; opportunityId: number; attendance?: { id?: number; reviewStatus: string } }[];
    }>(baseUrl, '/api/v1/volunteers/dashboard', { token: tokenA });
    assert.equal(volDash.status, 200);
    const openAssignment = volDash.data.assignments.find(
      (a) => a.attendance?.reviewStatus !== 'approved',
    );
    assert.ok(openAssignment, 'Expected an open assignment for Volunteer Alpha');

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

    const redeemIn = await reqJson<{ attendance: { id: number; attendanceStatus: string } }>(
      baseUrl,
      '/api/v1/volunteers/attendance/qr-redeem',
      { method: 'POST', token: tokenA, body: { tokenCode: checkInCode } },
    );
    assert.equal(redeemIn.status, 200);
    const attId = redeemIn.data.attendance.id;

    // Duplicate check-in must be rejected
    const dupIn = await reqJson(baseUrl, '/api/v1/volunteers/attendance/qr-redeem', {
      method: 'POST',
      token: tokenA,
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
      { method: 'POST', token: tokenA, body: { tokenCode: genOut.data.token.tokenCode } },
    );
    assert.equal(redeemOut.status, 200);
    assert.equal(
      redeemOut.data.attendance.reviewStatus || redeemOut.data.attendance.review_status,
      'pending_review',
    );

    // Expired token must be rejected
    const adminRow = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get() as { id: number };
    db.prepare(
      `INSERT INTO volunteer_attendance_tokens (opportunity_id, token_code, action_type, expires_at, created_by, is_active, created_at)
       VALUES (?, 'QR-EXPIRED-TEST', 'check_in', datetime('now', '-2 hours'), ?, 1, datetime('now', '-3 hours'))`,
    ).run(openAssignment.opportunityId, adminRow.id);
    const expRes = await reqJson(baseUrl, '/api/v1/volunteers/attendance/qr-redeem', {
      method: 'POST',
      token: tokenA,
      body: { tokenCode: 'QR-EXPIRED-TEST' },
    });
    assert.equal(expRes.status, 400);

    // 4. Verified Certificates: cannot issue for volunteer with 0 verified hours
    const zeroHoursCert = await reqJson(baseUrl, '/api/v1/volunteers/admin/certificates', {
      method: 'POST',
      token: adminToken,
      body: { volunteerId: volBId, title: 'Should Fail Zero Hours' },
    });
    assert.equal(zeroHoursCert.status, 400);

    // Approve Volunteer A's hours and issue verified certificate
    await reqJson(baseUrl, `/api/v1/volunteers/admin/attendance/${attId}/review`, {
      method: 'POST',
      token: adminToken,
      body: { reviewDecision: 'approved', approvedHours: 5 },
    });
    const issuedCert = await reqJson<{ certificate: { id: number; certificateCode: string } }>(
      baseUrl,
      '/api/v1/volunteers/admin/certificates',
      {
        method: 'POST',
        token: adminToken,
        body: { volunteerId: volAId, title: 'Verified Service Excellence' },
      },
    );
    assert.equal(issuedCert.status, 201);
    const certCode = issuedCert.data.certificate.certificateCode;

    // Valid certificate PDF + Digital Volunteer ID PDF for Volunteer A
    const myCerts = await reqJson<{ certificates: { id: number; certificateCode: string }[] }>(
      baseUrl,
      '/api/v1/volunteers/certificates/mine',
      { token: tokenA },
    );
    assert.equal(myCerts.status, 200);
    assert.ok(myCerts.data.certificates.length >= 1);

    const certPdf = await fetch(
      `${baseUrl}/api/v1/volunteers/certificates/${myCerts.data.certificates[0].id}/pdf`,
      { headers: authHeaders(tokenA) },
    );
    assert.equal(certPdf.status, 200);
    assert.equal(Buffer.from(await certPdf.arrayBuffer()).subarray(0, 5).toString('utf8'), '%PDF-');

    const idPdf = await fetch(`${baseUrl}/api/v1/volunteers/id-card/pdf`, {
      headers: authHeaders(tokenA),
    });
    assert.equal(idPdf.status, 200);
    assert.equal(Buffer.from(await idPdf.arrayBuffer()).subarray(0, 5).toString('utf8'), '%PDF-');

    // Submit & approve a blood request for public verify test
    const reqBlood = await reqJson<{ request: { id: number; requestCode: string } }>(
      baseUrl,
      '/api/v1/blood/requests',
      {
        method: 'POST',
        token: tokenA,
        body: {
          bloodGroup: 'B+',
          unitsNeeded: 1,
          patientName: 'Patient V',
          hospitalName: 'Dhaka Medical College Hospital',
          hospitalAddress: 'Secretariat Rd',
          district: 'Dhaka',
          requiredDate: '2026-12-21',
          requiredTime: '11:00',
          contactName: 'Coordinator',
          contactPhone: '+8801755000999',
          urgency: 'emergency',
        },
      },
    );
    await reqJson(baseUrl, `/api/v1/blood/admin/requests/${reqBlood.data.request.id}/review`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'approved' },
    });
    const brCode = reqBlood.data.request.requestCode;

    // 5. Privacy-Safe Public Verification (CERT, VOL, BR) — no phone/email/emergency leaks
    for (const code of [certCode, volACode, brCode]) {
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
    const adminLogin = await reqJson<{ user: { id: number } }>(
      baseUrl,
      '/api/v1/auth/login',
      {
        method: 'POST',
        body: { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD },
      },
    );
    const adminToken = adminLogin.cookie;
    const adminId = adminLogin.data.user.id;

    const memberReg = await reqJson<{ user: { id: number } }>(
      baseUrl,
      '/api/v1/auth/register',
      {
        method: 'POST',
        body: {
          name: 'RBAC Member',
          email: 'rbac.member@example.com',
          phone: '+8801766000111',
          password: 'DonorPass123!',
        },
      },
    );
    const memberToken = memberReg.cookie;
    const memberId = memberReg.data.user.id;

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
      token: memberToken,
      body: { notes: 'Morning slot preferred' },
    });
    assert.equal(regCamp.status, 201);

    const dupCamp = await reqJson(baseUrl, `/api/v1/blood/camps/${campId}/register`, {
      method: 'POST',
      token: memberToken,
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
    const forbiddenUsers = await reqJson(baseUrl, '/api/v1/admin/users', { token: memberToken });
    assert.equal(forbiddenUsers.status, 403);

    const usersRes = await reqJson<{ users: { id: number; email: string; role: string }[] }>(
      baseUrl,
      '/api/v1/admin/users',
      { token: adminToken },
    );
    assert.equal(usersRes.status, 200);
    assert.ok(usersRes.data.users.some((u) => u.email === ADMIN_EMAIL));

    const selfDemote = await reqJson(baseUrl, `/api/v1/admin/users/${adminId}/roles`, {
      method: 'PATCH',
      token: adminToken,
      body: { role: 'donor', capabilities: [] },
    });
    assert.equal(selfDemote.status, 400);

    const grantCap = await reqJson<{ user: { capabilities: string[] } }>(
      baseUrl,
      `/api/v1/admin/users/${memberId}/roles`,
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
