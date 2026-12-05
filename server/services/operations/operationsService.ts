import crypto from 'node:crypto';
import { getDb } from '../../db/sqlite/client';
import { logAuditEvent } from '../auth/auditService';
import { createNotification } from './notificationService';
import { CapabilityRole, UserRole } from '../../../src/domain/types';
import { computeHoursBetween } from '../../../src/domain/volunteer';
import { isSafeWebUrl } from '../../lib/validation';

export class OperationsServiceError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

// ============================================================================
// 1. VOLUNTEER CATEGORIES (Admin-Managed)
// ============================================================================

export function listVolunteerCategories(includeInactive = false) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, name, name_bn, description, is_active, sort_order, created_at
       FROM volunteer_categories
       ${includeInactive ? '' : 'WHERE is_active = 1'}
       ORDER BY sort_order ASC, id ASC`,
    )
    .all() as Record<string, unknown>[];

  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    nameBn: String(r.name_bn || ''),
    description: String(r.description || ''),
    isActive: Boolean(r.is_active),
    sortOrder: Number(r.sort_order || 0),
    createdAt: String(r.created_at),
  }));
}

export function createVolunteerCategory(
  actorUserId: number,
  input: { name?: string; nameBn?: string; description?: string },
) {
  const name = String(input.name ?? '').trim();
  if (name.length < 2 || name.length > 80) {
    throw new OperationsServiceError('INVALID_NAME', 'Category name must be between 2 and 80 characters.', 400);
  }
  const db = getDb();
  const dup = db.prepare(`SELECT id FROM volunteer_categories WHERE LOWER(name) = LOWER(?)`).get(name);
  if (dup) {
    throw new OperationsServiceError('DUPLICATE_CATEGORY', 'A volunteer category with this name already exists.', 409);
  }
  const maxOrder = (
    db.prepare(`SELECT COALESCE(MAX(sort_order), 0) as m FROM volunteer_categories`).get() as { m: number }
  ).m;
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO volunteer_categories (name, name_bn, description, is_active, sort_order, created_at)
       VALUES (?, ?, ?, 1, ?, ?)`,
    )
    .run(name, String(input.nameBn ?? '').trim(), String(input.description ?? '').trim(), maxOrder + 1, now);

  logAuditEvent({
    actorUserId,
    action: 'VOLUNTEER_CATEGORY_CREATED',
    entityType: 'volunteer_category',
    entityId: Number(res.lastInsertRowid),
    details: { name },
  });

  return listVolunteerCategories(true).find((c) => c.id === Number(res.lastInsertRowid));
}

export function toggleVolunteerCategory(actorUserId: number, id: number, isActive: boolean) {
  const db = getDb();
  const existing = db.prepare(`SELECT id, name FROM volunteer_categories WHERE id = ?`).get(id) as
    | { id: number; name: string }
    | undefined;
  if (!existing) {
    throw new OperationsServiceError('NOT_FOUND', 'Volunteer category not found.', 404);
  }
  db.prepare(`UPDATE volunteer_categories SET is_active = ? WHERE id = ?`).run(isActive ? 1 : 0, id);
  logAuditEvent({
    actorUserId,
    action: isActive ? 'VOLUNTEER_CATEGORY_ACTIVATED' : 'VOLUNTEER_CATEGORY_DEACTIVATED',
    entityType: 'volunteer_category',
    entityId: id,
    details: { name: existing.name },
  });
  return listVolunteerCategories(true).find((c) => c.id === id);
}

// ============================================================================
// 2. VOLUNTEER TEAMS & TEAM MEMBERS
// ============================================================================

export function listVolunteerTeams() {
  const db = getDb();
  const teams = db
    .prepare(
      `SELECT t.*, lv.full_name as leader_name, lv.volunteer_code as leader_code, u.name as coordinator_name
       FROM volunteer_teams t
       LEFT JOIN volunteer_profiles lv ON lv.id = t.leader_volunteer_id
       LEFT JOIN users u ON u.id = t.coordinator_user_id
       ORDER BY t.id DESC`,
    )
    .all() as Record<string, unknown>[];

  const membersStmt = db.prepare(
    `SELECT tm.id, tm.team_id, tm.volunteer_id, tm.role_title, tm.joined_at,
            vp.volunteer_code, vp.full_name, vp.district, vp.status
     FROM volunteer_team_members tm
     JOIN volunteer_profiles vp ON vp.id = tm.volunteer_id
     WHERE tm.team_id = ?
     ORDER BY tm.id ASC`,
  );

  return teams.map((t) => {
    const members = membersStmt.all(Number(t.id)) as Record<string, unknown>[];
    return {
      id: Number(t.id),
      name: String(t.name),
      description: String(t.description || ''),
      objective: String(t.objective || ''),
      leaderVolunteerId: t.leader_volunteer_id ? Number(t.leader_volunteer_id) : null,
      leaderName: t.leader_name ? String(t.leader_name) : null,
      leaderCode: t.leader_code ? String(t.leader_code) : null,
      coordinatorName: t.coordinator_name ? String(t.coordinator_name) : null,
      isActive: Boolean(t.is_active),
      createdAt: String(t.created_at),
      members: members.map((m) => ({
        id: Number(m.id),
        volunteerId: Number(m.volunteer_id),
        volunteerCode: String(m.volunteer_code),
        fullName: String(m.full_name),
        district: String(m.district),
        roleTitle: String(m.role_title),
        status: String(m.status),
        joinedAt: String(m.joined_at),
      })),
    };
  });
}

