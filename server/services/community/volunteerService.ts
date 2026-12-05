import { getDb } from '../../db/sqlite/client';
import {
  ApplicationStatus,
  AttendanceStatus,
  canApplyToOpportunity,
  canWithdrawApplication,
  computeHoursBetween,
  HourReviewStatus,
  OPPORTUNITY_CATEGORIES,
  OpportunityCategory,
  OpportunityStatus,
  OpportunityTeamPlan,
  validateHoursReview,
  VolunteerApplication,
  VolunteerAssignment,
  VolunteerAttendance,
  VolunteerOpportunity,
  VolunteerProfile,
  VolunteerStatus,
} from '../../../src/domain/volunteer';
import { createNotification, recordAuditLog } from '../operations/notificationService';
import { isSafeWebUrl, sanitizeCsvCell } from '../../lib/validation';

export class VolunteerServiceError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number = 400,
  ) {
    super(message);
  }
}

function generateVolunteerCode(): string {
  const db = getDb();
  const row = db.prepare(`SELECT MAX(id) as maxId FROM volunteer_profiles`).get() as {
    maxId: number | null;
  };
  const next = 1001 + Number(row?.maxId ?? 0) + Math.floor(Math.random() * 5);
  const exists = db
    .prepare(`SELECT id FROM volunteer_profiles WHERE volunteer_code = ?`)
    .get(`VOL-${next}`);
  return exists ? `VOL-${Date.now().toString().slice(-5)}` : `VOL-${next}`;
}

