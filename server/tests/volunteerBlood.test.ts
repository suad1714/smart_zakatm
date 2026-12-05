import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { serverConfig } from '../config';
import { getDb, resetDbForTests } from '../db/sqlite/client';
import { createApiApp } from '../app';

const ADMIN_PASSWORD = process.env.ADMIN_INITIAL_PASSWORD || 'ProjectCse309';

async function startTestServer() {
  process.env.ADMIN_INITIAL_PASSWORD = ADMIN_PASSWORD;
  serverConfig.sqliteDbPath = ':memory:';
  // Force fresh in-memory DB instance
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

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; data: T; cookie?: string }> {
  const headers: Record<string, string> = {};
  if (options.token) {
    if (options.token.startsWith('sz_session=')) {
      headers['Cookie'] = options.token;
      headers['X-Requested-With'] = 'XMLHttpRequest';
    } else {
      headers['Authorization'] = `Bearer ${options.token}`;
    }
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, data, cookie: extractSessionCookie(res) };
}

test('Part I: Complete Volunteer Management Lifecycle (12 steps) + Security Checks', async () => {
  const { server, baseUrl, db } = await startTestServer();
  try {
    // Register a brand new regular user for clean lifecycle test
    const regUser = await reqJson<{ user: { id: number } }>(
      baseUrl,
      '/api/v1/auth/register',
      {
        method: 'POST',
        body: {
          name: 'Tariqul Islam',
          email: 'tariqul@example.com',
          phone: '+8801711888111',
          password: 'UserPass123!',
        },
      },
    );
    assert.equal(regUser.status, 201);
    const userToken = regUser.cookie;
    assert.ok(userToken);

    // Login as Admin
    const adminLogin = await reqJson(baseUrl, '/api/v1/auth/login', {
      method: 'POST',
      body: { identifier: 'manobshetuadmin@gmail.com', password: ADMIN_PASSWORD },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.cookie;
    assert.ok(adminToken);

    // Security check: ordinary user CANNOT access admin overview
    const forbiddenAdmin = await reqJson(baseUrl, '/api/v1/volunteers/admin/overview', {
      token: userToken,
    });
    assert.equal(forbiddenAdmin.status, 403);

    // 1. Register as volunteer
    const regVol = await reqJson<{ profile: { id: number; volunteerCode: string; status: string } }>(
      baseUrl,
      '/api/v1/volunteers/register',
      {
        method: 'POST',
        token: userToken,
        body: {
          fullName: 'Tariqul Islam',
          phone: '+8801711888111',
          email: 'tariqul@example.com',
          district: 'Dhaka',
          workingArea: 'Mirpur',
          skills: 'Packaging, Logistics',
          interests: 'Food Distribution',
          availableDays: 'Friday, Saturday',
          availableTimes: '09:00 - 15:00',
          emergencyContact: '+8801711999111',
          intro: 'Ready to help community food drives.',
        },
      },
    );
    assert.equal(regVol.status, 201);
    assert.ok(regVol.data.profile.volunteerCode.startsWith('VOL-'));
    assert.equal(regVol.data.profile.status, 'pending_verification');
    const volunteerId = regVol.data.profile.id;

    // Security check: user cannot edit another volunteer's profile
    const otherUser = await reqJson(baseUrl, '/api/v1/auth/register', {
      method: 'POST',
      body: {
        name: 'Second Volunteer',
        email: 'second.vol@example.com',
        phone: '+8801711888222',
        password: 'UserPass123!',
      },
    });
    const otherVol = await reqJson<{ profile: { id: number } }>(
      baseUrl,
      '/api/v1/volunteers/register',
      {
        method: 'POST',
        token: otherUser.cookie,
        body: {
          fullName: 'Second Volunteer',
          phone: '+8801711888222',
          email: 'second.vol@example.com',
          district: 'Dhaka',
          workingArea: 'Dhanmondi',
        },
      },
    );
    const editOther = await reqJson(baseUrl, '/api/v1/volunteers/profile', {
      method: 'PATCH',
      token: userToken,
      body: { profileId: otherVol.data.profile.id, fullName: 'Hacked Name' },
    });
    assert.equal(editOther.status, 403);

    // 2. Approve volunteer as administrator
    const approveVol = await reqJson<{ profile: { status: string } }>(
      baseUrl,
      `/api/v1/volunteers/admin/volunteers/${volunteerId}/status`,
      { method: 'PATCH', token: adminToken, body: { status: 'approved' } },
    );
    assert.equal(approveVol.status, 200);
    assert.equal(approveVol.data.profile.status, 'approved');

    // 3 & 4. Create and publish a new opportunity
    const createOpp = await reqJson<{ opportunity: { id: number; status: string } }>(
      baseUrl,
      '/api/v1/volunteers/admin/opportunities',
      {
        method: 'POST',
        token: adminToken,
        body: {
          title: 'Mirpur Winter Blanket & Food Drive',
          description: 'Distribute warm blankets and nutrition packs.',
          category: 'Food Distribution',
          location: 'Mirpur 11 Stadium Gate',
          district: 'Dhaka',
          area: 'Mirpur 11',
          eventDate: '2026-12-29',
          startTime: '09:00',
          endTime: '14:00',
          requiredVolunteers: 10,
          requiredSkills: 'Logistics',
          eligibility: 'Approved volunteers',
          applicationDeadline: '2026-12-27',
          responsibilities: 'Register families and distribute parcels.',
          coordinatorName: 'Field Coordinator',
          coordinatorPhone: '+8801700000010',
          coordinatorEmail: 'manobshetuadmin@gmail.com',
          shifts: ['Morning (09:00 - 11:30)', 'Afternoon (11:30 - 14:00)'],
          teams: [
            { teamName: 'Registration Team', requiredCount: 4 },
            { teamName: 'Distribution Team', requiredCount: 6 },
          ],
          status: 'published',
        },
      },
    );
    assert.equal(createOpp.status, 201);
    const oppId = createOpp.data.opportunity.id;

    // 5. Apply as volunteer
    const applyRes = await reqJson<{ application: { id: number; status: string } }>(
      baseUrl,
      `/api/v1/volunteers/opportunities/${oppId}/apply`,
      {
        method: 'POST',
        token: userToken,
        body: { message: 'Available for morning shift.', selectedShift: 'Morning (09:00 - 11:30)' },
      },
    );
    assert.equal(applyRes.status, 201);
    const appId = applyRes.data.application.id;

    // Duplicate application prevented
    const dupApply = await reqJson(baseUrl, `/api/v1/volunteers/opportunities/${oppId}/apply`, {
      method: 'POST',
      token: userToken,
      body: { message: 'Duplicate' },
    });
    assert.equal(dupApply.status, 400);

    // Security check: volunteer cannot approve own application
    const selfApprove = await reqJson(baseUrl, `/api/v1/volunteers/admin/applications/${appId}/review`, {
      method: 'POST',
      token: userToken,
      body: { decision: 'approved' },
    });
    assert.equal(selfApprove.status, 403);

    // 6 & 7. Approve application & assign volunteer to Registration Team
    const assignRes = await reqJson<{
      application: { status: string };
      assignment: { id: number; teamName: string; coordinatorPhone: string };
    }>(baseUrl, `/api/v1/volunteers/admin/applications/${appId}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'assigned', teamName: 'Registration Team', roleNotes: 'Desk 1 lead' },
    });
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.data.application.status, 'assigned');
    assert.equal(assignRes.data.assignment.teamName, 'Registration Team');
    const assignmentId = assignRes.data.assignment.id;

    // 8, 9, 10. Check in, check out, submit completed hours & report
    const checkIn = await reqJson<{ attendance: { id: number; attendanceStatus: string } }>(
      baseUrl,
      `/api/v1/volunteers/assignments/${assignmentId}/attendance`,
      { method: 'POST', token: userToken, body: { action: 'check_in' } },
    );
    assert.equal(checkIn.status, 200);
    assert.equal(checkIn.data.attendance.attendanceStatus, 'checked_in');
    const attendanceId = checkIn.data.attendance.id;

    const checkOut = await reqJson<{ attendance: { attendanceStatus: string } }>(
      baseUrl,
      `/api/v1/volunteers/assignments/${assignmentId}/attendance`,
      { method: 'POST', token: userToken, body: { action: 'check_out' } },
    );
    assert.equal(checkOut.status, 200);
    assert.equal(checkOut.data.attendance.attendanceStatus, 'checked_out');

    const submitHours = await reqJson<{ attendance: { reviewStatus: string; submittedHours: number } }>(
      baseUrl,
      `/api/v1/volunteers/assignments/${assignmentId}/attendance`,
      {
        method: 'POST',
        token: userToken,
        body: { action: 'submit_hours', submittedHours: 5, completionReport: 'Distributed 80 packs.' },
      },
    );
    assert.equal(submitHours.status, 200);
    assert.equal(submitHours.data.attendance.reviewStatus, 'pending_review');
    assert.equal(submitHours.data.attendance.submittedHours, 5);

    // 11. Approve hours as coordinator
    const approveHours = await reqJson<{ attendance: { reviewStatus: string; approvedHours: number } }>(
      baseUrl,
      `/api/v1/volunteers/admin/attendance/${attendanceId}/review`,
      {
        method: 'POST',
        token: adminToken,
        body: { reviewDecision: 'approved', approvedHours: 5, note: 'Verified on site.' },
      },
    );
    assert.equal(approveHours.status, 200);
    assert.equal(approveHours.data.attendance.reviewStatus, 'approved');
    assert.equal(approveHours.data.attendance.approvedHours, 5);

    // 12. Confirm volunteer dashboard displays updated stats & history
    const dash = await reqJson<{
      stats: { completedActivities: number; approvedHours: number };
      history: unknown[];
    }>(baseUrl, '/api/v1/volunteers/dashboard', { token: userToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.stats.completedActivities, 1);
    assert.equal(dash.data.stats.approvedHours, 5);
    assert.equal(dash.data.history.length, 1);

    // Confirm notifications were delivered & audit logs were written
    const notifs = await reqJson<{ notifications: unknown[]; unreadCount: number }>(
      baseUrl,
      '/api/v1/notifications',
      { token: userToken },
    );
    assert.ok(notifs.data.notifications.length >= 3);
    const auditRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM audit_logs WHERE action = 'VOLUNTEER_ATTENDANCE_REVIEWED'`)
      .get() as { cnt: number };
    assert.ok(auditRow.cnt >= 1);
  } finally {
    server.close();
  }
});

test('Part I: Complete Blood Donation Lifecycle (13 steps) + Privacy & Security Checks', async () => {
  const { server, baseUrl, db } = await startTestServer();
  try {
    // Register Donor User & Requester User
    const donorReg = await reqJson(baseUrl, '/api/v1/auth/register', {
      method: 'POST',
      body: {
        name: 'Faisal Karim',
        email: 'faisal.donor@example.com',
        phone: '+8801799000111',
        password: 'DonorPass123!',
      },
    });
    const donorToken = donorReg.cookie;

    const reqUserReg = await reqJson(baseUrl, '/api/v1/auth/register', {
      method: 'POST',
      body: {
        name: 'Nusrat Jahan',
        email: 'nusrat.req@example.com',
        phone: '+8801799000222',
        password: 'DonorPass123!',
      },
    });
    const reqUserToken = reqUserReg.cookie;

    const bCoordLogin = await reqJson(baseUrl, '/api/v1/auth/login', {
      method: 'POST',
      body: { identifier: 'manobshetuadmin@gmail.com', password: ADMIN_PASSWORD },
    });
    assert.equal(bCoordLogin.status, 200);
    const bCoordToken = bCoordLogin.cookie;

    // 1. Register blood donor (independent of volunteer registration)
    const regBlood = await reqJson<{ profile: { id: number; donorCode: string } }>(
      baseUrl,
      '/api/v1/blood/donor/register',
      {
        method: 'POST',
        token: donorToken,
        body: {
          fullName: 'Faisal Karim',
          phone: '+8801799000111',
          email: 'faisal.donor@example.com',
          bloodGroup: 'A+',
          division: 'Dhaka',
          district: 'Dhaka',
          upazila: 'Mirpur',
          area: 'Mirpur 2',
          lastDonationDate: '2026-05-01',
          availabilityStatus: 'available',
        },
      },
    );
    assert.equal(regBlood.status, 201);
    const donorId = regBlood.data.profile.id;
    assert.ok(regBlood.data.profile.donorCode.startsWith('BDN-'));

    // 2. Verify donor as Blood Coordinator
    const verifyRes = await reqJson<{ profile: { verificationStatus: string } }>(
      baseUrl,
      `/api/v1/blood/admin/donors/${donorId}/verification`,
      { method: 'PATCH', token: bCoordToken, body: { verificationStatus: 'verified' } },
    );
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.data.profile.verificationStatus, 'verified');

    // 3. Ensure donor is available
    const setAvail = await reqJson<{ profile: { availabilityStatus: string } }>(
      baseUrl,
      '/api/v1/blood/donor/profile',
      { method: 'PATCH', token: donorToken, body: { availabilityStatus: 'available' } },
    );
    assert.equal(setAvail.status, 200);

    // 4. Search donor publicly & SECURITY CHECK: private phone/email MUST NOT be exposed!
    const searchRes = await reqJson<{
      donors: Array<Record<string, unknown>>;
    }>(baseUrl, '/api/v1/blood/donors/search?bloodGroup=A%2B&district=Dhaka&area=Mirpur');
    assert.equal(searchRes.status, 200);
    const found = searchRes.data.donors.find((d) => d.id === donorId);
    assert.ok(found, 'Verified available donor should appear in search');
    assert.equal('phone' in found, false, 'Private donor phone must NEVER appear in public search');
    assert.equal('email' in found, false, 'Private donor email must NEVER appear in public search');

    // 5. Submit blood request
    const createReq = await reqJson<{ request: { id: number; requestCode: string; status: string } }>(
      baseUrl,
      '/api/v1/blood/requests',
      {
        method: 'POST',
        token: reqUserToken,
        body: {
          bloodGroup: 'A+',
          unitsNeeded: 1,
          patientName: 'Patient X',
          hospitalName: 'National Heart Foundation',
          hospitalAddress: 'Mirpur 2, Dhaka',
          district: 'Dhaka',
          requiredDate: '2026-11-26',
          requiredTime: '10:00',
          contactName: 'Nusrat Jahan',
          contactPhone: '+8801799000222',
          urgency: 'emergency',
        },
      },
    );
    assert.equal(createReq.status, 201);
    const bloodRequestId = createReq.data.request.id;
    assert.equal(createReq.data.request.status, 'pending_review');

    // Security check: unauthorized user cannot approve request
    const unauthReview = await reqJson(baseUrl, `/api/v1/blood/admin/requests/${bloodRequestId}/review`, {
      method: 'PATCH',
      token: reqUserToken,
      body: { status: 'approved' },
    });
    assert.equal(unauthReview.status, 403);

    // 6. Review & approve blood request as coordinator
    const approveReq = await reqJson<{ request: { status: string } }>(
      baseUrl,
      `/api/v1/blood/admin/requests/${bloodRequestId}/review`,
      { method: 'PATCH', token: bCoordToken, body: { status: 'approved' } },
    );
    assert.equal(approveReq.status, 200);
    assert.equal(approveReq.data.request.status, 'approved');

    // 7. Identify matching donors
    const matchRes = await reqJson<{ matches: Array<{ donor: { id: number } }> }>(
      baseUrl,
      `/api/v1/blood/admin/requests/${bloodRequestId}/matches`,
      { token: bCoordToken },
    );
    assert.equal(matchRes.status, 200);
    assert.ok(matchRes.data.matches.some((m) => m.donor.id === donorId));

    // 8. Send donor contact request
    const contactRes = await reqJson<{ contactRequest: { id: number; authorizedDonorPhone: string | null } }>(
      baseUrl,
      '/api/v1/blood/contact-requests',
      {
        method: 'POST',
        token: bCoordToken,
        body: { bloodRequestId, donorId, note: 'Needed at National Heart Foundation Mirpur 2.' },
      },
    );
    assert.equal(contactRes.status, 201);
    assert.equal(contactRes.data.contactRequest.authorizedDonorPhone, null);
    const contactReqId = contactRes.data.contactRequest.id;

    // 9. Donor accepts request (consent granted -> authorized contact shared, NOT auto-donated)
    const acceptRes = await reqJson<{ contactRequest: { status: string; consentGranted: boolean } }>(
      baseUrl,
      `/api/v1/blood/contact-requests/${contactReqId}/respond`,
      { method: 'POST', token: donorToken, body: { response: 'accepted', note: 'On my way.' } },
    );
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.contactRequest.status, 'accepted');
    assert.equal(acceptRes.data.contactRequest.consentGranted, true);

    // Requester can now view authorized donor contact ONLY after donor consent
    const myReqs = await reqJson<{
      contactsByRequestId: Record<number, Array<{ authorizedDonorPhone: string | null }>>;
    }>(baseUrl, '/api/v1/blood/requests/mine', { token: reqUserToken });
    assert.equal(
      myReqs.data.contactsByRequestId[bloodRequestId][0].authorizedDonorPhone,
      '+8801799000111',
    );

    // Security check: donor CANNOT falsely mark own unverified donation as completed
    const selfConfirm = await reqJson(baseUrl, '/api/v1/blood/admin/donations/confirm', {
      method: 'POST',
      token: donorToken,
      body: {
        donorId,
        bloodRequestId,
        donationDate: '2026-11-26',
        hospitalLocation: 'National Heart Foundation',
      },
    });
    assert.equal(selfConfirm.status, 403);

    // 10, 11, 12. Coordinator confirms completed donation -> updates progress & fulfills request
    const confirmDonation = await reqJson<{ record: { id: number; verifiedStatus: string } }>(
      baseUrl,
      '/api/v1/blood/admin/donations/confirm',
      {
        method: 'POST',
        token: bCoordToken,
        body: {
          donorId,
          bloodRequestId,
          donationDate: '2026-11-26',
          hospitalLocation: 'National Heart Foundation',
          units: 1,
          notes: 'Blood bank slip #NHF-884',
        },
      },
    );
    assert.equal(confirmDonation.status, 201);
    assert.equal(confirmDonation.data.record.verifiedStatus, 'verified');

    // 13. Verify donation history & dashboards updated + audit trail logged
    const donorDash = await reqJson<{
      stats: { totalVerifiedDonations: number };
      donationHistory: unknown[];
    }>(baseUrl, '/api/v1/blood/donor/dashboard', { token: donorToken });
    assert.equal(donorDash.data.stats.totalVerifiedDonations, 1);
    assert.equal(donorDash.data.donationHistory.length, 1);

    const adminBlood = await reqJson<{
      stats: { fulfilledRequests: number; totalVerifiedDonations: number };
    }>(baseUrl, '/api/v1/blood/admin/overview', { token: bCoordToken });
    assert.ok(adminBlood.data.stats.fulfilledRequests >= 1);
    assert.ok(adminBlood.data.stats.totalVerifiedDonations >= 1);

    const auditCnt = db
      .prepare(`SELECT COUNT(*) as cnt FROM audit_logs WHERE action = 'BLOOD_DONATION_CONFIRMED'`)
      .get() as { cnt: number };
    assert.ok(auditCnt.cnt >= 1);
  } finally {
    server.close();
  }
});