export function createVolunteerTeam(
  actorUserId: number,
  input: { name?: string; description?: string; objective?: string; leaderVolunteerId?: number | null },
) {
  const name = String(input.name ?? '').trim();
  if (name.length < 3) {
    throw new OperationsServiceError('INVALID_NAME', 'Team name must be at least 3 characters.', 400);
  }
  const db = getDb();
  const dup = db.prepare(`SELECT id FROM volunteer_teams WHERE LOWER(name) = LOWER(?)`).get(name);
  if (dup) {
    throw new OperationsServiceError('DUPLICATE_TEAM', 'A volunteer team with this name already exists.', 409);
  }
  const now = new Date().toISOString();
  const leaderId = input.leaderVolunteerId ? Number(input.leaderVolunteerId) : null;
  const res = db
    .prepare(
      `INSERT INTO volunteer_teams (name, description, objective, leader_volunteer_id, coordinator_user_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(name, String(input.description ?? '').trim(), String(input.objective ?? '').trim(), leaderId, actorUserId, now, now);

  const teamId = Number(res.lastInsertRowid);
  if (leaderId) {
    db.prepare(
      `INSERT OR IGNORE INTO volunteer_team_members (team_id, volunteer_id, role_title, joined_at)
       VALUES (?, ?, 'Team Leader', ?)`,
    ).run(teamId, leaderId, now);
  }

  logAuditEvent({
    actorUserId,
    action: 'VOLUNTEER_TEAM_CREATED',
    entityType: 'volunteer_team',
    entityId: teamId,
    details: { name, leaderId },
  });

  return listVolunteerTeams().find((t) => t.id === teamId);
}

export function addMemberToVolunteerTeam(
  actorUserId: number,
  teamId: number,
  volunteerId: number,
  roleTitle = 'Member',
) {
  const db = getDb();
  const team = db.prepare(`SELECT id, name FROM volunteer_teams WHERE id = ?`).get(teamId) as
    | { id: number; name: string }
    | undefined;
  if (!team) throw new OperationsServiceError('NOT_FOUND', 'Volunteer team not found.', 404);

  const vol = db.prepare(`SELECT id, user_id, status FROM volunteer_profiles WHERE id = ?`).get(volunteerId) as
    | { id: number; user_id: number; status: string }
    | undefined;
  if (!vol) throw new OperationsServiceError('NOT_FOUND', 'Volunteer profile not found.', 404);
  if (vol.status !== 'approved') {
    throw new OperationsServiceError('VOLUNTEER_NOT_APPROVED', 'Only approved volunteers can join operational teams.', 400);
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO volunteer_team_members (team_id, volunteer_id, role_title, joined_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(team_id, volunteer_id) DO UPDATE SET role_title = excluded.role_title`,
  ).run(teamId, volunteerId, roleTitle.trim() || 'Member', now);

  createNotification({
    userId: vol.user_id,
    category: 'volunteer',
    title: `Added to ${team.name}`,
    message: `You have been assigned to "${team.name}" as ${roleTitle.trim() || 'Member'}.`,
    linkPath: '/volunteers?tab=dashboard',
  });

  logAuditEvent({
    actorUserId,
    action: 'VOLUNTEER_TEAM_MEMBER_ADDED',
    entityType: 'volunteer_team',
    entityId: teamId,
    details: { volunteerId, roleTitle },
  });

  return listVolunteerTeams().find((t) => t.id === teamId);
}

export function removeMemberFromVolunteerTeam(actorUserId: number, teamId: number, volunteerId: number) {
  const db = getDb();
  db.prepare(`DELETE FROM volunteer_team_members WHERE team_id = ? AND volunteer_id = ?`).run(teamId, volunteerId);
  logAuditEvent({
    actorUserId,
    action: 'VOLUNTEER_TEAM_MEMBER_REMOVED',
    entityType: 'volunteer_team',
    entityId: teamId,
    details: { volunteerId },
  });
  return listVolunteerTeams().find((t) => t.id === teamId);
}

// ============================================================================
// 3. QR ATTENDANCE TOKENS (Time-Limited Secure Check-In / Check-Out)
// ============================================================================

export function generateAttendanceQrToken(
  coordinatorUserId: number,
  opportunityId: number,
  actionType: 'check_in' | 'check_out' = 'check_in',
  ttlMinutes = 120,
) {
  const db = getDb();
  const opp = db.prepare(`SELECT id, title, status FROM volunteer_opportunities WHERE id = ?`).get(opportunityId) as
    | { id: number; title: string; status: string }
    | undefined;
  if (!opp) {
    throw new OperationsServiceError('NOT_FOUND', 'Volunteer opportunity not found.', 404);
  }
  const safeTtl = Math.min(Math.max(5, Number(ttlMinutes) || 120), 1440);
  const tokenCode = `QR-${opportunityId}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + safeTtl * 60 * 1000).toISOString();

  // Deactivate older tokens for the same opportunity + action type to prevent replay
  db.prepare(
    `UPDATE volunteer_attendance_tokens SET is_active = 0 WHERE opportunity_id = ? AND action_type = ?`,
  ).run(opportunityId, actionType);

  const res = db
    .prepare(
      `INSERT INTO volunteer_attendance_tokens (opportunity_id, token_code, action_type, expires_at, created_by, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    )
    .run(opportunityId, tokenCode, actionType, expiresAt, coordinatorUserId, now.toISOString());

  logAuditEvent({
    actorUserId: coordinatorUserId,
    action: 'ATTENDANCE_QR_GENERATED',
    entityType: 'volunteer_opportunity',
    entityId: opportunityId,
    details: { tokenId: Number(res.lastInsertRowid), actionType, expiresAt },
  });

  return {
    id: Number(res.lastInsertRowid),
    opportunityId,
    opportunityTitle: opp.title,
    tokenCode,
    actionType,
    expiresAt,
    createdAt: now.toISOString(),
  };
}