function mapVolunteerProfile(r: Record<string, unknown>): VolunteerProfile {
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    volunteerCode: String(r.volunteer_code),
    fullName: String(r.full_name),
    phone: String(r.phone),
    email: String(r.email),
    district: String(r.district),
    workingArea: String(r.working_area),
    skills: String(r.skills ?? ''),
    interests: String(r.interests ?? ''),
    availableDays: String(r.available_days ?? ''),
    availableTimes: String(r.available_times ?? ''),
    emergencyContact: String(r.emergency_contact ?? ''),
    intro: String(r.intro ?? ''),
    profilePictureUrl: r.profile_picture_url ? String(r.profile_picture_url) : null,
    status: String(r.status) as VolunteerStatus,
    verifiedBy: r.verified_by ? Number(r.verified_by) : null,
    verifiedAt: r.verified_at ? String(r.verified_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapOpportunity(
  r: Record<string, unknown>,
  includeCoordinatorContact: boolean,
): VolunteerOpportunity {
  let shifts: string[] = [];
  let teams: OpportunityTeamPlan[] = [];
  try {
    shifts = JSON.parse(String(r.shifts_json || '[]'));
  } catch {
    shifts = [];
  }
  try {
    teams = JSON.parse(String(r.teams_json || '[]'));
  } catch {
    teams = [];
  }
  return {
    id: Number(r.id),
    title: String(r.title),
    description: String(r.description),
    category: String(r.category) as OpportunityCategory,
    location: String(r.location),
    district: String(r.district),
    area: String(r.area ?? ''),
    eventDate: String(r.event_date),
    startTime: String(r.start_time),
    endTime: String(r.end_time),
    requiredVolunteers: Number(r.required_volunteers),
    assignedCount: Number(r.assigned_count ?? 0),
    applicationCount: Number(r.application_count ?? 0),
    requiredSkills: String(r.required_skills ?? ''),
    eligibility: String(r.eligibility ?? ''),
    applicationDeadline: String(r.application_deadline),
    responsibilities: String(r.responsibilities ?? ''),
    coordinatorName: String(r.coordinator_name),
    coordinatorPhone: includeCoordinatorContact ? String(r.coordinator_phone ?? '') : null,
    coordinatorEmail: includeCoordinatorContact ? String(r.coordinator_email ?? '') : null,
    shifts,
    teams,
    status: String(r.status) as OpportunityStatus,
    relatedBloodCamp: Boolean(r.related_blood_camp),
    createdBy: Number(r.created_by),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function getVolunteerProfileByUserId(userId: number): VolunteerProfile | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM volunteer_profiles WHERE user_id = ? LIMIT 1`)
    .get(userId) as Record<string, unknown> | undefined;
  return row ? mapVolunteerProfile(row) : null;
}

export function registerVolunteer(
  userId: number,
  input: {
    fullName: string;
    phone: string;
    email: string;
    district: string;
    workingArea: string;
    skills?: string;
    interests?: string;
    availableDays?: string;
    availableTimes?: string;
    emergencyContact?: string;
    intro?: string;
    profilePictureUrl?: string | null;
  },
): VolunteerProfile {
  const db = getDb();
  const existing = getVolunteerProfileByUserId(userId);
  if (existing) {
    throw new VolunteerServiceError(
      'ALREADY_REGISTERED',
      'You already have a volunteer profile. Update your profile instead.',
      409,
    );
  }

  const fullName = input.fullName?.trim();
  const phone = input.phone?.trim();
  const email = input.email?.trim().toLowerCase();
  const district = input.district?.trim();
  const workingArea = input.workingArea?.trim();
  if (!fullName || !phone || !email || !district || !workingArea) {
    throw new VolunteerServiceError(
      'VALIDATION_ERROR',
      'Full name, phone, email, district, and preferred working area are required.',
      400,
    );
  }

  const rawPictureUrl = input.profilePictureUrl?.trim() || '';
  if (rawPictureUrl && !isSafeWebUrl(rawPictureUrl, { allowRelativePath: true })) {
    throw new VolunteerServiceError(
      'INVALID_URL',
      'Profile picture URL must use https://, http://, or a valid internal asset path.',
      400,
    );
  }

  const now = new Date().toISOString();
  const code = generateVolunteerCode();

  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db
      .prepare(
        `INSERT INTO volunteer_profiles (
          user_id, volunteer_code, full_name, phone, email, district, working_area,
          skills, interests, available_days, available_times, emergency_contact, intro,
          profile_picture_url, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_verification', ?, ?)`,
      )
      .run(
        userId,
        code,
        fullName,
        phone,
        email,
        district,
        workingArea,
        (input.skills ?? '').trim(),
        (input.interests ?? '').trim(),
        (input.availableDays ?? '').trim(),
        (input.availableTimes ?? '').trim(),
        (input.emergencyContact ?? '').trim(),
        (input.intro ?? '').trim(),
        rawPictureUrl || null,
        now,
        now,
      );

    db.prepare(
      `INSERT OR IGNORE INTO user_roles (user_id, role_name, granted_by, created_at) VALUES (?, 'volunteer', ?, ?)`,
    ).run(userId, userId, now);

    recordAuditLog(userId, 'VOLUNTEER_REGISTERED', 'volunteer_profile', Number(res.lastInsertRowid), {
      volunteerCode: code,
      district,
    });
    db.exec('COMMIT');

    return getVolunteerProfileByUserId(userId)!;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateVolunteerProfile(
  userId: number,
  profileId: number | null,
  input: Partial<{
    fullName: string;
    phone: string;
    email: string;
    district: string;
    workingArea: string;
    skills: string;
    interests: string;
    availableDays: string;
    availableTimes: string;
    emergencyContact: string;
    intro: string;
    profilePictureUrl: string | null;
  }>,
): VolunteerProfile {
  const db = getDb();
  const existing = getVolunteerProfileByUserId(userId);
  if (!existing) {
    throw new VolunteerServiceError('NOT_FOUND', 'Volunteer profile not found.', 404);
  }
  if (profileId !== null && existing.id !== profileId) {
    throw new VolunteerServiceError(
      'FORBIDDEN',
      'You are not authorized to edit another user’s volunteer profile.',
      403,
    );
  }

  let nextPictureUrl = existing.profilePictureUrl;
  if (input.profilePictureUrl !== undefined) {
    const rawPic = input.profilePictureUrl?.trim() || '';
    if (rawPic && !isSafeWebUrl(rawPic, { allowRelativePath: true })) {
      throw new VolunteerServiceError(
        'INVALID_URL',
        'Profile picture URL must use https://, http://, or a valid internal asset path.',
        400,
      );
    }
    nextPictureUrl = rawPic || null;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE volunteer_profiles SET
      full_name = ?, phone = ?, email = ?, district = ?, working_area = ?,
      skills = ?, interests = ?, available_days = ?, available_times = ?,
      emergency_contact = ?, intro = ?, profile_picture_url = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(
    input.fullName?.trim() || existing.fullName,
    input.phone?.trim() || existing.phone,
    input.email?.trim().toLowerCase() || existing.email,
    input.district?.trim() || existing.district,
    input.workingArea?.trim() || existing.workingArea,
    input.skills !== undefined ? input.skills.trim() : existing.skills,
    input.interests !== undefined ? input.interests.trim() : existing.interests,
    input.availableDays !== undefined ? input.availableDays.trim() : existing.availableDays,
    input.availableTimes !== undefined ? input.availableTimes.trim() : existing.availableTimes,
    input.emergencyContact !== undefined ? input.emergencyContact.trim() : existing.emergencyContact,
    input.intro !== undefined ? input.intro.trim() : existing.intro,
    nextPictureUrl,
    now,
    existing.id,
    userId,
  );

  return getVolunteerProfileByUserId(userId)!;
}

export function listOpportunities(params: {
  location?: string;
  category?: string;
  date?: string;
  status?: string;
  includeAllStatuses?: boolean;
  includeCoordinatorContact?: boolean;
  page?: number;
  limit?: number;
}): { opportunities: VolunteerOpportunity[]; total: number; page: number; totalPages: number } {
  const db = getDb();
  const where: string[] = [];
  const args: (string | number)[] = [];

  if (!params.includeAllStatuses) {
    where.push(`o.status IN ('published', 'closed')`);
  } else if (params.status && params.status !== 'all') {
    where.push(`o.status = ?`);
    args.push(params.status);
  }

  if (params.location?.trim()) {
    const q = `%${params.location.trim().toLowerCase()}%`;
    where.push(`(LOWER(o.district) LIKE ? OR LOWER(o.area) LIKE ? OR LOWER(o.location) LIKE ?)`);
    args.push(q, q, q);
  }
  if (params.category && params.category !== 'all') {
    where.push(`o.category = ?`);
    args.push(params.category);
  }
  if (params.date?.trim()) {
    where.push(`o.event_date = ?`);
    args.push(params.date.trim());
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const safeLimit = Math.min(50, Math.max(1, params.limit ?? 12));
  const safePage = Math.max(1, params.page ?? 1);
  const offset = (safePage - 1) * safeLimit;

  const countRow = db
    .prepare(`SELECT COUNT(*) as total FROM volunteer_opportunities o ${whereSql}`)
    .get(...args) as { total: number };
  const total = Number(countRow?.total ?? 0);

  const rows = db
    .prepare(
      `SELECT o.*,
        (SELECT COUNT(*) FROM volunteer_assignments a WHERE a.opportunity_id = o.id) as assigned_count,
        (SELECT COUNT(*) FROM volunteer_applications ap WHERE ap.opportunity_id = o.id AND ap.status != 'withdrawn') as application_count
       FROM volunteer_opportunities o
       ${whereSql}
       ORDER BY o.event_date ASC, o.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...args, safeLimit, offset) as Record<string, unknown>[];

  return {
    opportunities: rows.map((r) => mapOpportunity(r, Boolean(params.includeCoordinatorContact))),
    total,
    page: safePage,
    totalPages: Math.max(1, Math.ceil(total / safeLimit)),
  };
}

export function createOpportunity(
  actorUserId: number,
  input: {
    title: string;
    description: string;
    category: string;
    location: string;
    district: string;
    area?: string;
    eventDate: string;
    startTime: string;
    endTime: string;
    requiredVolunteers: number;
    requiredSkills?: string;
    eligibility?: string;
    applicationDeadline: string;
    responsibilities?: string;
    coordinatorName: string;
    coordinatorPhone: string;
    coordinatorEmail?: string;
    shifts?: string[];
    teams?: OpportunityTeamPlan[];
    status?: OpportunityStatus;
    relatedBloodCamp?: boolean;
  },
): VolunteerOpportunity {
  const db = getDb();
  if (
    !input.title?.trim() ||
    !input.description?.trim() ||
    !input.location?.trim() ||
    !input.district?.trim() ||
    !input.eventDate?.trim() ||
    !input.startTime?.trim() ||
    !input.endTime?.trim() ||
    !input.applicationDeadline?.trim() ||
    !input.coordinatorName?.trim() ||
    !input.coordinatorPhone?.trim()
  ) {
    throw new VolunteerServiceError(
      'VALIDATION_ERROR',
      'All required opportunity fields (title, description, location, district, schedule, deadline, coordinator) must be provided.',
      400,
    );
  }

  const category = OPPORTUNITY_CATEGORIES.includes(input.category as OpportunityCategory)
    ? input.category
    : 'Community Development';
  const requiredVolunteers = Math.max(1, Math.min(500, Math.round(Number(input.requiredVolunteers) || 5)));
  const status: OpportunityStatus =
    input.status && ['draft', 'published', 'closed', 'cancelled', 'completed'].includes(input.status)
      ? input.status
      : 'published';
  const now = new Date().toISOString();

  const res = db
    .prepare(
      `INSERT INTO volunteer_opportunities (
        title, description, category, location, district, area,
        event_date, start_time, end_time, required_volunteers,
        required_skills, eligibility, application_deadline, responsibilities,
        coordinator_name, coordinator_phone, coordinator_email,
        shifts_json, teams_json, status, related_blood_camp, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.title.trim(),
      input.description.trim(),
      category,
      input.location.trim(),
      input.district.trim(),
      (input.area ?? '').trim(),
      input.eventDate.trim(),
      input.startTime.trim(),
      input.endTime.trim(),
      requiredVolunteers,
      (input.requiredSkills ?? '').trim(),
      (input.eligibility ?? '').trim(),
      input.applicationDeadline.trim(),
      (input.responsibilities ?? '').trim(),
      input.coordinatorName.trim(),
      input.coordinatorPhone.trim(),
      (input.coordinatorEmail ?? '').trim(),
      JSON.stringify(Array.isArray(input.shifts) ? input.shifts.filter(Boolean) : []),
      JSON.stringify(Array.isArray(input.teams) ? input.teams : []),
      status,
      input.relatedBloodCamp || category === 'Blood Donation Campaign' ? 1 : 0,
      actorUserId,
      now,
      now,
    );

  const id = Number(res.lastInsertRowid);
  recordAuditLog(actorUserId, 'OPPORTUNITY_CREATED', 'volunteer_opportunity', id, {
    title: input.title.trim(),
    status,
    requiredVolunteers,
  });

  const row = db
    .prepare(`SELECT *, 0 as assigned_count, 0 as application_count FROM volunteer_opportunities WHERE id = ?`)
    .get(id) as Record<string, unknown>;
  return mapOpportunity(row, true);
}

export function updateOpportunity(
  actorUserId: number,
  opportunityId: number,
  input: Partial<{
    title: string;
    description: string;
    category: string;
    location: string;
    district: string;
    area: string;
    eventDate: string;
    startTime: string;
    endTime: string;
    requiredVolunteers: number;
    requiredSkills: string;
    eligibility: string;
    applicationDeadline: string;
    responsibilities: string;
    coordinatorName: string;
    coordinatorPhone: string;
    coordinatorEmail: string;
    shifts: string[];
    teams: OpportunityTeamPlan[];
    status: OpportunityStatus;
    relatedBloodCamp: boolean;
  }>,
): VolunteerOpportunity {
  const db = getDb();
  const existingRow = db
    .prepare(
      `SELECT o.*,
        (SELECT COUNT(*) FROM volunteer_assignments a WHERE a.opportunity_id = o.id) as assigned_count,
        (SELECT COUNT(*) FROM volunteer_applications ap WHERE ap.opportunity_id = o.id AND ap.status != 'withdrawn') as application_count
       FROM volunteer_opportunities o WHERE o.id = ?`,
    )
    .get(opportunityId) as Record<string, unknown> | undefined;

  if (!existingRow) {
    throw new VolunteerServiceError('NOT_FOUND', 'Volunteer opportunity not found.', 404);
  }
  const existing = mapOpportunity(existingRow, true);
  const now = new Date().toISOString();

  const nextDate = input.eventDate?.trim() || existing.eventDate;
  const nextStart = input.startTime?.trim() || existing.startTime;
  const nextEnd = input.endTime?.trim() || existing.endTime;
  const nextStatus = input.status || existing.status;

  db.prepare(
    `UPDATE volunteer_opportunities SET
      title = ?, description = ?, category = ?, location = ?, district = ?, area = ?,
      event_date = ?, start_time = ?, end_time = ?, required_volunteers = ?,
      required_skills = ?, eligibility = ?, application_deadline = ?, responsibilities = ?,
      coordinator_name = ?, coordinator_phone = ?, coordinator_email = ?,
      shifts_json = ?, teams_json = ?, status = ?, related_blood_camp = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    input.title?.trim() || existing.title,
    input.description?.trim() || existing.description,
    input.category || existing.category,
    input.location?.trim() || existing.location,
    input.district?.trim() || existing.district,
    input.area !== undefined ? input.area.trim() : existing.area,
    nextDate,
    nextStart,
    nextEnd,
    input.requiredVolunteers ? Math.max(1, Math.round(Number(input.requiredVolunteers))) : existing.requiredVolunteers,
    input.requiredSkills !== undefined ? input.requiredSkills.trim() : existing.requiredSkills,
    input.eligibility !== undefined ? input.eligibility.trim() : existing.eligibility,
    input.applicationDeadline?.trim() || existing.applicationDeadline,
    input.responsibilities !== undefined ? input.responsibilities.trim() : existing.responsibilities,
    input.coordinatorName?.trim() || existing.coordinatorName,
    input.coordinatorPhone?.trim() || existing.coordinatorPhone || '',
    input.coordinatorEmail !== undefined ? input.coordinatorEmail.trim() : existing.coordinatorEmail || '',
    input.shifts ? JSON.stringify(input.shifts) : JSON.stringify(existing.shifts),
    input.teams ? JSON.stringify(input.teams) : JSON.stringify(existing.teams),
    nextStatus,
    input.relatedBloodCamp !== undefined ? (input.relatedBloodCamp ? 1 : 0) : existing.relatedBloodCamp ? 1 : 0,
    now,
    opportunityId,
  );

  // Notify assigned volunteers if schedule or cancellation changed
  const scheduleChanged =
    nextDate !== existing.eventDate ||
    nextStart !== existing.startTime ||
    nextEnd !== existing.endTime ||
    (nextStatus === 'cancelled' && existing.status !== 'cancelled');

  if (scheduleChanged) {
    const assignedUsers = db
      .prepare(`SELECT DISTINCT user_id FROM volunteer_assignments WHERE opportunity_id = ?`)
      .all(opportunityId) as { user_id: number }[];
    for (const u of assignedUsers) {
      createNotification({
        userId: Number(u.user_id),
        category: 'volunteer',
        title:
          nextStatus === 'cancelled'
            ? `Event cancelled: ${existing.title}`
            : `Schedule updated: ${existing.title}`,
        message:
          nextStatus === 'cancelled'
            ? `The opportunity "${existing.title}" has been cancelled by the coordinator.`
            : `Updated schedule: ${nextDate} (${nextStart} - ${nextEnd}). Check My Assignments for details.`,
        linkPath: '/volunteers?tab=dashboard',
      });
    }
  }

  recordAuditLog(actorUserId, 'OPPORTUNITY_UPDATED', 'volunteer_opportunity', opportunityId, {
    status: nextStatus,
    eventDate: nextDate,
  });

  const updated = db
    .prepare(
      `SELECT o.*,
        (SELECT COUNT(*) FROM volunteer_assignments a WHERE a.opportunity_id = o.id) as assigned_count,
        (SELECT COUNT(*) FROM volunteer_applications ap WHERE ap.opportunity_id = o.id AND ap.status != 'withdrawn') as application_count
       FROM volunteer_opportunities o WHERE o.id = ?`,
    )
    .get(opportunityId) as Record<string, unknown>;
  return mapOpportunity(updated, true);
}

export function applyForOpportunity(
  userId: number,
  opportunityId: number,
  input: { message?: string; selectedShift?: string | null },
): VolunteerApplication {
  const db = getDb();
  const profile = getVolunteerProfileByUserId(userId);
  if (!profile) {
    throw new VolunteerServiceError(
      'VOLUNTEER_PROFILE_REQUIRED',
      'Please complete volunteer registration first before applying.',
      400,
    );
  }

  const oppRow = db
    .prepare(
      `SELECT o.*,
        (SELECT COUNT(*) FROM volunteer_assignments a WHERE a.opportunity_id = o.id) as assigned_count,
        (SELECT COUNT(*) FROM volunteer_applications ap WHERE ap.opportunity_id = o.id AND ap.status != 'withdrawn') as application_count
       FROM volunteer_opportunities o WHERE o.id = ?`,
    )
    .get(opportunityId) as Record<string, unknown> | undefined;

  if (!oppRow) {
    throw new VolunteerServiceError('NOT_FOUND', 'Opportunity not found.', 404);
  }
  const opp = mapOpportunity(oppRow, false);

  const existingApp = db
    .prepare(
      `SELECT id, status FROM volunteer_applications
       WHERE opportunity_id = ? AND volunteer_id = ? AND status != 'withdrawn'
       LIMIT 1`,
    )
    .get(opportunityId, profile.id) as { id: number; status: string } | undefined;

  const check = canApplyToOpportunity({
    volunteerStatus: profile.status,
    opportunityStatus: opp.status,
    applicationDeadline: opp.applicationDeadline,
    requiredVolunteers: opp.requiredVolunteers,
    assignedCount: opp.assignedCount,
    hasActiveApplication: Boolean(existingApp),
  });
  if (!check.allowed) {
    throw new VolunteerServiceError('APPLICATION_NOT_ALLOWED', check.reason || 'Cannot apply.', 400);
  }

  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO volunteer_applications (
        opportunity_id, volunteer_id, user_id, message, selected_shift, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .run(
      opportunityId,
      profile.id,
      userId,
      (input.message ?? '').trim(),
      input.selectedShift?.trim() || null,
      now,
      now,
    );

  return {
    id: Number(res.lastInsertRowid),
    opportunityId,
    opportunityTitle: opp.title,
    eventDate: opp.eventDate,
    district: opp.district,
    location: opp.location,
    volunteerId: profile.id,
    volunteerCode: profile.volunteerCode,
    volunteerName: profile.fullName,
    userId,
    message: (input.message ?? '').trim(),
    selectedShift: input.selectedShift?.trim() || null,
    status: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function withdrawApplication(userId: number, applicationId: number): VolunteerApplication {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM volunteer_applications WHERE id = ?`)
    .get(applicationId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new VolunteerServiceError('NOT_FOUND', 'Application not found.', 404);
  }
  if (Number(row.user_id) !== userId) {
    throw new VolunteerServiceError('FORBIDDEN', 'You can only withdraw your own application.', 403);
  }
  const check = canWithdrawApplication(String(row.status) as ApplicationStatus);
  if (!check.allowed) {
    throw new VolunteerServiceError('CANNOT_WITHDRAW', check.reason || 'Cannot withdraw.', 400);
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE volunteer_applications SET status = 'withdrawn', updated_at = ? WHERE id = ?`).run(
    now,
    applicationId,
  );
  return {
    id: Number(row.id),
    opportunityId: Number(row.opportunity_id),
    volunteerId: Number(row.volunteer_id),
    userId: Number(row.user_id),
    message: String(row.message ?? ''),
    selectedShift: row.selected_shift ? String(row.selected_shift) : null,
    status: 'withdrawn',
    reviewedBy: row.reviewed_by ? Number(row.reviewed_by) : null,
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    createdAt: String(row.created_at),
    updatedAt: now,
  };
}

export function updateVolunteerStatusByAdmin(
  actorUserId: number,
  volunteerId: number,
  status: VolunteerStatus,
): VolunteerProfile {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM volunteer_profiles WHERE id = ?`).get(volunteerId) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    throw new VolunteerServiceError('NOT_FOUND', 'Volunteer profile not found.', 404);
  }
  if (!['pending_verification', 'approved', 'rejected', 'suspended'].includes(status)) {
    throw new VolunteerServiceError('INVALID_STATUS', 'Invalid volunteer status.', 400);
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE volunteer_profiles SET status = ?, verified_by = ?, verified_at = ?, updated_at = ? WHERE id = ?`,
  ).run(status, actorUserId, status === 'approved' ? now : row.verified_at ?? null, now, volunteerId);

  createNotification({
    userId: Number(row.user_id),
    category: 'volunteer',
    title:
      status === 'approved'
        ? 'Volunteer registration approved'
        : `Volunteer status updated: ${status.replace('_', ' ')}`,
    message:
      status === 'approved'
        ? `Your volunteer account (${String(row.volunteer_code)}) is verified and approved. You can now apply for opportunities.`
        : `Your volunteer profile status was updated to ${status.replace('_', ' ')} by an administrator.`,
    linkPath: '/volunteers?tab=dashboard',
  });

  recordAuditLog(actorUserId, 'VOLUNTEER_STATUS_CHANGED', 'volunteer_profile', volunteerId, {
    volunteerCode: String(row.volunteer_code),
    previousStatus: String(row.status),
    newStatus: status,
  });

  return mapVolunteerProfile(
    db.prepare(`SELECT * FROM volunteer_profiles WHERE id = ?`).get(volunteerId) as Record<
      string,
      unknown
    >,
  );
}

export function reviewApplicationByCoordinator(
  actorUserId: number,
  applicationId: number,
  input: {
    decision: 'approved' | 'rejected' | 'assigned';
    teamName?: string;
    roleNotes?: string;
  },
): { application: VolunteerApplication; assignment: VolunteerAssignment | null } {
  const db = getDb();
  const appRow = db
    .prepare(
      `SELECT ap.*, o.title as opp_title, o.required_volunteers, o.status as opp_status, o.event_date,
              o.start_time, o.end_time, o.location, o.district, o.area, o.category, o.responsibilities,
              o.coordinator_name, o.coordinator_phone, o.coordinator_email,
              vp.volunteer_code, vp.full_name as volunteer_name, vp.status as volunteer_status
       FROM volunteer_applications ap
       JOIN volunteer_opportunities o ON o.id = ap.opportunity_id
       JOIN volunteer_profiles vp ON vp.id = ap.volunteer_id
       WHERE ap.id = ?`,
    )
    .get(applicationId) as Record<string, unknown> | undefined;

  if (!appRow) {
    throw new VolunteerServiceError('NOT_FOUND', 'Application not found.', 404);
  }
  if (Number(appRow.user_id) === actorUserId) {
    throw new VolunteerServiceError(
      'SELF_APPROVAL_FORBIDDEN',
      'Volunteers cannot approve or assign their own applications.',
      403,
    );
  }
  if (input.decision !== 'rejected' && String(appRow.volunteer_status) !== 'approved') {
    throw new VolunteerServiceError(
      'VOLUNTEER_NOT_VERIFIED',
      'Only approved volunteers can be approved or assigned to activities.',
      400,
    );
  }

  const now = new Date().toISOString();
  let assignment: VolunteerAssignment | null = null;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (input.decision === 'assigned') {
      const assignedCountRow = db
        .prepare(`SELECT COUNT(*) as cnt FROM volunteer_assignments WHERE opportunity_id = ?`)
        .get(Number(appRow.opportunity_id)) as { cnt: number };
      const existingAssignment = db
        .prepare(`SELECT id FROM volunteer_assignments WHERE application_id = ?`)
        .get(applicationId) as { id: number } | undefined;
      if (
        !existingAssignment &&
        Number(assignedCountRow.cnt) >= Number(appRow.required_volunteers)
      ) {
        throw new VolunteerServiceError(
          'CAPACITY_FULL',
          'This opportunity has reached its maximum volunteer capacity.',
          409,
        );
      }

      db.prepare(
        `UPDATE volunteer_applications SET status = 'assigned', reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
      ).run(actorUserId, now, now, applicationId);

      const teamName = input.teamName?.trim() || 'General Support Team';
      const roleNotes = input.roleNotes?.trim() || String(appRow.responsibilities ?? '');
      let assignId: number;
      if (existingAssignment) {
        assignId = existingAssignment.id;
        db.prepare(
          `UPDATE volunteer_assignments SET team_name = ?, role_notes = ?, assigned_by = ? WHERE id = ?`,
        ).run(teamName, roleNotes, actorUserId, assignId);
      } else {
        const assignRes = db
          .prepare(
            `INSERT INTO volunteer_assignments (
              opportunity_id, application_id, volunteer_id, user_id, team_name, role_notes, assigned_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            Number(appRow.opportunity_id),
            applicationId,
            Number(appRow.volunteer_id),
            Number(appRow.user_id),
            teamName,
            roleNotes,
            actorUserId,
            now,
          );
        assignId = Number(assignRes.lastInsertRowid);

        db.prepare(
          `INSERT INTO volunteer_attendance (
            assignment_id, opportunity_id, volunteer_id, user_id, attendance_status, review_status, updated_at
          ) VALUES (?, ?, ?, ?, 'scheduled', 'not_submitted', ?)`,
        ).run(
          assignId,
          Number(appRow.opportunity_id),
          Number(appRow.volunteer_id),
          Number(appRow.user_id),
          now,
        );
      }

      assignment = {
        id: assignId,
        opportunityId: Number(appRow.opportunity_id),
        applicationId,
        volunteerId: Number(appRow.volunteer_id),
        volunteerCode: String(appRow.volunteer_code),
        volunteerName: String(appRow.volunteer_name),
        userId: Number(appRow.user_id),
        teamName,
        roleNotes,
        opportunityTitle: String(appRow.opp_title),
        category: String(appRow.category),
        location: String(appRow.location),
        district: String(appRow.district),
        area: String(appRow.area ?? ''),
        eventDate: String(appRow.event_date),
        startTime: String(appRow.start_time),
        endTime: String(appRow.end_time),
        responsibilities: String(appRow.responsibilities ?? ''),
        coordinatorName: String(appRow.coordinator_name),
        coordinatorPhone: String(appRow.coordinator_phone),
        coordinatorEmail: String(appRow.coordinator_email ?? ''),
        opportunityStatus: String(appRow.opp_status) as OpportunityStatus,
        createdAt: now,
      };

      createNotification({
        userId: Number(appRow.user_id),
        category: 'volunteer',
        title: `New assignment: ${String(appRow.opp_title)}`,
        message: `Assigned to ${teamName} on ${String(appRow.event_date)} (${String(appRow.start_time)} - ${String(appRow.end_time)}) at ${String(appRow.location)}.`,
        linkPath: '/volunteers?tab=dashboard',
      });
    } else {
      db.prepare(
        `UPDATE volunteer_applications SET status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
      ).run(input.decision, actorUserId, now, now, applicationId);

      createNotification({
        userId: Number(appRow.user_id),
        category: 'volunteer',
        title:
          input.decision === 'approved'
            ? `Application approved: ${String(appRow.opp_title)}`
            : `Application not selected: ${String(appRow.opp_title)}`,
        message:
          input.decision === 'approved'
            ? `Your application for "${String(appRow.opp_title)}" was approved. A coordinator will assign your team shortly.`
            : `Your application for "${String(appRow.opp_title)}" was not selected for this shift.`,
        linkPath: '/volunteers?tab=dashboard',
      });
    }

    recordAuditLog(actorUserId, 'VOLUNTEER_APPLICATION_REVIEWED', 'volunteer_application', applicationId, {
      decision: input.decision,
      teamName: input.teamName ?? null,
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    application: {
      id: applicationId,
      opportunityId: Number(appRow.opportunity_id),
      opportunityTitle: String(appRow.opp_title),
      volunteerId: Number(appRow.volunteer_id),
      volunteerCode: String(appRow.volunteer_code),
      volunteerName: String(appRow.volunteer_name),
      userId: Number(appRow.user_id),
      message: String(appRow.message ?? ''),
      selectedShift: appRow.selected_shift ? String(appRow.selected_shift) : null,
      status: input.decision,
      reviewedBy: actorUserId,
      reviewedAt: now,
      createdAt: String(appRow.created_at),
      updatedAt: now,
    },
    assignment,
  };
}

export function recordVolunteerAttendanceAction(
  userId: number,
  assignmentId: number,
  input: {
    action: 'check_in' | 'check_out' | 'submit_hours';
    submittedHours?: number;
    completionReport?: string;
  },
): VolunteerAttendance {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT att.*, o.title as opp_title, o.event_date
       FROM volunteer_attendance att
       JOIN volunteer_opportunities o ON o.id = att.opportunity_id
       WHERE att.assignment_id = ?`,
    )
    .get(assignmentId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new VolunteerServiceError('NOT_FOUND', 'Attendance record for assignment not found.', 404);
  }
  if (Number(row.user_id) !== userId) {
    throw new VolunteerServiceError(
      'FORBIDDEN',
      'You can only record attendance for your own assignments.',
      403,
    );
  }

  const now = new Date().toISOString();
  let checkInAt = row.check_in_at ? String(row.check_in_at) : null;
  let checkOutAt = row.check_out_at ? String(row.check_out_at) : null;
  let submittedHours = Number(row.submitted_hours ?? 0);
  let completionReport = String(row.completion_report ?? '');
  let attendanceStatus = String(row.attendance_status) as AttendanceStatus;
  let reviewStatus = String(row.review_status) as HourReviewStatus;

  if (input.action === 'check_in') {
    checkInAt = now;
    attendanceStatus = 'checked_in';
  } else if (input.action === 'check_out') {
    if (!checkInAt) checkInAt = now;
    checkOutAt = now;
    attendanceStatus = 'checked_out';
    const computed = computeHoursBetween(checkInAt, checkOutAt);
    if (submittedHours === 0 && computed > 0) {
      submittedHours = computed;
    }
  } else if (input.action === 'submit_hours') {
    const hrs = Number(input.submittedHours ?? 0);
    if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 24) {
      throw new VolunteerServiceError(
        'INVALID_HOURS',
        'Please enter valid completed hours between 0.25 and 24.',
        400,
      );
    }
    submittedHours = Math.round(hrs * 100) / 100;
    completionReport = (input.completionReport ?? '').trim();
    if (!checkOutAt) checkOutAt = now;
    if (!checkInAt) checkInAt = now;
    attendanceStatus = 'checked_out';
    reviewStatus = 'pending_review';
  }

  db.prepare(
    `UPDATE volunteer_attendance SET
      check_in_at = ?, check_out_at = ?, submitted_hours = ?, completion_report = ?,
      attendance_status = ?, review_status = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    checkInAt,
    checkOutAt,
    submittedHours,
    completionReport,
    attendanceStatus,
    reviewStatus,
    now,
    Number(row.id),
  );

  return mapAttendance(
    db
      .prepare(
        `SELECT att.*, o.title as opp_title, o.event_date, vp.volunteer_code, vp.full_name as volunteer_name
         FROM volunteer_attendance att
         JOIN volunteer_opportunities o ON o.id = att.opportunity_id
         JOIN volunteer_profiles vp ON vp.id = att.volunteer_id
         WHERE att.id = ?`,
      )
      .get(Number(row.id)) as Record<string, unknown>,
  );
}

export function reviewAttendanceByCoordinator(
  actorUserId: number,
  attendanceId: number,
  input: {
    attendanceStatus?: AttendanceStatus;
    reviewDecision?: 'approved' | 'rejected';
    approvedHours?: number;
    note?: string;
  },
): VolunteerAttendance {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT att.*, o.title as opp_title
       FROM volunteer_attendance att
       JOIN volunteer_opportunities o ON o.id = att.opportunity_id
       WHERE att.id = ?`,
    )
    .get(attendanceId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new VolunteerServiceError('NOT_FOUND', 'Attendance record not found.', 404);
  }

  const hoursToApprove =
    input.approvedHours !== undefined
      ? Number(input.approvedHours)
      : Number(row.submitted_hours ?? 0);

  const check = validateHoursReview({
    reviewerUserId: actorUserId,
    volunteerUserId: Number(row.user_id),
    hours: hoursToApprove,
  });
  if (!check.allowed) {
    throw new VolunteerServiceError('REVIEW_FORBIDDEN', check.reason || 'Review denied.', 403);
  }

  const now = new Date().toISOString();
  const nextAttStatus = input.attendanceStatus || (input.reviewDecision === 'approved' ? 'present' : (String(row.attendance_status) as AttendanceStatus));
  const nextReviewStatus: HourReviewStatus =
    input.reviewDecision || (String(row.review_status) as HourReviewStatus);
  const finalApprovedHours =
    nextReviewStatus === 'approved' ? Math.round(hoursToApprove * 100) / 100 : 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE volunteer_attendance SET
        attendance_status = ?, review_status = ?, approved_hours = ?,
        reviewed_by = ?, review_note = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      nextAttStatus,
      nextReviewStatus,
      finalApprovedHours,
      actorUserId,
      (input.note ?? '').trim(),
      now,
      now,
      attendanceId,
    );

    db.prepare(
      `INSERT INTO volunteer_hour_reviews (attendance_id, reviewer_user_id, decision, approved_hours, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      attendanceId,
      actorUserId,
      input.reviewDecision ?? nextAttStatus,
      finalApprovedHours,
      (input.note ?? '').trim(),
      now,
    );

    if (input.reviewDecision) {
      createNotification({
        userId: Number(row.user_id),
        category: 'volunteer',
        title:
          input.reviewDecision === 'approved'
            ? `Volunteering hours approved (${finalApprovedHours}h)`
            : `Volunteering hours review update`,
        message:
          input.reviewDecision === 'approved'
            ? `${finalApprovedHours} hours approved for "${String(row.opp_title)}".`
            : `Your submitted hours for "${String(row.opp_title)}" were not approved.${input.note ? ` Note: ${input.note}` : ''}`,
        linkPath: '/volunteers?tab=dashboard',
      });
    }

    recordAuditLog(actorUserId, 'VOLUNTEER_ATTENDANCE_REVIEWED', 'volunteer_attendance', attendanceId, {
      attendanceStatus: nextAttStatus,
      reviewStatus: nextReviewStatus,
      approvedHours: finalApprovedHours,
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return mapAttendance(
    db
      .prepare(
        `SELECT att.*, o.title as opp_title, o.event_date, vp.volunteer_code, vp.full_name as volunteer_name
         FROM volunteer_attendance att
         JOIN volunteer_opportunities o ON o.id = att.opportunity_id
         JOIN volunteer_profiles vp ON vp.id = att.volunteer_id
         WHERE att.id = ?`,
      )
      .get(attendanceId) as Record<string, unknown>,
  );
}

function mapAttendance(r: Record<string, unknown>): VolunteerAttendance {
  return {
    id: Number(r.id),
    assignmentId: Number(r.assignment_id),
    opportunityId: Number(r.opportunity_id),
    opportunityTitle: r.opp_title ? String(r.opp_title) : undefined,
    eventDate: r.event_date ? String(r.event_date) : undefined,
    volunteerId: Number(r.volunteer_id),
    volunteerCode: r.volunteer_code ? String(r.volunteer_code) : undefined,
    volunteerName: r.volunteer_name ? String(r.volunteer_name) : undefined,
    userId: Number(r.user_id),
    checkInAt: r.check_in_at ? String(r.check_in_at) : null,
    checkOutAt: r.check_out_at ? String(r.check_out_at) : null,
    submittedHours: Number(r.submitted_hours ?? 0),
    approvedHours: Number(r.approved_hours ?? 0),
    completionReport: String(r.completion_report ?? ''),
    attendanceStatus: String(r.attendance_status) as AttendanceStatus,
    reviewStatus: String(r.review_status) as HourReviewStatus,
    reviewedBy: r.reviewed_by ? Number(r.reviewed_by) : null,
    reviewNote: r.review_note ? String(r.review_note) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    updatedAt: String(r.updated_at),
  };
}

export function getVolunteerDashboard(userId: number) {
  const db = getDb();
  const profile = getVolunteerProfileByUserId(userId);
  if (!profile) {
    return {
      profile: null,
      stats: {
        totalApplications: 0,
        pendingApplications: 0,
        upcomingAssignments: 0,
        completedActivities: 0,
        approvedHours: 0,
      },
      applications: [] as VolunteerApplication[],
      assignments: [] as VolunteerAssignment[],
      attendance: [] as VolunteerAttendance[],
      history: [] as VolunteerAttendance[],
    };
  }

  const appRows = db
    .prepare(
      `SELECT ap.*, o.title as opp_title, o.event_date, o.district, o.location
       FROM volunteer_applications ap
       JOIN volunteer_opportunities o ON o.id = ap.opportunity_id
       WHERE ap.user_id = ?
       ORDER BY ap.id DESC`,
    )
    .all(userId) as Record<string, unknown>[];

  const applications: VolunteerApplication[] = appRows.map((r) => ({
    id: Number(r.id),
    opportunityId: Number(r.opportunity_id),
    opportunityTitle: String(r.opp_title),
    eventDate: String(r.event_date),
    district: String(r.district),
    location: String(r.location),
    volunteerId: Number(r.volunteer_id),
    volunteerCode: profile.volunteerCode,
    volunteerName: profile.fullName,
    userId: Number(r.user_id),
    message: String(r.message ?? ''),
    selectedShift: r.selected_shift ? String(r.selected_shift) : null,
    status: String(r.status) as ApplicationStatus,
    reviewedBy: r.reviewed_by ? Number(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));

  const attRows = db
    .prepare(
      `SELECT att.*, o.title as opp_title, o.event_date, vp.volunteer_code, vp.full_name as volunteer_name
       FROM volunteer_attendance att
       JOIN volunteer_opportunities o ON o.id = att.opportunity_id
       JOIN volunteer_profiles vp ON vp.id = att.volunteer_id
       WHERE att.user_id = ?
       ORDER BY o.event_date DESC, att.id DESC`,
    )
    .all(userId) as Record<string, unknown>[];
  const attendance = attRows.map(mapAttendance);
  const attByAssignment = new Map<number, VolunteerAttendance>();
  for (const a of attendance) attByAssignment.set(a.assignmentId, a);

  const assignRows = db
    .prepare(
      `SELECT a.*, o.title as opp_title, o.category, o.location, o.district, o.area,
              o.event_date, o.start_time, o.end_time, o.responsibilities,
              o.coordinator_name, o.coordinator_phone, o.coordinator_email, o.status as opp_status
       FROM volunteer_assignments a
       JOIN volunteer_opportunities o ON o.id = a.opportunity_id
       WHERE a.user_id = ?
       ORDER BY o.event_date ASC, a.id DESC`,
    )
    .all(userId) as Record<string, unknown>[];

  const assignments: VolunteerAssignment[] = assignRows.map((r) => ({
    id: Number(r.id),
    opportunityId: Number(r.opportunity_id),
    applicationId: Number(r.application_id),
    volunteerId: Number(r.volunteer_id),
    volunteerCode: profile.volunteerCode,
    volunteerName: profile.fullName,
    userId: Number(r.user_id),
    teamName: String(r.team_name),
    roleNotes: String(r.role_notes ?? ''),
    opportunityTitle: String(r.opp_title),
    category: String(r.category),
    location: String(r.location),
    district: String(r.district),
    area: String(r.area ?? ''),
    eventDate: String(r.event_date),
    startTime: String(r.start_time),
    endTime: String(r.end_time),
    responsibilities: String(r.responsibilities ?? ''),
    coordinatorName: String(r.coordinator_name),
    coordinatorPhone: String(r.coordinator_phone),
    coordinatorEmail: String(r.coordinator_email ?? ''),
    opportunityStatus: String(r.opp_status) as OpportunityStatus,
    attendance: attByAssignment.get(Number(r.id)) ?? null,
    createdAt: String(r.created_at),
  }));

  const history = attendance.filter((a) => a.reviewStatus === 'approved');
  const approvedHours = Math.round(history.reduce((s, a) => s + a.approvedHours, 0) * 100) / 100;
  const upcomingAssignments = assignments.filter(
    (a) => a.opportunityStatus !== 'cancelled' && a.attendance?.reviewStatus !== 'approved',
  ).length;

  return {
    profile,
    stats: {
      totalApplications: applications.length,
      pendingApplications: applications.filter((a) => a.status === 'pending').length,
      upcomingAssignments,
      completedActivities: history.length,
      approvedHours,
    },
    applications,
    assignments,
    attendance,
    history,
  };
}

export function getVolunteerAdminOverview(filters: {
  search?: string;
  district?: string;
  skill?: string;
  page?: number;
  limit?: number;
}) {
  const db = getDb();

  // Dynamic statistics computed strictly from real database records
  const volCounts = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as verified,
         SUM(CASE WHEN status = 'pending_verification' THEN 1 ELSE 0 END) as pending
       FROM volunteer_profiles`,
    )
    .get() as { total: number; verified: number | null; pending: number | null };

  const oppStats = db
    .prepare(
      `SELECT COUNT(*) as active FROM volunteer_opportunities WHERE status = 'published'`,
    )
    .get() as { active: number };

  const appStats = db
    .prepare(`SELECT COUNT(*) as total FROM volunteer_applications WHERE status != 'withdrawn'`)
    .get() as { total: number };

  const attStats = db
    .prepare(
      `SELECT
         SUM(CASE WHEN review_status = 'approved' THEN 1 ELSE 0 END) as completed,
         COALESCE(SUM(CASE WHEN review_status = 'approved' THEN approved_hours ELSE 0 END), 0) as hours
       FROM volunteer_attendance`,
    )
    .get() as { completed: number | null; hours: number | null };

  const where: string[] = [];
  const args: (string | number)[] = [];
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    where.push(`(LOWER(full_name) LIKE ? OR LOWER(volunteer_code) LIKE ? OR LOWER(email) LIKE ?)`);
    args.push(q, q, q);
  }
  if (filters.district?.trim()) {
    where.push(`LOWER(district) LIKE ?`);
    args.push(`%${filters.district.trim().toLowerCase()}%`);
  }
  if (filters.skill?.trim()) {
    where.push(`LOWER(skills) LIKE ?`);
    args.push(`%${filters.skill.trim().toLowerCase()}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const safeLimit = Math.min(50, Math.max(1, filters.limit ?? 20));
  const safePage = Math.max(1, filters.page ?? 1);
  const offset = (safePage - 1) * safeLimit;

  const volRows = db
    .prepare(`SELECT * FROM volunteer_profiles ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, safeLimit, offset) as Record<string, unknown>[];

  const { opportunities } = listOpportunities({
    includeAllStatuses: true,
    includeCoordinatorContact: true,
    limit: 50,
  });

  const applicationRows = db
    .prepare(
      `SELECT ap.*, o.title as opp_title, o.event_date, o.district, o.location,
              vp.volunteer_code, vp.full_name as volunteer_name, vp.district as volunteer_district, vp.skills as volunteer_skills
       FROM volunteer_applications ap
       JOIN volunteer_opportunities o ON o.id = ap.opportunity_id
       JOIN volunteer_profiles vp ON vp.id = ap.volunteer_id
       ORDER BY ap.id DESC
       LIMIT 60`,
    )
    .all() as Record<string, unknown>[];

  const applications: VolunteerApplication[] = applicationRows.map((r) => ({
    id: Number(r.id),
    opportunityId: Number(r.opportunity_id),
    opportunityTitle: String(r.opp_title),
    eventDate: String(r.event_date),
    district: String(r.district),
    location: String(r.location),
    volunteerId: Number(r.volunteer_id),
    volunteerCode: String(r.volunteer_code),
    volunteerName: String(r.volunteer_name),
    volunteerDistrict: String(r.volunteer_district),
    volunteerSkills: String(r.volunteer_skills ?? ''),
    userId: Number(r.user_id),
    message: String(r.message ?? ''),
    selectedShift: r.selected_shift ? String(r.selected_shift) : null,
    status: String(r.status) as ApplicationStatus,
    reviewedBy: r.reviewed_by ? Number(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));

  const attendanceRows = db
    .prepare(
      `SELECT att.*, o.title as opp_title, o.event_date, vp.volunteer_code, vp.full_name as volunteer_name
       FROM volunteer_attendance att
       JOIN volunteer_opportunities o ON o.id = att.opportunity_id
       JOIN volunteer_profiles vp ON vp.id = att.volunteer_id
       ORDER BY att.updated_at DESC
       LIMIT 60`,
    )
    .all() as Record<string, unknown>[];

  return {
    stats: {
      totalVolunteers: Number(volCounts.total ?? 0),
      verifiedVolunteers: Number(volCounts.verified ?? 0),
      pendingRegistrations: Number(volCounts.pending ?? 0),
      activeOpportunities: Number(oppStats.active ?? 0),
      totalApplications: Number(appStats.total ?? 0),
      completedActivities: Number(attStats.completed ?? 0),
      totalApprovedHours: Math.round(Number(attStats.hours ?? 0) * 100) / 100,
    },
    volunteers: volRows.map(mapVolunteerProfile),
    opportunities,
    applications,
    attendance: attendanceRows.map(mapAttendance),
  };
}

export function exportVolunteersCsv(): string {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT vp.volunteer_code, vp.full_name, vp.email, vp.phone, vp.district, vp.working_area,
              vp.skills, vp.status,
              COALESCE((SELECT SUM(approved_hours) FROM volunteer_attendance att WHERE att.volunteer_id = vp.id AND att.review_status = 'approved'), 0) as approved_hours
       FROM volunteer_profiles vp
       ORDER BY vp.id ASC`,
    )
    .all() as Record<string, unknown>[];

  const header = [
    'Volunteer ID',
    'Full Name',
    'Email',
    'Phone',
    'District',
    'Working Area',
    'Skills',
    'Status',
    'Approved Hours',
  ].join(',');

  const lines = rows.map((r) =>
    [
      r.volunteer_code,
      r.full_name,
      r.email,
      r.phone,
      r.district,
      r.working_area,
      r.skills,
      r.status,
      r.approved_hours,
    ]
      .map(sanitizeCsvCell)
      .join(','),
  );
  return [header, ...lines].join('\n');
}
