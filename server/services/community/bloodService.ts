import { getDb } from '../../db/sqlite/client';
import {
  BLOOD_GROUPS,
  BloodDonationRecord,
  BloodDonorProfile,
  BloodGroup,
  BloodRequest,
  BloodRequestStatus,
  DonorAvailabilityStatus,
  DonorContactRequest,
  DonorContactRequestStatus,
  DonorVerificationStatus,
  evaluateDonationIntervalGuidance,
  getCompatibleDonorGroups,
  matchDonorsForRequest,
} from '../../../src/domain/blood';
import { createNotification, recordAuditLog } from '../operations/notificationService';
import { sanitizeCsvCell } from '../../lib/validation';

export class BloodServiceError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number = 400,
  ) {
    super(message);
  }
}

function generateDonorCode(): string {
  const db = getDb();
  const row = db.prepare(`SELECT MAX(id) as maxId FROM donor_profiles`).get() as {
    maxId: number | null;
  };
  const next = 1001 + Number(row?.maxId ?? 0) + Math.floor(Math.random() * 5);
  const exists = db.prepare(`SELECT id FROM donor_profiles WHERE donor_code = ?`).get(`BDN-${next}`);
  return exists ? `BDN-${Date.now().toString().slice(-5)}` : `BDN-${next}`;
}

function generateRequestCode(): string {
  const db = getDb();
  const row = db.prepare(`SELECT MAX(id) as maxId FROM blood_requests`).get() as {
    maxId: number | null;
  };
  const next = 1001 + Number(row?.maxId ?? 0) + Math.floor(Math.random() * 5);
  const exists = db.prepare(`SELECT id FROM blood_requests WHERE request_code = ?`).get(`BR-${next}`);
  return exists ? `BR-${Date.now().toString().slice(-5)}` : `BR-${next}`;
}

function mapDonorProfile(
  r: Record<string, unknown>,
  includePrivateContact: boolean,
): BloodDonorProfile {
  const lastDonationDate = r.last_donation_date ? String(r.last_donation_date) : null;
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    donorCode: String(r.donor_code),
    fullName: String(r.full_name),
    // STRICT PRIVACY: never include phone, email, or emergencyContact in public listings
    ...(includePrivateContact
      ? {
          phone: String(r.phone),
          email: r.email ? String(r.email) : null,
          emergencyContact: r.emergency_contact ? String(r.emergency_contact) : null,
        }
      : {}),
    bloodGroup: String(r.blood_group) as BloodGroup,
    division: String(r.division),
    district: String(r.district),
    upazila: String(r.upazila ?? ''),
    area: String(r.area ?? ''),
    lastDonationDate,
    availabilityStatus: String(r.availability_status) as DonorAvailabilityStatus,
    verificationStatus: String(r.verification_status) as DonorVerificationStatus,
    allowRequests: Boolean(r.allow_requests),
    notifyInApp: Boolean(r.notify_in_app),
    verifiedBy: r.verified_by ? Number(r.verified_by) : null,
    verifiedAt: r.verified_at ? String(r.verified_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    intervalGuidance: evaluateDonationIntervalGuidance(lastDonationDate),
  };
}