export function listActiveAttendanceTokens() {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT t.*, opp.title as opportunity_title
       FROM volunteer_attendance_tokens t
       JOIN volunteer_opportunities opp ON opp.id = t.opportunity_id
       WHERE t.is_active = 1 AND t.expires_at > ?
       ORDER BY t.id DESC`,
    )
    .all(nowIso) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: Number(r.id),
    opportunityId: Number(r.opportunity_id),
    opportunityTitle: String(r.opportunity_title),
    tokenCode: String(r.token_code),
    actionType: String(r.action_type) as 'check_in' | 'check_out',
    expiresAt: String(r.expires_at),
    createdAt: String(r.created_at),
  }));
}

export function redeemAttendanceQrToken(volunteerUserId: number, rawCode: string) {
  const tokenCode = String(rawCode ?? '').trim().toUpperCase();
  if (!tokenCode) {
    throw new OperationsServiceError('INVALID_QR', 'Please enter or scan a valid event QR code.', 400);
  }

  const db = getDb();
  const token = db
    .prepare(`SELECT * FROM volunteer_attendance_tokens WHERE token_code = ?`)
    .get(tokenCode) as Record<string, unknown> | undefined;

  if (!token || !Boolean(token.is_active)) {
    throw new OperationsServiceError('INVALID_QR', 'This attendance QR code is invalid or has been replaced.', 400);
  }
  if (new Date(String(token.expires_at)).getTime() <= Date.now()) {
    throw new OperationsServiceError('EXPIRED_QR', 'This attendance QR code has expired. Request a fresh QR code from the event coordinator.', 400);
  }

  const oppId = Number(token.opportunity_id);
  const actionType = String(token.action_type) as 'check_in' | 'check_out';

  const assignment = db
    .prepare(
      `SELECT va.id as assignment_id, va.volunteer_id, vp.status as vol_status, opp.title as opp_title
       FROM volunteer_assignments va
       JOIN volunteer_profiles vp ON vp.id = va.volunteer_id
       JOIN volunteer_opportunities opp ON opp.id = va.opportunity_id
       WHERE va.user_id = ? AND va.opportunity_id = ?`,
    )
    .get(volunteerUserId, oppId) as
    | { assignment_id: number; volunteer_id: number; vol_status: string; opp_title: string }
    | undefined;

  if (!assignment) {
    throw new OperationsServiceError(
      'NOT_ASSIGNED',
      'You are not assigned to this volunteer event. Only assigned volunteers can redeem this QR code.',
      403,
    );
  }
  if (assignment.vol_status !== 'approved') {
    throw new OperationsServiceError('VOLUNTEER_NOT_APPROVED', 'Your volunteer profile must be approved to record attendance.', 403);
  }

  const nowIso = new Date().toISOString();
  let att = db
    .prepare(`SELECT * FROM volunteer_attendance WHERE assignment_id = ?`)
    .get(assignment.assignment_id) as Record<string, unknown> | undefined;

  if (!att) {
    db.prepare(
      `INSERT INTO volunteer_attendance (
        assignment_id, opportunity_id, volunteer_id, user_id, attendance_status, review_status, updated_at
      ) VALUES (?, ?, ?, ?, 'scheduled', 'not_submitted', ?)`,
    ).run(assignment.assignment_id, oppId, assignment.volunteer_id, volunteerUserId, nowIso);
    att = db
      .prepare(`SELECT * FROM volunteer_attendance WHERE assignment_id = ?`)
      .get(assignment.assignment_id) as Record<string, unknown>;
  }

  if (actionType === 'check_in') {
    if (att.check_in_at) {
      throw new OperationsServiceError('ALREADY_CHECKED_IN', 'You have already checked in for this event.', 409);
    }
    db.prepare(
      `UPDATE volunteer_attendance SET check_in_at = ?, attendance_status = 'checked_in', updated_at = ? WHERE id = ?`,
    ).run(nowIso, nowIso, Number(att.id));
  } else {
    if (!att.check_in_at) {
      throw new OperationsServiceError('NOT_CHECKED_IN', 'Please check in first before checking out.', 400);
    }
    if (att.check_out_at) {
      throw new OperationsServiceError('ALREADY_CHECKED_OUT', 'You have already checked out of this event.', 409);
    }
    const hrs = Math.max(0.5, computeHoursBetween(String(att.check_in_at), nowIso));
    // Never auto-approve hours: coordinator review is strictly required
    db.prepare(
      `UPDATE volunteer_attendance
       SET check_out_at = ?, submitted_hours = ?, attendance_status = 'completed', review_status = 'pending_review', updated_at = ?
       WHERE id = ?`,
    ).run(nowIso, hrs, nowIso, Number(att.id));
  }

  logAuditEvent({
    actorUserId: volunteerUserId,
    action: actionType === 'check_in' ? 'VOLUNTEER_QR_CHECK_IN' : 'VOLUNTEER_QR_CHECK_OUT',
    entityType: 'volunteer_attendance',
    entityId: Number(att.id),
    details: { opportunityId: oppId, tokenCode },
  });

  const updated = db.prepare(`SELECT * FROM volunteer_attendance WHERE id = ?`).get(Number(att.id)) as Record<string, unknown>;
  return {
    id: Number(updated.id),
    opportunityTitle: assignment.opp_title,
    actionType,
    checkInAt: updated.check_in_at ? String(updated.check_in_at) : null,
    checkOutAt: updated.check_out_at ? String(updated.check_out_at) : null,
    submittedHours: Number(updated.submitted_hours || 0),
    attendanceStatus: String(updated.attendance_status),
    reviewStatus: String(updated.review_status),
  };
}

// ============================================================================
// 4. VERIFIED VOLUNTEER CERTIFICATES
// ============================================================================

export function listVolunteerCertificates(volunteerId?: number) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT vc.*, vp.volunteer_code, vp.full_name, vp.district, u.name as issuer_name
       FROM volunteer_certificates vc
       JOIN volunteer_profiles vp ON vp.id = vc.volunteer_id
       LEFT JOIN users u ON u.id = vc.issued_by
       ${volunteerId ? 'WHERE vc.volunteer_id = ?' : ''}
       ORDER BY vc.id DESC`,
    )
    .all(...(volunteerId ? [volunteerId] : [])) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: Number(r.id),
    certificateCode: String(r.certificate_code),
    volunteerId: Number(r.volunteer_id),
    volunteerCode: String(r.volunteer_code),
    volunteerName: String(r.full_name),
    district: String(r.district),
    opportunityId: r.opportunity_id ? Number(r.opportunity_id) : null,
    certificateType: String(r.certificate_type),
    title: String(r.title),
    verifiedHours: Number(r.verified_hours || 0),
    issuerName: String(r.issuer_name || 'Coordinator'),
    issuedAt: String(r.issued_at),
    status: String(r.status),
  }));
}

export function issueVolunteerCertificate(
  coordinatorUserId: number,
  input: {
    volunteerId?: number;
    opportunityId?: number | null;
    certificateType?: string;
    title?: string;
  },
) {
  const volunteerId = Number(input.volunteerId);
  if (!Number.isFinite(volunteerId) || volunteerId <= 0) {
    throw new OperationsServiceError('INVALID_VOLUNTEER', 'Valid volunteer ID is required.', 400);
  }
  const db = getDb();
  const vol = db
    .prepare(`SELECT id, user_id, volunteer_code, full_name, status FROM volunteer_profiles WHERE id = ?`)
    .get(volunteerId) as
    | { id: number; user_id: number; volunteer_code: string; full_name: string; status: string }
    | undefined;

  if (!vol) {
    throw new OperationsServiceError('NOT_FOUND', 'Volunteer profile not found.', 404);
  }
  if (vol.user_id === coordinatorUserId) {
    throw new OperationsServiceError('SELF_ISSUE_FORBIDDEN', 'Coordinators cannot issue certificates to themselves.', 403);
  }

  // Strictly enforce verified hours only — NEVER issue certificates from unverified hours!
  const oppId = input.opportunityId ? Number(input.opportunityId) : null;
  const verifiedHoursRow = oppId
    ? (db
        .prepare(
          `SELECT COALESCE(SUM(approved_hours), 0) as hrs FROM volunteer_attendance
           WHERE volunteer_id = ? AND opportunity_id = ? AND review_status = 'approved'`,
        )
        .get(volunteerId, oppId) as { hrs: number })
    : (db
        .prepare(
          `SELECT COALESCE(SUM(approved_hours), 0) as hrs FROM volunteer_attendance
           WHERE volunteer_id = ? AND review_status = 'approved'`,
        )
        .get(volunteerId) as { hrs: number });

  const verifiedHours = Math.round(Number(verifiedHoursRow.hrs || 0) * 100) / 100;
  if (verifiedHours <= 0) {
    throw new OperationsServiceError(
      'NO_VERIFIED_HOURS',
      'Cannot issue a certificate without coordinator-verified volunteer service hours.',
      400,
    );
  }

  const year = new Date().getUTCFullYear();
  const seq =
    ((db.prepare(`SELECT COUNT(*) as cnt FROM volunteer_certificates`).get() as { cnt: number }).cnt || 0) + 1001;
  const certCode = `CERT-${year}-${seq}`;
  const certType = String(input.certificateType || 'Volunteer Participation Certificate').trim();
  const title = String(input.title || 'Verified Humanitarian Volunteer Service').trim();
  const now = new Date().toISOString();

  const res = db
    .prepare(
      `INSERT INTO volunteer_certificates (
        certificate_code, volunteer_id, opportunity_id, certificate_type, title, verified_hours, issued_by, issued_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
    )
    .run(certCode, volunteerId, oppId, certType, title, verifiedHours, coordinatorUserId, now);

  createNotification({
    userId: vol.user_id,
    category: 'volunteer',
    title: `Certificate Issued (${certCode})`,
    message: `Your verified ${certType} (${verifiedHours} hrs) is now ready to download in your Volunteer Dashboard.`,
    linkPath: '/volunteers?tab=dashboard',
  });

  logAuditEvent({
    actorUserId: coordinatorUserId,
    action: 'VOLUNTEER_CERTIFICATE_ISSUED',
    entityType: 'volunteer_certificate',
    entityId: Number(res.lastInsertRowid),
    details: { certCode, volunteerId, verifiedHours },
  });

  return listVolunteerCertificates(volunteerId).find((c) => c.id === Number(res.lastInsertRowid));
}

// ============================================================================
// 5. PUBLIC PRIVACY-SAFE VERIFICATION (Volunteer IDs, Certificates & Requests)
// ============================================================================

export function verifyPublicCode(rawCode: string) {
  const code = String(rawCode ?? '').trim().toUpperCase();
  if (!code || code.length > 40) return null;
  const db = getDb();

  if (code.startsWith('CERT-')) {
    const cert = db
      .prepare(
        `SELECT vc.certificate_code, vc.certificate_type, vc.title, vc.verified_hours, vc.issued_at, vc.status,
                vp.volunteer_code, vp.full_name, vp.district
         FROM volunteer_certificates vc
         JOIN volunteer_profiles vp ON vp.id = vc.volunteer_id
         WHERE UPPER(vc.certificate_code) = ?`,
      )
      .get(code) as Record<string, unknown> | undefined;

    if (!cert) return null;
    return {
      kind: 'certificate' as const,
      verified: cert.status === 'active',
      code: String(cert.certificate_code),
      holderName: String(cert.full_name),
      volunteerCode: String(cert.volunteer_code),
      district: String(cert.district),
      certificateType: String(cert.certificate_type),
      title: String(cert.title),
      verifiedHours: Number(cert.verified_hours || 0),
      issuedAt: String(cert.issued_at),
      status: String(cert.status),
    };
  }

  if (code.startsWith('VOL-')) {
    const vol = db
      .prepare(
        `SELECT vp.volunteer_code, vp.full_name, vp.district, vp.status, vp.verified_at, vp.created_at,
                COALESCE((SELECT SUM(approved_hours) FROM volunteer_attendance att WHERE att.volunteer_id = vp.id AND att.review_status = 'approved'), 0) as approved_hours
         FROM volunteer_profiles vp
         WHERE UPPER(vp.volunteer_code) = ?`,
      )
      .get(code) as Record<string, unknown> | undefined;

    if (!vol) return null;
    return {
      kind: 'volunteer' as const,
      verified: vol.status === 'approved',
      code: String(vol.volunteer_code),
      holderName: String(vol.full_name),
      district: String(vol.district),
      status: String(vol.status),
      verifiedHours: Number(vol.approved_hours || 0),
      issuedAt: String(vol.verified_at || vol.created_at),
    };
  }

  if (code.startsWith('BR-')) {
    // Public request tracker — strictly omits patient name, requester phone, and medical files!
    const req = db
      .prepare(
        `SELECT request_code, blood_group, units_needed, units_confirmed, hospital_name, district,
                required_date, required_time, urgency, status, updated_at
         FROM blood_requests
         WHERE UPPER(request_code) = ?`,
      )
      .get(code) as Record<string, unknown> | undefined;

    if (!req) return null;
    return {
      kind: 'blood_request' as const,
      verified: !['pending_review', 'rejected'].includes(String(req.status)),
      code: String(req.request_code),
      bloodGroup: String(req.blood_group),
      unitsNeeded: Number(req.units_needed || 1),
      unitsConfirmed: Number(req.units_confirmed || 0),
      hospitalName: String(req.hospital_name),
      district: String(req.district),
      requiredDate: String(req.required_date),
      requiredTime: String(req.required_time),
      urgency: String(req.urgency),
      status: String(req.status),
      updatedAt: String(req.updated_at),
    };
  }

  if (code.startsWith('ZK-') || code.startsWith('DN-')) {
    // Public privacy-safe receipt verification — strictly omits donor name, email, phone, and patient identities!
    const rec = db
      .prepare(
        `SELECT r.receipt_ref, r.issued_at, r.scholar_eligibility_note,
                d.id as donation_id, d.type, d.amount_bdt, d.payment_method, d.status, d.is_sandbox, d.summary_label
         FROM receipts r
         JOIN donations d ON d.id = r.donation_id
         WHERE UPPER(r.receipt_ref) = ?`,
      )
      .get(code) as Record<string, unknown> | undefined;

    if (!rec) return null;

    const allocs = db
      .prepare(
        `SELECT r.name as recipient_name, a.amount_bdt, a.percent, a.bill_or_campaign_ref
         FROM allocations a
         JOIN recipients r ON r.id = a.recipient_id
         WHERE a.donation_id = ?
         ORDER BY a.id ASC`,
      )
      .all(Number(rec.donation_id)) as Record<string, unknown>[];

    return {
      kind: 'receipt' as const,
      verified: String(rec.status) === 'succeeded',
      code: String(rec.receipt_ref),
      giftType: String(rec.type) as 'zakat' | 'donation',
      amountBdt: Number(rec.amount_bdt || 0),
      paymentMethod: String(rec.payment_method),
      status: String(rec.status),
      isSandbox: Boolean(rec.is_sandbox),
      summaryLabel: String(rec.summary_label),
      scholarEligibilityNote: rec.scholar_eligibility_note ? String(rec.scholar_eligibility_note) : null,
      issuedAt: String(rec.issued_at),
      allocations: allocs.map((a) => ({
        recipientName: String(a.recipient_name),
        amountBdt: Number(a.amount_bdt),
        percent: Number(a.percent),
      })),
    };
  }

  return null;
}

// ============================================================================
// 6. VERIFIED HOSPITAL & BLOOD BANK DIRECTORY + BLOOD DONATION CAMPS
// ============================================================================

export function listHospitals(filters?: { division?: string; district?: string; search?: string; includeInactive?: boolean }) {
  const db = getDb();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (!filters?.includeInactive) {
    clauses.push('is_active = 1');
  }
  if (filters?.division) {
    clauses.push('LOWER(division) = LOWER(?)');
    params.push(filters.division.trim());
  }
  if (filters?.district) {
    clauses.push('LOWER(district) LIKE LOWER(?)');
    params.push(`%${filters.district.trim()}%`);
  }
  if (filters?.search) {
    clauses.push('(LOWER(name) LIKE LOWER(?) OR LOWER(address) LIKE LOWER(?) OR LOWER(district) LIKE LOWER(?))');
    const q = `%${filters.search.trim()}%`;
    params.push(q, q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM hospitals ${where} ORDER BY division ASC, name ASC`)
    .all(...params) as Record<string, unknown>[];

  return rows.map((h) => ({
    id: Number(h.id),
    name: String(h.name),
    division: String(h.division),
    district: String(h.district),
    upazila: String(h.upazila || ''),
    address: String(h.address),
    contactPhone: String(h.contact_phone),
    website: String(h.website || ''),
    hasBloodBank: Boolean(h.has_blood_bank),
    bloodBankNotes: String(h.blood_bank_notes || ''),
    verificationStatus: String(h.verification_status),
    lastVerifiedAt: String(h.last_verified_at),
    isActive: Boolean(h.is_active),
  }));
}