function mapBloodRequest(r: Record<string, unknown>): BloodRequest {
  return {
    id: Number(r.id),
    requestCode: String(r.request_code),
    requesterUserId: Number(r.requester_user_id),
    bloodGroup: String(r.blood_group) as BloodGroup,
    unitsNeeded: Number(r.units_needed),
    unitsConfirmed: Number(r.units_confirmed ?? 0),
    patientName: r.patient_name ? String(r.patient_name) : null,
    hospitalName: String(r.hospital_name),
    hospitalAddress: String(r.hospital_address),
    district: String(r.district),
    requiredDate: String(r.required_date),
    requiredTime: String(r.required_time),
    contactName: String(r.contact_name),
    contactPhone: String(r.contact_phone),
    urgency: String(r.urgency) as 'emergency' | 'normal',
    notes: String(r.notes ?? ''),
    status: String(r.status) as BloodRequestStatus,
    isFlagged: Boolean(r.is_flagged),
    flagReason: r.flag_reason ? String(r.flag_reason) : null,
    reviewedBy: r.reviewed_by ? Number(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    donorsContactedCount: Number(r.donors_contacted_count ?? 0),
    donorsAcceptedCount: Number(r.donors_accepted_count ?? 0),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapDonationRecord(r: Record<string, unknown>): BloodDonationRecord {
  return {
    id: Number(r.id),
    donorId: Number(r.donor_id),
    donorCode: r.donor_code ? String(r.donor_code) : undefined,
    donorName: r.donor_name ? String(r.donor_name) : undefined,
    bloodRequestId: r.blood_request_id ? Number(r.blood_request_id) : null,
    requestCode: r.request_code ? String(r.request_code) : null,
    donationDate: String(r.donation_date),
    bloodGroup: String(r.blood_group) as BloodGroup,
    hospitalLocation: String(r.hospital_location),
    units: Number(r.units ?? 1),
    verifiedStatus: String(r.verified_status) as 'verified' | 'corrected',
    verifiedBy: Number(r.verified_by),
    notes: String(r.notes ?? ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function getDonorProfileByUserId(userId: number): BloodDonorProfile | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM donor_profiles WHERE user_id = ? LIMIT 1`)
    .get(userId) as Record<string, unknown> | undefined;
  return row ? mapDonorProfile(row, true) : null;
}

export function registerBloodDonor(
  userId: number,
  input: {
    fullName: string;
    phone: string;
    email?: string | null;
    bloodGroup: string;
    division: string;
    district: string;
    upazila?: string;
    area?: string;
    lastDonationDate?: string | null;
    availabilityStatus?: DonorAvailabilityStatus;
    allowRequests?: boolean;
    emergencyContact?: string | null;
  },
): BloodDonorProfile {
  const db = getDb();
  const existing = getDonorProfileByUserId(userId);
  if (existing) {
    throw new BloodServiceError(
      'ALREADY_REGISTERED',
      'You already have a blood donor profile. Update your donor profile instead.',
      409,
    );
  }

  const fullName = input.fullName?.trim();
  const phone = input.phone?.trim();
  const bloodGroup = input.bloodGroup?.trim().toUpperCase() as BloodGroup;
  const division = input.division?.trim();
  const district = input.district?.trim();

  if (!fullName || !phone || !division || !district || !BLOOD_GROUPS.includes(bloodGroup)) {
    throw new BloodServiceError(
      'VALIDATION_ERROR',
      'Full name, phone number, valid blood group, division, and district are required.',
      400,
    );
  }

  const now = new Date().toISOString();
  const code = generateDonorCode();
  const avail: DonorAvailabilityStatus =
    input.availabilityStatus &&
    ['available', 'temporarily_unavailable', 'inactive'].includes(input.availabilityStatus)
      ? input.availabilityStatus
      : 'available';

  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db
      .prepare(
        `INSERT INTO donor_profiles (
          user_id, donor_code, full_name, phone, email, blood_group, division, district, upazila, area,
          last_donation_date, availability_status, verification_status, allow_requests, notify_in_app,
          emergency_contact, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_verification', ?, 1, ?, ?, ?)`,
      )
      .run(
        userId,
        code,
        fullName,
        phone,
        input.email?.trim().toLowerCase() || null,
        bloodGroup,
        division,
        district,
        (input.upazila ?? '').trim(),
        (input.area ?? '').trim(),
        input.lastDonationDate?.trim() || null,
        avail,
        input.allowRequests === false ? 0 : 1,
        input.emergencyContact?.trim() || null,
        now,
        now,
      );

    db.prepare(
      `INSERT OR IGNORE INTO user_roles (user_id, role_name, granted_by, created_at) VALUES (?, 'blood_donor', ?, ?)`,
    ).run(userId, userId, now);

    recordAuditLog(userId, 'BLOOD_DONOR_REGISTERED', 'donor_profile', Number(res.lastInsertRowid), {
      donorCode: code,
      bloodGroup,
      district,
    });
    db.exec('COMMIT');

    return getDonorProfileByUserId(userId)!;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateBloodDonorProfile(
  userId: number,
  donorProfileId: number | null,
  input: Partial<{
    fullName: string;
    phone: string;
    email: string | null;
    bloodGroup: BloodGroup;
    division: string;
    district: string;
    upazila: string;
    area: string;
    lastDonationDate: string | null;
    availabilityStatus: DonorAvailabilityStatus;
    allowRequests: boolean;
    notifyInApp: boolean;
    emergencyContact: string | null;
  }>,
): BloodDonorProfile {
  const db = getDb();
  const existing = getDonorProfileByUserId(userId);
  if (!existing) {
    throw new BloodServiceError('NOT_FOUND', 'Blood donor profile not found.', 404);
  }
  if (donorProfileId !== null && existing.id !== donorProfileId) {
    throw new BloodServiceError(
      'FORBIDDEN',
      'You are not authorized to edit another donor’s profile.',
      403,
    );
  }

  const nextGroup =
    input.bloodGroup && BLOOD_GROUPS.includes(input.bloodGroup)
      ? input.bloodGroup
      : existing.bloodGroup;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE donor_profiles SET
      full_name = ?, phone = ?, email = ?, blood_group = ?, division = ?, district = ?,
      upazila = ?, area = ?, last_donation_date = ?, availability_status = ?,
      allow_requests = ?, notify_in_app = ?, emergency_contact = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(
    input.fullName?.trim() || existing.fullName,
    input.phone?.trim() || existing.phone || '',
    input.email !== undefined ? input.email?.trim().toLowerCase() || null : existing.email ?? null,
    nextGroup,
    input.division?.trim() || existing.division,
    input.district?.trim() || existing.district,
    input.upazila !== undefined ? input.upazila.trim() : existing.upazila,
    input.area !== undefined ? input.area.trim() : existing.area,
    input.lastDonationDate !== undefined
      ? input.lastDonationDate?.trim() || null
      : existing.lastDonationDate,
    input.availabilityStatus || existing.availabilityStatus,
    input.allowRequests !== undefined ? (input.allowRequests ? 1 : 0) : existing.allowRequests ? 1 : 0,
    input.notifyInApp !== undefined ? (input.notifyInApp ? 1 : 0) : existing.notifyInApp ? 1 : 0,
    input.emergencyContact !== undefined
      ? input.emergencyContact?.trim() || null
      : existing.emergencyContact ?? null,
    now,
    existing.id,
    userId,
  );

  return getDonorProfileByUserId(userId)!;
}

/**
 * Privacy-safe public donor search: NEVER returns phone, email, or emergency contact.
 */
export function searchPublicBloodDonors(filters: {
  bloodGroup?: string;
  includeCompatible?: boolean;
  division?: string;
  district?: string;
  upazila?: string;
  area?: string;
  availability?: string;
  page?: number;
  limit?: number;
}) {
  const db = getDb();
  const where: string[] = [`verification_status = 'verified'`, `allow_requests = 1`];
  const args: (string | number)[] = [];

  if (filters.bloodGroup && BLOOD_GROUPS.includes(filters.bloodGroup as BloodGroup)) {
    const groups = filters.includeCompatible
      ? getCompatibleDonorGroups(filters.bloodGroup as BloodGroup)
      : [filters.bloodGroup as BloodGroup];
    where.push(`blood_group IN (${groups.map(() => '?').join(', ')})`);
    args.push(...groups);
  }
  if (filters.division?.trim() && filters.division !== 'all') {
    where.push(`LOWER(division) = ?`);
    args.push(filters.division.trim().toLowerCase());
  }
  if (filters.district?.trim()) {
    where.push(`LOWER(district) LIKE ?`);
    args.push(`%${filters.district.trim().toLowerCase()}%`);
  }
  if (filters.upazila?.trim()) {
    where.push(`LOWER(upazila) LIKE ?`);
    args.push(`%${filters.upazila.trim().toLowerCase()}%`);
  }
  if (filters.area?.trim()) {
    const q = `%${filters.area.trim().toLowerCase()}%`;
    where.push(`(LOWER(area) LIKE ? OR LOWER(upazila) LIKE ? OR LOWER(district) LIKE ?)`);
    args.push(q, q, q);
  }
  if (filters.availability && filters.availability !== 'all') {
    where.push(`availability_status = ?`);
    args.push(filters.availability);
  } else {
    where.push(`availability_status != 'inactive'`);
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;
  const safeLimit = Math.min(50, Math.max(1, filters.limit ?? 12));
  const safePage = Math.max(1, filters.page ?? 1);
  const offset = (safePage - 1) * safeLimit;

  const countRow = db
    .prepare(`SELECT COUNT(*) as total FROM donor_profiles ${whereSql}`)
    .get(...args) as { total: number };
  const total = Number(countRow?.total ?? 0);

  const rows = db
    .prepare(
      `SELECT id, user_id, donor_code, full_name, blood_group, division, district, upazila, area,
              last_donation_date, availability_status, verification_status, allow_requests, notify_in_app,
              created_at, updated_at
       FROM donor_profiles
       ${whereSql}
       ORDER BY
         CASE WHEN availability_status = 'available' THEN 0 ELSE 1 END,
         id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...args, safeLimit, offset) as Record<string, unknown>[];

  return {
    donors: rows.map((r) => mapDonorProfile(r, false)),
    total,
    page: safePage,
    totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    medicalDisclaimer:
      'Software blood group compatibility is provided for coordination guidance only. Final crossmatch and donor eligibility must always be confirmed by the hospital or blood bank.',
  };
}

export function createBloodRequest(
  requesterUserId: number,
  input: {
    bloodGroup: string;
    unitsNeeded: number;
    patientName?: string | null;
    hospitalName: string;
    hospitalAddress: string;
    district: string;
    requiredDate: string;
    requiredTime: string;
    contactName: string;
    contactPhone: string;
    urgency?: 'emergency' | 'normal';
    notes?: string;
  },
): BloodRequest {
  const db = getDb();
  const bloodGroup = input.bloodGroup?.trim().toUpperCase() as BloodGroup;
  const unitsNeeded = Math.round(Number(input.unitsNeeded) || 0);
  if (
    !BLOOD_GROUPS.includes(bloodGroup) ||
    unitsNeeded < 1 ||
    unitsNeeded > 20 ||
    !input.hospitalName?.trim() ||
    !input.hospitalAddress?.trim() ||
    !input.district?.trim() ||
    !input.requiredDate?.trim() ||
    !input.requiredTime?.trim() ||
    !input.contactName?.trim() ||
    !input.contactPhone?.trim()
  ) {
    throw new BloodServiceError(
      'VALIDATION_ERROR',
      'Blood group, valid units (1-20), hospital details, district, date/time, and contact details are required.',
      400,
    );
  }

  // Prevent obvious duplicate active request from same user for same hospital/date/group
  const duplicate = db
    .prepare(
      `SELECT id, request_code FROM blood_requests
       WHERE requester_user_id = ? AND blood_group = ? AND LOWER(hospital_name) = ? AND required_date = ?
         AND status NOT IN ('fulfilled', 'cancelled', 'rejected')
       LIMIT 1`,
    )
    .get(
      requesterUserId,
      bloodGroup,
      input.hospitalName.trim().toLowerCase(),
      input.requiredDate.trim(),
    ) as { id: number; request_code: string } | undefined;

  if (duplicate) {
    throw new BloodServiceError(
      'DUPLICATE_REQUEST',
      `An active blood request (${duplicate.request_code}) already exists for this hospital, date, and blood group.`,
      409,
    );
  }

  const now = new Date().toISOString();
  const code = generateRequestCode();
  const urgency = input.urgency === 'emergency' ? 'emergency' : 'normal';

  const res = db
    .prepare(
      `INSERT INTO blood_requests (
        request_code, requester_user_id, blood_group, units_needed, units_confirmed,
        patient_name, hospital_name, hospital_address, district, required_date, required_time,
        contact_name, contact_phone, urgency, notes, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?, ?)`,
    )
    .run(
      code,
      requesterUserId,
      bloodGroup,
      unitsNeeded,
      input.patientName?.trim() || null,
      input.hospitalName.trim(),
      input.hospitalAddress.trim(),
      input.district.trim(),
      input.requiredDate.trim(),
      input.requiredTime.trim(),
      input.contactName.trim(),
      input.contactPhone.trim(),
      urgency,
      (input.notes ?? '').trim(),
      now,
      now,
    );

  const reqId = Number(res.lastInsertRowid);
  recordAuditLog(requesterUserId, 'BLOOD_REQUEST_CREATED', 'blood_request', reqId, {
    requestCode: code,
    bloodGroup,
    unitsNeeded,
    urgency,
  });

  return getBloodRequestById(reqId)!;
}

export function getBloodRequestById(requestId: number): BloodRequest | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT br.*,
        (SELECT COUNT(*) FROM donor_contact_requests dcr WHERE dcr.blood_request_id = br.id) as donors_contacted_count,
        (SELECT COUNT(*) FROM donor_contact_requests dcr WHERE dcr.blood_request_id = br.id AND dcr.status IN ('accepted', 'completed')) as donors_accepted_count
       FROM blood_requests br WHERE br.id = ?`,
    )
    .get(requestId) as Record<string, unknown> | undefined;
  return row ? mapBloodRequest(row) : null;
}

export function listMyBloodRequests(requesterUserId: number) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT br.*,
        (SELECT COUNT(*) FROM donor_contact_requests dcr WHERE dcr.blood_request_id = br.id) as donors_contacted_count,
        (SELECT COUNT(*) FROM donor_contact_requests dcr WHERE dcr.blood_request_id = br.id AND dcr.status IN ('accepted', 'completed')) as donors_accepted_count
       FROM blood_requests br
       WHERE br.requester_user_id = ?
       ORDER BY br.id DESC`,
    )
    .all(requesterUserId) as Record<string, unknown>[];

  const requests = rows.map(mapBloodRequest);

  // Include consented donor contact details ONLY for donors who explicitly accepted & granted consent
  const contactsByReq: Record<number, DonorContactRequest[]> = {};
  for (const r of requests) {
    const cRows = db
      .prepare(
        `SELECT dcr.*, dp.donor_code, dp.full_name as donor_name, dp.blood_group as donor_blood_group,
                dp.district as donor_district, dp.area as donor_area, dp.phone as donor_phone, dp.email as donor_email
         FROM donor_contact_requests dcr
         JOIN donor_profiles dp ON dp.id = dcr.donor_id
         WHERE dcr.blood_request_id = ?
         ORDER BY dcr.id DESC`,
      )
      .all(r.id) as Record<string, unknown>[];

    contactsByReq[r.id] = cRows.map((c) => {
      const consented = Boolean(c.consent_granted) && (c.status === 'accepted' || c.status === 'completed');
      return {
        id: Number(c.id),
        bloodRequestId: Number(c.blood_request_id),
        requestCode: r.requestCode,
        donorId: Number(c.donor_id),
        donorCode: String(c.donor_code),
        donorName: String(c.donor_name),
        donorBloodGroup: String(c.donor_blood_group) as BloodGroup,
        donorLocation: [c.donor_area, c.donor_district].filter(Boolean).join(', '),
        authorizedDonorPhone: consented ? String(c.donor_phone) : null,
        authorizedDonorEmail: consented && c.donor_email ? String(c.donor_email) : null,
        requestedByUserId: Number(c.requested_by_user_id),
        requesterNote: String(c.requester_note ?? ''),
        status: String(c.status) as DonorContactRequestStatus,
        consentGranted: consented,
        consentAt: c.consent_at ? String(c.consent_at) : null,
        donorResponseNote: c.donor_response_note ? String(c.donor_response_note) : null,
        respondedAt: c.responded_at ? String(c.responded_at) : null,
        createdAt: String(c.created_at),
      };
    });
  }

  return { requests, contactsByRequestId: contactsByReq };
}

export function updateBloodRequestByRequester(
  userId: number,
  requestId: number,
  input: { action: 'cancel' | 'close' | 'update_received'; unitsConfirmed?: number },
): BloodRequest {
  const db = getDb();
  const req = getBloodRequestById(requestId);
  if (!req) throw new BloodServiceError('NOT_FOUND', 'Blood request not found.', 404);
  if (req.requesterUserId !== userId) {
    throw new BloodServiceError(
      'FORBIDDEN',
      'Only the requester or an authorized coordinator can update this blood request.',
      403,
    );
  }

  const now = new Date().toISOString();
  if (input.action === 'cancel') {
    if (req.status === 'fulfilled') {
      throw new BloodServiceError('INVALID_TRANSITION', 'Fulfilled requests cannot be cancelled.', 400);
    }
    db.prepare(`UPDATE blood_requests SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(
      now,
      requestId,
    );
    createNotification({
      userId,
      category: 'blood',
      title: `Blood request ${req.requestCode} cancelled`,
      message: `Your blood request for ${req.hospitalName} has been cancelled.`,
      linkPath: '/blood?tab=requests',
    });
  } else if (input.action === 'close') {
    if (req.unitsConfirmed < req.unitsNeeded) {
      throw new BloodServiceError(
        'NOT_FULFILLED',
        'A request can only be closed as fulfilled once required units are confirmed, or cancel it if no longer needed.',
        400,
      );
    }
    db.prepare(`UPDATE blood_requests SET status = 'fulfilled', updated_at = ? WHERE id = ?`).run(
      now,
      requestId,
    );
  } else if (input.action === 'update_received') {
    if (['pending_review', 'rejected', 'cancelled'].includes(req.status)) {
      throw new BloodServiceError(
        'INVALID_STATUS',
        'Cannot update units on an unapproved or cancelled request.',
        400,
      );
    }
    const units = Math.max(0, Math.min(req.unitsNeeded, Math.round(Number(input.unitsConfirmed ?? 0))));
    const nextStatus: BloodRequestStatus =
      units >= req.unitsNeeded ? 'fulfilled' : units > 0 ? 'partially_fulfilled' : req.status;
    db.prepare(
      `UPDATE blood_requests SET units_confirmed = ?, status = ?, updated_at = ? WHERE id = ?`,
    ).run(units, nextStatus, now, requestId);
  }

  return getBloodRequestById(requestId)!;
}

/**
 * Allows an authenticated requester (who has an approved blood request) OR a coordinator
 * to send a consent-based contact request to a verified donor without exposing the donor's phone.
 */
export function sendDonorContactRequest(
  actorUserId: number,
  isCoordinator: boolean,
  input: {
    bloodRequestId: number;
    donorId: number;
    note?: string;
  },
): DonorContactRequest {
  const db = getDb();
  const req = getBloodRequestById(input.bloodRequestId);
  if (!req) throw new BloodServiceError('NOT_FOUND', 'Blood request not found.', 404);
  if (!isCoordinator && req.requesterUserId !== actorUserId) {
    throw new BloodServiceError(
      'FORBIDDEN',
      'Only the blood request owner or a Blood Donation Coordinator can contact donors for this request.',
      403,
    );
  }
  if (['pending_review', 'rejected', 'cancelled', 'fulfilled'].includes(req.status)) {
    throw new BloodServiceError(
      'REQUEST_NOT_ACTIVE',
      'Blood request must be approved and active before contacting donors.',
      400,
    );
  }

  const donorRow = db.prepare(`SELECT * FROM donor_profiles WHERE id = ?`).get(input.donorId) as
    | Record<string, unknown>
    | undefined;
  if (!donorRow) throw new BloodServiceError('NOT_FOUND', 'Blood donor not found.', 404);
  const donor = mapDonorProfile(donorRow, false);
  if (donor.verificationStatus !== 'verified' || donor.availabilityStatus !== 'available' || !donor.allowRequests) {
    throw new BloodServiceError(
      'DONOR_UNAVAILABLE',
      'This donor is not currently verified, available, or accepting blood requests.',
      400,
    );
  }

  const existing = db
    .prepare(
      `SELECT id FROM donor_contact_requests WHERE blood_request_id = ? AND donor_id = ? LIMIT 1`,
    )
    .get(req.id, donor.id) as { id: number } | undefined;
  if (existing) {
    throw new BloodServiceError(
      'ALREADY_CONTACTED',
      'A contact request has already been sent to this donor for this blood request.',
      409,
    );
  }

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db
      .prepare(
        `INSERT INTO donor_contact_requests (
          blood_request_id, donor_id, requested_by_user_id, requester_note, status, consent_granted, created_at
        ) VALUES (?, ?, ?, ?, 'pending', 0, ?)`,
      )
      .run(req.id, donor.id, actorUserId, (input.note ?? '').trim(), now);

    if (req.status === 'approved' || req.status === 'searching') {
      db.prepare(`UPDATE blood_requests SET status = 'donor_contacted', updated_at = ? WHERE id = ?`).run(
        now,
        req.id,
      );
    }

    if (donor.notifyInApp) {
      createNotification({
        userId: donor.userId,
        category: 'blood',
        title: `Blood donation request (${req.requestCode})`,
        message: `${req.bloodGroup} blood (${req.unitsNeeded} unit${req.unitsNeeded > 1 ? 's' : ''}) needed at ${req.hospitalName} on ${req.requiredDate} at ${req.requiredTime}. Accept or decline in your Donor Dashboard.`,
        linkPath: '/blood?tab=donor',
      });
    }

    if (isCoordinator) {
      recordAuditLog(actorUserId, 'BLOOD_DONOR_CONTACTED', 'donor_contact_request', Number(res.lastInsertRowid), {
        requestCode: req.requestCode,
        donorCode: donor.donorCode,
      });
    }
    db.exec('COMMIT');

    return {
      id: Number(res.lastInsertRowid),
      bloodRequestId: req.id,
      requestCode: req.requestCode,
      bloodGroup: req.bloodGroup,
      hospitalName: req.hospitalName,
      hospitalAddress: req.hospitalAddress,
      district: req.district,
      requiredDate: req.requiredDate,
      requiredTime: req.requiredTime,
      unitsNeeded: req.unitsNeeded,
      urgency: req.urgency,
      donorId: donor.id,
      donorCode: donor.donorCode,
      donorName: donor.fullName,
      donorBloodGroup: donor.bloodGroup,
      donorLocation: [donor.area, donor.district].filter(Boolean).join(', '),
      authorizedDonorPhone: null,
      authorizedDonorEmail: null,
      requestedByUserId: actorUserId,
      requesterNote: (input.note ?? '').trim(),
      status: 'pending',
      consentGranted: false,
      consentAt: null,
      donorResponseNote: null,
      respondedAt: null,
      createdAt: now,
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function respondToContactRequestByDonor(
  userId: number,
  contactRequestId: number,
  input: { response: 'accepted' | 'declined'; note?: string },
): DonorContactRequest {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT dcr.*, dp.user_id as donor_user_id, dp.donor_code, dp.full_name as donor_name,
              dp.phone as donor_phone, dp.email as donor_email, dp.blood_group as donor_blood_group,
              br.request_code, br.requester_user_id, br.hospital_name, br.hospital_address, br.district,
              br.required_date, br.required_time, br.units_needed, br.urgency, br.contact_name, br.contact_phone, br.status as req_status
       FROM donor_contact_requests dcr
       JOIN donor_profiles dp ON dp.id = dcr.donor_id
       JOIN blood_requests br ON br.id = dcr.blood_request_id
       WHERE dcr.id = ?`,
    )
    .get(contactRequestId) as Record<string, unknown> | undefined;

  if (!row) throw new BloodServiceError('NOT_FOUND', 'Donation contact request not found.', 404);
  if (Number(row.donor_user_id) !== userId) {
    throw new BloodServiceError(
      'FORBIDDEN',
      'Only the invited blood donor can accept or decline this request.',
      403,
    );
  }
  if (String(row.status) !== 'pending') {
    throw new BloodServiceError('ALREADY_RESPONDED', 'You have already responded to this request.', 400);
  }

  const now = new Date().toISOString();
  const accepted = input.response === 'accepted';
  const note = (input.note ?? '').trim();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE donor_contact_requests
       SET status = ?, consent_granted = ?, consent_at = ?, donor_response_note = ?, responded_at = ?
       WHERE id = ?`,
    ).run(input.response, accepted ? 1 : 0, accepted ? now : null, note, now, contactRequestId);

    db.prepare(
      `INSERT INTO donor_responses (contact_request_id, donor_id, response, note, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(contactRequestId, Number(row.donor_id), input.response, note, now);

    if (accepted) {
      db.prepare(
        `INSERT INTO donor_consents (donor_id, blood_request_id, contact_request_id, consent_given, granted_at)
         VALUES (?, ?, ?, 1, ?)`,
      ).run(Number(row.donor_id), Number(row.blood_request_id), contactRequestId, now);

      const reqStatus = String(row.req_status);
      if (['approved', 'searching', 'donor_contacted'].includes(reqStatus)) {
        db.prepare(`UPDATE blood_requests SET status = 'donor_confirmed', updated_at = ? WHERE id = ?`).run(
          now,
          Number(row.blood_request_id),
        );
      }
    }

    // Notify requester and coordinator who sent the request
    const targets = new Set<number>([
      Number(row.requester_user_id),
      Number(row.requested_by_user_id),
    ]);
    for (const targetUid of targets) {
      createNotification({
        userId: targetUid,
        category: 'blood',
        title: accepted
          ? `Donor accepted (${String(row.request_code)})`
          : `Donor declined (${String(row.request_code)})`,
        message: accepted
          ? `Donor ${String(row.donor_code)} accepted your request for ${String(row.hospital_name)} and consented to share contact info. Note: donation must still be confirmed at the hospital.`
          : `Donor ${String(row.donor_code)} declined request ${String(row.request_code)}.`,
        linkPath: '/blood?tab=requests',
      });
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    id: contactRequestId,
    bloodRequestId: Number(row.blood_request_id),
    requestCode: String(row.request_code),
    bloodGroup: String(row.donor_blood_group) as BloodGroup,
    hospitalName: String(row.hospital_name),
    hospitalAddress: String(row.hospital_address),
    district: String(row.district),
    requiredDate: String(row.required_date),
    requiredTime: String(row.required_time),
    unitsNeeded: Number(row.units_needed),
    urgency: String(row.urgency) as 'emergency' | 'normal',
    donorId: Number(row.donor_id),
    donorCode: String(row.donor_code),
    donorName: String(row.donor_name),
    donorBloodGroup: String(row.donor_blood_group) as BloodGroup,
    authorizedDonorPhone: accepted ? String(row.donor_phone) : null,
    authorizedDonorEmail: accepted && row.donor_email ? String(row.donor_email) : null,
    authorizedRequesterContactName: accepted ? String(row.contact_name) : null,
    authorizedRequesterPhone: accepted ? String(row.contact_phone) : null,
    requestedByUserId: Number(row.requested_by_user_id),
    requesterNote: String(row.requester_note ?? ''),
    status: input.response,
    consentGranted: accepted,
    consentAt: accepted ? now : null,
    donorResponseNote: note,
    respondedAt: now,
    createdAt: String(row.created_at),
  };
}

export function getBloodDonorDashboard(userId: number) {
  const db = getDb();
  const profile = getDonorProfileByUserId(userId);
  if (!profile) {
    return {
      profile: null,
      stats: {
        totalVerifiedDonations: 0,
        pendingRequests: 0,
        acceptedRequests: 0,
      },
      incomingRequests: [] as DonorContactRequest[],
      donationHistory: [] as BloodDonationRecord[],
    };
  }

  const reqRows = db
    .prepare(
      `SELECT dcr.*, br.request_code, br.blood_group as req_blood_group, br.hospital_name,
              br.hospital_address, br.district, br.required_date, br.required_time, br.units_needed,
              br.urgency, br.contact_name, br.contact_phone
       FROM donor_contact_requests dcr
       JOIN blood_requests br ON br.id = dcr.blood_request_id
       WHERE dcr.donor_id = ?
       ORDER BY dcr.id DESC`,
    )
    .all(profile.id) as Record<string, unknown>[];

  const incomingRequests: DonorContactRequest[] = reqRows.map((r) => {
    const consented = Boolean(r.consent_granted) && (r.status === 'accepted' || r.status === 'completed');
    return {
      id: Number(r.id),
      bloodRequestId: Number(r.blood_request_id),
      requestCode: String(r.request_code),
      bloodGroup: String(r.req_blood_group) as BloodGroup,
      hospitalName: String(r.hospital_name),
      hospitalAddress: String(r.hospital_address),
      district: String(r.district),
      requiredDate: String(r.required_date),
      requiredTime: String(r.required_time),
      unitsNeeded: Number(r.units_needed),
      urgency: String(r.urgency) as 'emergency' | 'normal',
      donorId: profile.id,
      donorCode: profile.donorCode,
      donorName: profile.fullName,
      donorBloodGroup: profile.bloodGroup,
      authorizedRequesterContactName: consented ? String(r.contact_name) : null,
      authorizedRequesterPhone: consented ? String(r.contact_phone) : null,
      requestedByUserId: Number(r.requested_by_user_id),
      requesterNote: String(r.requester_note ?? ''),
      status: String(r.status) as DonorContactRequestStatus,
      consentGranted: consented,
      consentAt: r.consent_at ? String(r.consent_at) : null,
      donorResponseNote: r.donor_response_note ? String(r.donor_response_note) : null,
      respondedAt: r.responded_at ? String(r.responded_at) : null,
      createdAt: String(r.created_at),
    };
  });

  const histRows = db
    .prepare(
      `SELECT dr.*, br.request_code
       FROM donation_records dr
       LEFT JOIN blood_requests br ON br.id = dr.blood_request_id
       WHERE dr.donor_id = ?
       ORDER BY dr.donation_date DESC, dr.id DESC`,
    )
    .all(profile.id) as Record<string, unknown>[];
  const donationHistory = histRows.map(mapDonationRecord);

  return {
    profile,
    stats: {
      totalVerifiedDonations: donationHistory.length,
      pendingRequests: incomingRequests.filter((r) => r.status === 'pending').length,
      acceptedRequests: incomingRequests.filter((r) => r.status === 'accepted' || r.status === 'completed').length,
    },
    incomingRequests,
    donationHistory,
  };
}

// --- Coordinator / Admin Operations (strictly protected by requireCapability('blood_coordinator')) ---

export function updateDonorVerificationByAdmin(
  actorUserId: number,
  donorId: number,
  verificationStatus: DonorVerificationStatus,
): BloodDonorProfile {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM donor_profiles WHERE id = ?`).get(donorId) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new BloodServiceError('NOT_FOUND', 'Donor profile not found.', 404);
  if (!['pending_verification', 'verified', 'rejected', 'suspended'].includes(verificationStatus)) {
    throw new BloodServiceError('INVALID_STATUS', 'Invalid donor verification status.', 400);
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE donor_profiles SET verification_status = ?, verified_by = ?, verified_at = ?, updated_at = ? WHERE id = ?`,
  ).run(
    verificationStatus,
    actorUserId,
    verificationStatus === 'verified' ? now : row.verified_at ?? null,
    now,
    donorId,
  );

  createNotification({
    userId: Number(row.user_id),
    category: 'blood',
    title:
      verificationStatus === 'verified'
        ? 'Blood donor profile verified'
        : `Donor profile status: ${verificationStatus.replace('_', ' ')}`,
    message:
      verificationStatus === 'verified'
        ? `Your blood donor profile (${String(row.donor_code)}) is now verified and active for matching.`
        : `Your donor profile status was updated to ${verificationStatus.replace('_', ' ')} by a coordinator.`,
    linkPath: '/blood?tab=donor',
  });

  recordAuditLog(actorUserId, 'BLOOD_DONOR_STATUS_CHANGED', 'donor_profile', donorId, {
    donorCode: String(row.donor_code),
    previousStatus: String(row.verification_status),
    newStatus: verificationStatus,
  });

  return mapDonorProfile(
    db.prepare(`SELECT * FROM donor_profiles WHERE id = ?`).get(donorId) as Record<string, unknown>,
    true,
  );
}

export function reviewBloodRequestByCoordinator(
  actorUserId: number,
  requestId: number,
  input: {
    status: BloodRequestStatus;
    unitsConfirmed?: number;
    isFlagged?: boolean;
    flagReason?: string | null;
  },
): BloodRequest {
  const db = getDb();
  const existing = getBloodRequestById(requestId);
  if (!existing) throw new BloodServiceError('NOT_FOUND', 'Blood request not found.', 404);

  const validStatuses: BloodRequestStatus[] = [
    'pending_review',
    'approved',
    'searching',
    'donor_contacted',
    'donor_confirmed',
    'partially_fulfilled',
    'fulfilled',
    'cancelled',
    'rejected',
  ];
  if (!validStatuses.includes(input.status)) {
    throw new BloodServiceError('INVALID_STATUS', 'Invalid blood request status.', 400);
  }

  const now = new Date().toISOString();
  const nextUnits =
    input.unitsConfirmed !== undefined
      ? Math.max(0, Math.min(existing.unitsNeeded, Math.round(Number(input.unitsConfirmed))))
      : existing.unitsConfirmed;

  db.prepare(
    `UPDATE blood_requests SET
      status = ?, units_confirmed = ?, is_flagged = ?, flag_reason = ?,
      reviewed_by = ?, reviewed_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    input.status,
    nextUnits,
    input.isFlagged !== undefined ? (input.isFlagged ? 1 : 0) : existing.isFlagged ? 1 : 0,
    input.flagReason !== undefined ? input.flagReason : existing.flagReason,
    actorUserId,
    now,
    now,
    requestId,
  );

  createNotification({
    userId: existing.requesterUserId,
    category: 'blood',
    title: `Blood request ${existing.requestCode}: ${input.status.replace('_', ' ')}`,
    message: `Status updated to "${input.status.replace('_', ' ')}" (${nextUnits}/${existing.unitsNeeded} units confirmed) for ${existing.hospitalName}.`,
    linkPath: '/blood?tab=requests',
  });

  recordAuditLog(actorUserId, 'BLOOD_REQUEST_REVIEWED', 'blood_request', requestId, {
    requestCode: existing.requestCode,
    previousStatus: existing.status,
    newStatus: input.status,
    unitsConfirmed: nextUnits,
    isFlagged: input.isFlagged ?? existing.isFlagged,
  });

  return getBloodRequestById(requestId)!;
}

export function findMatchingDonorsForRequest(
  requestId: number,
  includeCompatible = true,
) {
  const db = getDb();
  const req = getBloodRequestById(requestId);
  if (!req) throw new BloodServiceError('NOT_FOUND', 'Blood request not found.', 404);

  const donorRows = db
    .prepare(`SELECT * FROM donor_profiles WHERE verification_status = 'verified' AND availability_status = 'available' AND allow_requests = 1`)
    .all() as Record<string, unknown>[];

  // For coordinator matching view: mask phone until consent or coordinator explicit contact
  const donors = donorRows.map((r) => mapDonorProfile(r, false));
  const alreadyContactedRows = db
    .prepare(`SELECT donor_id, status FROM donor_contact_requests WHERE blood_request_id = ?`)
    .all(requestId) as { donor_id: number; status: string }[];
  const contactedMap = new Map<number, string>();
  for (const c of alreadyContactedRows) contactedMap.set(Number(c.donor_id), String(c.status));

  const scored = matchDonorsForRequest({
    donors,
    requiredBloodGroup: req.bloodGroup,
    district: req.district,
    hospitalAddress: req.hospitalAddress,
    includeCompatible,
  });

  return {
    request: req,
    matches: scored.map((m) => ({
      ...m,
      contactStatus: contactedMap.get(m.donor.id) ?? null,
    })),
    medicalDisclaimer:
      'Matches use validated ABO/Rh whole-blood compatibility and 90-day interval guidance. Hospital crossmatch and screening are mandatory.',
  };
}

/**
 * Only authorized coordinators/admins can confirm completed blood donations.
 * Updates donation_records, donor's last_donation_date, and related blood_request progress inside a transaction.
 */
export function confirmCompletedDonationByCoordinator(
  actorUserId: number,
  input: {
    donorId: number;
    bloodRequestId?: number | null;
    donationDate: string;
    hospitalLocation: string;
    units?: number;
    notes?: string;
  },
): BloodDonationRecord {
  const db = getDb();
  const donorRow = db.prepare(`SELECT * FROM donor_profiles WHERE id = ?`).get(input.donorId) as
    | Record<string, unknown>
    | undefined;
  if (!donorRow) throw new BloodServiceError('NOT_FOUND', 'Blood donor not found.', 404);
  if (Number(donorRow.user_id) === actorUserId) {
    throw new BloodServiceError(
      'SELF_CONFIRMATION_FORBIDDEN',
      'Donors cannot verify their own completed blood donations.',
      403,
    );
  }
  if (!input.donationDate?.trim() || !input.hospitalLocation?.trim()) {
    throw new BloodServiceError(
      'VALIDATION_ERROR',
      'Donation date and hospital/donation location are required.',
      400,
    );
  }

  const units = Math.max(1, Math.min(5, Math.round(Number(input.units) || 1)));
  const now = new Date().toISOString();
  const bloodGroup = String(donorRow.blood_group) as BloodGroup;

  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db
      .prepare(
        `INSERT INTO donation_records (
          donor_id, blood_request_id, donation_date, blood_group, hospital_location,
          units, verified_status, verified_by, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'verified', ?, ?, ?, ?)`,
      )
      .run(
        input.donorId,
        input.bloodRequestId ?? null,
        input.donationDate.trim(),
        bloodGroup,
        input.hospitalLocation.trim(),
        units,
        actorUserId,
        (input.notes ?? '').trim(),
        now,
        now,
      );

    // Update donor's recorded last donation date
    db.prepare(`UPDATE donor_profiles SET last_donation_date = ?, updated_at = ? WHERE id = ?`).run(
      input.donationDate.trim(),
      now,
      input.donorId,
    );

    if (input.bloodRequestId) {
      db.prepare(
        `UPDATE donor_contact_requests SET status = 'completed' WHERE blood_request_id = ? AND donor_id = ?`,
      ).run(input.bloodRequestId, input.donorId);

      const br = getBloodRequestById(input.bloodRequestId);
      if (br) {
        const nextConfirmed = Math.min(br.unitsNeeded, br.unitsConfirmed + units);
        const nextStatus: BloodRequestStatus =
          nextConfirmed >= br.unitsNeeded ? 'fulfilled' : 'partially_fulfilled';
        db.prepare(
          `UPDATE blood_requests SET units_confirmed = ?, status = ?, updated_at = ? WHERE id = ?`,
        ).run(nextConfirmed, nextStatus, now, br.id);

        createNotification({
          userId: br.requesterUserId,
          category: 'blood',
          title: `Donation confirmed for ${br.requestCode}`,
          message: `${units} unit(s) confirmed at ${input.hospitalLocation.trim()} (${nextConfirmed}/${br.unitsNeeded} confirmed).`,
          linkPath: '/blood?tab=requests',
        });
      }
    }

    createNotification({
      userId: Number(donorRow.user_id),
      category: 'blood',
      title: 'Verified blood donation recorded',
      message: `Thank you! Your ${bloodGroup} donation on ${input.donationDate.trim()} at ${input.hospitalLocation.trim()} has been verified and added to your history.`,
      linkPath: '/blood?tab=donor',
    });

    const recordId = Number(res.lastInsertRowid);
    recordAuditLog(actorUserId, 'BLOOD_DONATION_CONFIRMED', 'donation_record', recordId, {
      donorCode: String(donorRow.donor_code),
      bloodRequestId: input.bloodRequestId ?? null,
      units,
      donationDate: input.donationDate.trim(),
    });
    db.exec('COMMIT');

    const created = db
      .prepare(
        `SELECT dr.*, dp.donor_code, dp.full_name as donor_name, br.request_code
         FROM donation_records dr
         JOIN donor_profiles dp ON dp.id = dr.donor_id
         LEFT JOIN blood_requests br ON br.id = dr.blood_request_id
         WHERE dr.id = ?`,
      )
      .get(recordId) as Record<string, unknown>;
    return mapDonationRecord(created);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function correctDonationRecordByAdmin(
  actorUserId: number,
  recordId: number,
  input: { donationDate?: string; hospitalLocation?: string; notes?: string },
): BloodDonationRecord {
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM donation_records WHERE id = ?`).get(recordId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new BloodServiceError('NOT_FOUND', 'Donation record not found.', 404);

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE donation_records SET
      donation_date = ?, hospital_location = ?, notes = ?, verified_status = 'corrected', updated_at = ?
     WHERE id = ?`,
  ).run(
    input.donationDate?.trim() || String(existing.donation_date),
    input.hospitalLocation?.trim() || String(existing.hospital_location),
    input.notes !== undefined ? input.notes.trim() : String(existing.notes ?? ''),
    now,
    recordId,
  );

  recordAuditLog(actorUserId, 'BLOOD_DONATION_RECORD_CORRECTED', 'donation_record', recordId, {
    previousDate: existing.donation_date,
    newDate: input.donationDate?.trim() || existing.donation_date,
    notes: input.notes ?? '',
  });

  const updated = db
    .prepare(
      `SELECT dr.*, dp.donor_code, dp.full_name as donor_name, br.request_code
       FROM donation_records dr
       JOIN donor_profiles dp ON dp.id = dr.donor_id
       LEFT JOIN blood_requests br ON br.id = dr.blood_request_id
       WHERE dr.id = ?`,
    )
    .get(recordId) as Record<string, unknown>;
  return mapDonationRecord(updated);
}

export function getBloodAdminOverview(filters: {
  bloodGroup?: string;
  district?: string;
  page?: number;
  limit?: number;
}) {
  const db = getDb();

  const donorStats = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN availability_status = 'available' AND verification_status = 'verified' THEN 1 ELSE 0 END) as available,
         SUM(CASE WHEN verification_status = 'pending_verification' THEN 1 ELSE 0 END) as pending
       FROM donor_profiles`,
    )
    .get() as { total: number; available: number | null; pending: number | null };

  const groupRows = db
    .prepare(`SELECT blood_group, COUNT(*) as cnt FROM donor_profiles GROUP BY blood_group`)
    .all() as { blood_group: string; cnt: number }[];
  const donorsByBloodGroup: Record<string, number> = {};
  for (const g of BLOOD_GROUPS) donorsByBloodGroup[g] = 0;
  for (const r of groupRows) donorsByBloodGroup[r.blood_group] = Number(r.cnt);

  const reqStats = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN status NOT IN ('fulfilled', 'cancelled', 'rejected') THEN 1 ELSE 0 END) as active,
         SUM(CASE WHEN status = 'fulfilled' THEN 1 ELSE 0 END) as fulfilled,
         SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
       FROM blood_requests`,
    )
    .get() as { total: number; active: number | null; fulfilled: number | null; cancelled: number | null };

  const verifiedDonations = db
    .prepare(`SELECT COUNT(*) as cnt FROM donation_records`)
    .get() as { cnt: number };

  const where: string[] = [];
  const args: (string | number)[] = [];
  if (filters.bloodGroup && filters.bloodGroup !== 'all') {
    where.push(`blood_group = ?`);
    args.push(filters.bloodGroup);
  }
  if (filters.district?.trim()) {
    where.push(`LOWER(district) LIKE ?`);
    args.push(`%${filters.district.trim().toLowerCase()}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const safeLimit = Math.min(50, Math.max(1, filters.limit ?? 20));
  const safePage = Math.max(1, filters.page ?? 1);
  const offset = (safePage - 1) * safeLimit;

  const donorRows = db
    .prepare(`SELECT * FROM donor_profiles ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, safeLimit, offset) as Record<string, unknown>[];

  const requestRows = db
    .prepare(
      `SELECT br.*,
        (SELECT COUNT(*) FROM donor_contact_requests dcr WHERE dcr.blood_request_id = br.id) as donors_contacted_count,
        (SELECT COUNT(*) FROM donor_contact_requests dcr WHERE dcr.blood_request_id = br.id AND dcr.status IN ('accepted', 'completed')) as donors_accepted_count
       FROM blood_requests br
       ORDER BY
         CASE WHEN urgency = 'emergency' AND status NOT IN ('fulfilled', 'cancelled', 'rejected') THEN 0 ELSE 1 END,
         br.id DESC
       LIMIT 60`,
    )
    .all() as Record<string, unknown>[];

  const contactRows = db
    .prepare(
      `SELECT dcr.*, br.request_code, br.hospital_name, dp.donor_code, dp.full_name as donor_name,
              dp.blood_group as donor_blood_group, dp.phone as donor_phone
       FROM donor_contact_requests dcr
       JOIN blood_requests br ON br.id = dcr.blood_request_id
       JOIN donor_profiles dp ON dp.id = dcr.donor_id
       ORDER BY dcr.id DESC
       LIMIT 80`,
    )
    .all() as Record<string, unknown>[];

  const recordRows = db
    .prepare(
      `SELECT dr.*, dp.donor_code, dp.full_name as donor_name, br.request_code
       FROM donation_records dr
       JOIN donor_profiles dp ON dp.id = dr.donor_id
       LEFT JOIN blood_requests br ON br.id = dr.blood_request_id
       ORDER BY dr.id DESC
       LIMIT 60`,
    )
    .all() as Record<string, unknown>[];

  return {
    stats: {
      totalDonors: Number(donorStats.total ?? 0),
      availableDonors: Number(donorStats.available ?? 0),
      pendingDonorVerifications: Number(donorStats.pending ?? 0),
      donorsByBloodGroup,
      totalRequests: Number(reqStats.total ?? 0),
      activeRequests: Number(reqStats.active ?? 0),
      fulfilledRequests: Number(reqStats.fulfilled ?? 0),
      cancelledRequests: Number(reqStats.cancelled ?? 0),
      totalVerifiedDonations: Number(verifiedDonations.cnt ?? 0),
    },
    donors: donorRows.map((r) => mapDonorProfile(r, true)),
    requests: requestRows.map(mapBloodRequest),
    contactResponses: contactRows.map((c) => ({
      id: Number(c.id),
      bloodRequestId: Number(c.blood_request_id),
      requestCode: String(c.request_code),
      hospitalName: String(c.hospital_name),
      donorId: Number(c.donor_id),
      donorCode: String(c.donor_code),
      donorName: String(c.donor_name),
      donorBloodGroup: String(c.donor_blood_group) as BloodGroup,
      authorizedDonorPhone: Boolean(c.consent_granted) ? String(c.donor_phone) : null,
      status: String(c.status) as DonorContactRequestStatus,
      consentGranted: Boolean(c.consent_granted),
      donorResponseNote: c.donor_response_note ? String(c.donor_response_note) : null,
      respondedAt: c.responded_at ? String(c.responded_at) : null,
      createdAt: String(c.created_at),
    })),
    donationRecords: recordRows.map(mapDonationRecord),
  };
}

export function exportBloodCsv(kind: 'donors' | 'requests'): string {
  const db = getDb();

  if (kind === 'donors') {
    const rows = db
      .prepare(
        `SELECT donor_code, full_name, blood_group, division, district, upazila, area,
                last_donation_date, availability_status, verification_status
         FROM donor_profiles ORDER BY id ASC`,
      )
      .all() as Record<string, unknown>[];
    const header = [
      'Donor ID',
      'Full Name',
      'Blood Group',
      'Division',
      'District',
      'Upazila',
      'Area',
      'Last Donation Date',
      'Availability',
      'Verification',
    ].join(',');
    return [
      header,
      ...rows.map((r) =>
        [
          r.donor_code,
          r.full_name,
          r.blood_group,
          r.division,
          r.district,
          r.upazila,
          r.area,
          r.last_donation_date ?? '',
          r.availability_status,
          r.verification_status,
        ]
          .map(sanitizeCsvCell)
          .join(','),
      ),
    ].join('\n');
  }

  const rows = db
    .prepare(
      `SELECT request_code, blood_group, units_needed, units_confirmed, hospital_name, district,
              required_date, required_time, urgency, status
       FROM blood_requests ORDER BY id ASC`,
    )
    .all() as Record<string, unknown>[];
  const header = [
    'Request ID',
    'Blood Group',
    'Units Needed',
    'Units Confirmed',
    'Hospital',
    'District',
    'Required Date',
    'Required Time',
    'Urgency',
    'Status',
  ].join(',');
  return [
    header,
    ...rows.map((r) =>
      [
        r.request_code,
        r.blood_group,
        r.units_needed,
        r.units_confirmed,
        r.hospital_name,
        r.district,
        r.required_date,
        r.required_time,
        r.urgency,
        r.status,
      ]
        .map(sanitizeCsvCell)
        .join(','),
    ),
  ].join('\n');
}