export function createHospital(
  actorUserId: number,
  input: {
    name?: string;
    division?: string;
    district?: string;
    upazila?: string;
    address?: string;
    contactPhone?: string;
    website?: string;
    hasBloodBank?: boolean;
    bloodBankNotes?: string;
  },
) {
  const name = String(input.name ?? '').trim();
  const district = String(input.district ?? '').trim();
  const address = String(input.address ?? '').trim();
  const contactPhone = String(input.contactPhone ?? '').trim();
  if (name.length < 3 || !district || !address || !contactPhone) {
    throw new OperationsServiceError('INVALID_HOSPITAL', 'Hospital name, district, address, and contact phone are required.', 400);
  }
  const website = String(input.website ?? '').trim();
  if (website && !isSafeWebUrl(website, { allowRelativePath: false })) {
    throw new OperationsServiceError('INVALID_URL', 'Hospital website must be a valid http(s) URL.', 400);
  }
  const db = getDb();
  const dup = db.prepare(`SELECT id FROM hospitals WHERE LOWER(name) = LOWER(?)`).get(name);
  if (dup) {
    throw new OperationsServiceError('DUPLICATE_HOSPITAL', 'A hospital with this name already exists in the directory.', 409);
  }
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO hospitals (
        name, division, district, upazila, address, contact_phone, website,
        has_blood_bank, blood_bank_notes, verification_status, last_verified_at, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', ?, 1, ?, ?)`,
    )
    .run(
      name,
      String(input.division ?? 'Dhaka').trim(),
      district,
      String(input.upazila ?? '').trim(),
      address,
      contactPhone,
      website,
      input.hasBloodBank !== false ? 1 : 0,
      String(input.bloodBankNotes ?? '').trim(),
      now,
      now,
      now,
    );

  logAuditEvent({
    actorUserId,
    action: 'HOSPITAL_ADDED',
    entityType: 'hospital',
    entityId: Number(res.lastInsertRowid),
    details: { name, district },
  });

  return listHospitals({ includeInactive: true }).find((h) => h.id === Number(res.lastInsertRowid));
}

export function listBloodCamps(userId?: number, includeAll = false) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.*,
              (SELECT COUNT(*) FROM blood_camp_registrations r WHERE r.camp_id = c.id AND r.status = 'confirmed') as registered_count
       FROM blood_donation_camps c
       ${includeAll ? '' : "WHERE c.status = 'published'"}
       ORDER BY c.camp_date ASC, c.id DESC`,
    )
    .all() as Record<string, unknown>[];

  const myRegIds = new Set<number>();
  if (userId) {
    const regs = db
      .prepare(`SELECT camp_id FROM blood_camp_registrations WHERE user_id = ? AND status = 'confirmed'`)
      .all(userId) as { camp_id: number }[];
    for (const r of regs) myRegIds.add(Number(r.camp_id));
  }

  return rows.map((c) => {
    const registered = Number(c.registered_count || 0);
    const total = Number(c.available_slots || 0);
    return {
      id: Number(c.id),
      campCode: String(c.camp_code),
      title: String(c.title),
      description: String(c.description || ''),
      organizer: String(c.organizer),
      venue: String(c.venue),
      district: String(c.district),
      division: String(c.division),
      campDate: String(c.camp_date),
      startTime: String(c.start_time),
      endTime: String(c.end_time),
      registrationDeadline: String(c.registration_deadline),
      availableSlots: total,
      registeredCount: registered,
      remainingSlots: Math.max(0, total - registered),
      contactPhone: String(c.contact_phone),
      eligibilityGuidance: String(c.eligibility_guidance || ''),
      status: String(c.status),
      isRegistered: myRegIds.has(Number(c.id)),
    };
  });
}

export function createBloodCamp(
  actorUserId: number,
  input: {
    title?: string;
    description?: string;
    organizer?: string;
    venue?: string;
    district?: string;
    division?: string;
    campDate?: string;
    startTime?: string;
    endTime?: string;
    registrationDeadline?: string;
    availableSlots?: number;
    contactPhone?: string;
    eligibilityGuidance?: string;
  },
) {
  const title = String(input.title ?? '').trim();
  const venue = String(input.venue ?? '').trim();
  const district = String(input.district ?? '').trim();
  const campDate = String(input.campDate ?? '').trim();
  if (title.length < 4 || !venue || !district || !campDate) {
    throw new OperationsServiceError('INVALID_CAMP', 'Camp title, venue, district, and date are required.', 400);
  }
  const db = getDb();
  const seq = ((db.prepare(`SELECT COUNT(*) as cnt FROM blood_donation_camps`).get() as { cnt: number }).cnt || 0) + 1001;
  const campCode = `CMP-${seq}`;
  const now = new Date().toISOString();
  const slots = Math.min(Math.max(5, Number(input.availableSlots) || 50), 1000);

  const res = db
    .prepare(
      `INSERT INTO blood_donation_camps (
        camp_code, title, description, organizer, venue, district, division,
        camp_date, start_time, end_time, registration_deadline, available_slots,
        contact_phone, eligibility_guidance, status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?)`,
    )
    .run(
      campCode,
      title,
      String(input.description ?? '').trim(),
      String(input.organizer ?? 'Manobshetu Blood Network').trim(),
      venue,
      district,
      String(input.division ?? 'Dhaka').trim(),
      campDate,
      String(input.startTime ?? '09:30').trim(),
      String(input.endTime ?? '16:00').trim(),
      String(input.registrationDeadline ?? campDate).trim(),
      slots,
      String(input.contactPhone ?? '+8801711000012').trim(),
      String(
        input.eligibilityGuidance ??
          'Final medical screening and donation eligibility are confirmed on-site by licensed medical staff.',
      ).trim(),
      actorUserId,
      now,
      now,
    );

  logAuditEvent({
    actorUserId,
    action: 'BLOOD_CAMP_CREATED',
    entityType: 'blood_donation_camp',
    entityId: Number(res.lastInsertRowid),
    details: { campCode, title, district, campDate },
  });

  return listBloodCamps(undefined, true).find((c) => c.id === Number(res.lastInsertRowid));
}

export function registerForBloodCamp(
  userId: number,
  campId: number,
  input: { fullName?: string; bloodGroup?: string; phone?: string },
) {
  const db = getDb();
  const camp = db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM blood_camp_registrations r WHERE r.camp_id = c.id AND r.status = 'confirmed') as registered_count
       FROM blood_donation_camps c WHERE c.id = ?`,
    )
    .get(campId) as Record<string, unknown> | undefined;

  if (!camp || camp.status !== 'published') {
    throw new OperationsServiceError('NOT_FOUND', 'Blood donation camp is not open for registration.', 404);
  }
  if (Number(camp.registered_count || 0) >= Number(camp.available_slots || 0)) {
    throw new OperationsServiceError('CAMP_FULL', 'All registration slots for this blood donation camp are filled.', 409);
  }

  const existing = db
    .prepare(`SELECT id FROM blood_camp_registrations WHERE camp_id = ? AND user_id = ?`)
    .get(campId, userId);
  if (existing) {
    throw new OperationsServiceError('ALREADY_REGISTERED', 'You are already registered for this blood donation camp.', 409);
  }

  const userRow = db.prepare(`SELECT name, phone FROM users WHERE id = ?`).get(userId) as
    | { name: string; phone: string | null }
    | undefined;
  const donorRow = db.prepare(`SELECT blood_group FROM donor_profiles WHERE user_id = ?`).get(userId) as
    | { blood_group: string }
    | undefined;

  const fullName = String(input.fullName ?? userRow?.name ?? '').trim();
  const bloodGroup = String(input.bloodGroup ?? donorRow?.blood_group ?? 'O+').trim();
  const phone = String(input.phone ?? userRow?.phone ?? '').trim();
  if (!fullName || !phone) {
    throw new OperationsServiceError('INVALID_INPUT', 'Full name and contact phone are required to register for a camp.', 400);
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO blood_camp_registrations (camp_id, user_id, full_name, blood_group, phone, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'confirmed', ?)`,
  ).run(campId, userId, fullName, bloodGroup, phone, now);

  createNotification({
    userId,
    category: 'blood',
    title: `Camp registration confirmed (${String(camp.camp_code)})`,
    message: `Your slot is reserved for "${String(camp.title)}" on ${String(camp.camp_date)} at ${String(camp.venue)}.`,
    linkPath: '/blood',
  });

  logAuditEvent({
    actorUserId: userId,
    action: 'BLOOD_CAMP_REGISTERED',
    entityType: 'blood_donation_camp',
    entityId: campId,
    details: { campCode: String(camp.camp_code), bloodGroup },
  });

  return listBloodCamps(userId, false).find((c) => c.id === campId);
}

// ============================================================================
// 7. PUBLIC VERIFIED EMERGENCY REQUESTS LISTING (Privacy-Safe)
// ============================================================================

export function listPublicVerifiedBloodRequests() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT request_code, blood_group, units_needed, units_confirmed, hospital_name, district,
              required_date, required_time, urgency, status, created_at
       FROM blood_requests
       WHERE status IN ('approved', 'searching', 'donor_contacted', 'donor_confirmed', 'partially_fulfilled')
       ORDER BY CASE WHEN urgency = 'emergency' THEN 0 ELSE 1 END, required_date ASC
       LIMIT 12`,
    )
    .all() as Record<string, unknown>[];

  return rows.map((r) => ({
    requestCode: String(r.request_code),
    bloodGroup: String(r.blood_group),
    unitsNeeded: Number(r.units_needed || 1),
    unitsConfirmed: Number(r.units_confirmed || 0),
    hospitalName: String(r.hospital_name),
    district: String(r.district),
    requiredDate: String(r.required_date),
    requiredTime: String(r.required_time),
    urgency: String(r.urgency) as 'emergency' | 'normal',
    status: String(r.status),
  }));
}

// ============================================================================
// 8. SYSTEM ADMINISTRATION — USER & ROLE ACCESS CONTROL (Super Admin Only)
// ============================================================================

const ASSIGNABLE_ROLES: UserRole[] = [
  'donor',
  'volunteer_coordinator',
  'blood_coordinator',
  'scholar',
  'admin',
];

const ASSIGNABLE_CAPABILITIES: CapabilityRole[] = [
  'volunteer_coordinator',
  'blood_coordinator',
  'super_admin',
];

export function listPlatformUsersWithRoles() {
  const db = getDb();
  const users = db
    .prepare(
      `SELECT id, name, email, phone, role, status, created_at FROM users ORDER BY id ASC`,
    )
    .all() as Record<string, unknown>[];

  const roleStmt = db.prepare(`SELECT role_name FROM user_roles WHERE user_id = ?`);

  return users.map((u) => {
    const id = Number(u.id);
    const caps = (roleStmt.all(id) as { role_name: string }[]).map((r) => r.role_name);
    return {
      id,
      name: String(u.name),
      email: String(u.email),
      phone: u.phone ? String(u.phone) : null,
      role: String(u.role) as UserRole,
      status: String(u.status),
      capabilities: caps,
      createdAt: String(u.created_at),
    };
  });
}

export function updateUserRoleAndCapabilities(
  actorUserId: number,
  targetUserId: number,
  input: { role?: string; capabilities?: string[]; status?: string },
) {
  const db = getDb();
  const target = db.prepare(`SELECT id, email, role, status FROM users WHERE id = ?`).get(targetUserId) as
    | { id: number; email: string; role: string; status: string }
    | undefined;

  if (!target) {
    throw new OperationsServiceError('NOT_FOUND', 'User account not found.', 404);
  }

  const nextRole = (input.role && ASSIGNABLE_ROLES.includes(input.role as UserRole)
    ? input.role
    : target.role) as UserRole;
  const nextStatus = input.status === 'locked' || input.status === 'active' ? input.status : target.status;

  if (targetUserId === actorUserId && (nextRole !== 'admin' || nextStatus !== 'active')) {
    throw new OperationsServiceError(
      'SELF_DEMOTION_BLOCKED',
      'Super Administrators cannot demote or deactivate their own active account.',
      400,
    );
  }

  db.prepare(`UPDATE users SET role = ?, status = ? WHERE id = ?`).run(nextRole, nextStatus, targetUserId);

  if (Array.isArray(input.capabilities)) {
    // Only manage operational admin capabilities, preserving member module roles like volunteer/blood_donor
    for (const cap of ASSIGNABLE_CAPABILITIES) {
      if (input.capabilities.includes(cap)) {
        db.prepare(
          `INSERT OR IGNORE INTO user_roles (user_id, role_name, granted_by, created_at) VALUES (?, ?, ?, ?)`,
        ).run(targetUserId, cap, actorUserId, new Date().toISOString());
      } else {
        db.prepare(`DELETE FROM user_roles WHERE user_id = ? AND role_name = ?`).run(targetUserId, cap);
      }
    }
  }

  logAuditEvent({
    actorUserId,
    action: 'USER_ROLES_UPDATED',
    entityType: 'user',
    entityId: targetUserId,
    details: { email: target.email, nextRole, nextStatus, capabilities: input.capabilities ?? [] },
  });

  return listPlatformUsersWithRoles().find((u) => u.id === targetUserId);
}
