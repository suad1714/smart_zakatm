import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { serverConfig } from '../../config';
import { ADMIN_CLAIM_SENTINEL, getAdminEmail, getDb } from '../../db/sqlite/client';
import { hashSessionToken } from '../../middleware/auth';
import { InputValidationError, validatePasswordStrength } from '../../lib/validation';
import { User, UserRole } from '../../../src/domain/types';
import { logAuditEvent, logSecurityEvent } from './auditService';

const MAX_OTP_VERIFY_ATTEMPTS = 5;

function mapUserRow(row: Record<string, unknown>): User {
  return {
    id: Number(row.id),
    name: String(row.name),
    email: String(row.email),
    phone: row.phone ? String(row.phone) : null,
    role: String(row.role) as UserRole,
    status: String(row.status) as 'active' | 'locked',
    mustChangePassword: Boolean(row.must_change_password),
    preferredLanguage: String(row.preferred_language) as 'en' | 'bn',
    createdAt: String(row.created_at),
  };
}

function normalizeOtpContact(raw: string): string {
  const trimmed = raw.trim().normalize('NFC');
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }
  return trimmed.replace(/\s+/g, '');
}

export class AuthError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
  ) {
    super(message);
  }
}

function assertStrongPassword(rawPassword: string, label = 'Password'): string {
  try {
    return validatePasswordStrength(rawPassword, label);
  } catch (err) {
    if (err instanceof InputValidationError) {
      throw new AuthError(err.code, err.message, err.statusCode);
    }
    throw err;
  }
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function registerDonorAccount(input: {
  name: string;
  email: string;
  phone?: string | null;
  password: string;
  preferredLanguage?: 'en' | 'bn';
}): User {
  const db = getDb();
  const cleanName = input.name.trim();
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanPhone = input.phone?.trim() ? input.phone.trim() : null;

  if (cleanName.length < 2 || cleanName.length > 100) {
    throw new AuthError('INVALID_INPUT', 'Please enter a valid full name (2-100 characters).');
  }
  if (cleanEmail.length > 180 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new AuthError('INVALID_EMAIL', 'Please enter a valid email address.');
  }
  if (cleanPhone && !/^\+?[0-9\-\s]{7,20}$/.test(cleanPhone)) {
    throw new AuthError('INVALID_PHONE', 'Please enter a valid phone number.');
  }
  const strongPassword = assertStrongPassword(input.password, 'Password');

  // BR-2: Email and phone shall each be unique
  const existingEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
  if (existingEmail) {
    throw new AuthError('DUPLICATE_EMAIL', 'An account with this email already exists.', 409);
  }
  if (cleanPhone) {
    const existingPhone = db.prepare('SELECT id FROM users WHERE phone = ?').get(cleanPhone);
    if (existingPhone) {
      throw new AuthError('DUPLICATE_PHONE', 'An account with this phone number already exists.', 409);
    }
  }

  const passwordHash = bcrypt.hashSync(strongPassword, 10);
  const now = new Date().toISOString();
  const lang = input.preferredLanguage === 'bn' ? 'bn' : 'en';

  const result = db
    .prepare(
      `INSERT INTO users (name, email, phone, password_hash, role, status, preferred_language, created_at)
       VALUES (?, ?, ?, ?, 'donor', 'active', ?, ?)`,
    )
    .run(cleanName, cleanEmail, cleanPhone, passwordHash, lang, now);

  const userRow = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(Number(result.lastInsertRowid)) as Record<string, unknown>;

  logAuditEvent({
    actorUserId: Number(result.lastInsertRowid),
    action: 'USER_REGISTERED',
    entityType: 'user',
    entityId: Number(result.lastInsertRowid),
  });

  return mapUserRow(userRow);
}

export function claimInitialAdminAccount(password: string, clientIp?: string): User {
  const db = getDb();
  const adminEmail = getAdminEmail();
  if (!adminEmail) {
    throw new AuthError(
      'ADMIN_DISABLED',
      'Administrator email is not configured on this server.',
      403,
    );
  }
  const strongPassword = assertStrongPassword(password, 'Administrator password');

  const row = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1')
    .get(adminEmail) as Record<string, unknown> | undefined;

  if (!row || String(row.password_hash) !== ADMIN_CLAIM_SENTINEL) {
    logSecurityEvent({
      event: 'ADMIN_CLAIM_REJECTED_ALREADY_CONFIGURED',
      severity: 'high',
      ip: clientIp || 'unknown',
    });
    throw new AuthError(
      'ADMIN_ALREADY_CONFIGURED',
      'Administrator account is already configured.',
      409,
    );
  }

  const nextHash = bcrypt.hashSync(strongPassword, 10);
  db.prepare(
    `UPDATE users
     SET password_hash = ?, must_change_password = 0, status = 'active', failed_login_attempts = 0, locked_until = NULL
     WHERE id = ?`,
  ).run(nextHash, Number(row.id));

  logSecurityEvent({
    event: 'ADMIN_INITIAL_PASSWORD_CLAIMED',
    severity: 'info',
    actorUserId: Number(row.id),
    ip: clientIp || 'unknown',
  });

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(row.id)) as Record<string, unknown>;
  return mapUserRow(updated);
}

export function authenticateWithPassword(
  identifier: string,
  password: string,
  clientIp?: string,
): User {
  const db = getDb();
  const cleanId = identifier.trim();
  if (!cleanId || !password || cleanId.length > 180 || password.length > 128) {
    throw new AuthError('INVALID_CREDENTIALS', 'Please enter both email/phone and password.', 400);
  }

  const row = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?) OR phone = ?')
    .get(cleanId, cleanId) as Record<string, unknown> | undefined;

  if (!row) {
    logSecurityEvent({
      event: 'LOGIN_FAILED_UNKNOWN_USER',
      severity: 'warn',
      ip: clientIp || 'unknown',
    });
    throw new AuthError('INVALID_CREDENTIALS', 'Invalid email/phone or password.', 401);
  }

  if (String(row.password_hash) === ADMIN_CLAIM_SENTINEL) {
    throw new AuthError(
      'ADMIN_SETUP_REQUIRED',
      'Administrator first-run setup is required before signing in with a password.',
      403,
    );
  }

  const now = new Date();
  if (row.locked_until && new Date(String(row.locked_until)).getTime() > now.getTime()) {
    const minutesLeft = Math.ceil(
      (new Date(String(row.locked_until)).getTime() - now.getTime()) / 60000,
    );
    throw new AuthError(
      'ACCOUNT_LOCKED',
      `Account sign-in is temporarily locked due to failed attempts. Try again in ${minutesLeft} minute(s).`,
      423,
    );
  }
  if (String(row.status) === 'locked' && !row.locked_until) {
    throw new AuthError(
      'ACCOUNT_LOCKED',
      'This account has been deactivated by an administrator. Please contact support.',
      423,
    );
  }

  const valid = bcrypt.compareSync(password, String(row.password_hash));
  if (!valid) {
    const attempts = Number(row.failed_login_attempts || 0) + 1;
    if (attempts >= serverConfig.maxFailedLogins) {
      // BR-1: lock sign-in for 15 minutes after 5 consecutive failures
      const lockedUntil = new Date(now.getTime() + serverConfig.lockoutDurationMs).toISOString();
      db.prepare(
        `UPDATE users SET failed_login_attempts = ?, locked_until = ?, status = 'locked' WHERE id = ?`,
      ).run(attempts, lockedUntil, row.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);

      logSecurityEvent({
        event: 'ACCOUNT_LOCKED_BR1',
        severity: 'high',
        actorUserId: Number(row.id),
        ip: clientIp || 'unknown',
        details: { attempts },
      });

      throw new AuthError(
        'ACCOUNT_LOCKED',
        'Account sign-in locked for 15 minutes after five consecutive failed attempts.',
        423,
      );
    }

    db.prepare('UPDATE users SET failed_login_attempts = ? WHERE id = ?').run(attempts, row.id);
    logSecurityEvent({
      event: 'LOGIN_FAILED',
      severity: 'warn',
      actorUserId: Number(row.id),
      ip: clientIp || 'unknown',
      details: { attempts },
    });
    throw new AuthError('INVALID_CREDENTIALS', 'Invalid email/phone or password.', 401);
  }

  db.prepare(
    `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, status = 'active' WHERE id = ?`,
  ).run(row.id);

  return mapUserRow(row);
}

export function issueOtpCode(contact: string, purpose: 'login' | 'reset'): {
  expiresAt: string;
  sandboxOtpPreview: string;
} {
  const db = getDb();
  const cleanContact = normalizeOtpContact(contact);
  if (!cleanContact || cleanContact.length < 5 || cleanContact.length > 180) {
    throw new AuthError('INVALID_CONTACT', 'Please provide a valid phone number or email.');
  }

  const code = String(crypto.randomInt(100000, 999999));
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + serverConfig.otpTtlMs).toISOString();

  // Invalidate any previously issued unused codes for this contact + purpose
  db.prepare(
    `UPDATE otp_codes SET used = 1 WHERE contact = ? AND purpose = ? AND used = 0`,
  ).run(cleanContact, purpose);

  db.prepare(
    `INSERT INTO otp_codes (contact, code_hash, purpose, expires_at, used, attempts, created_at)
     VALUES (?, ?, ?, ?, 0, 0, ?)`,
  ).run(cleanContact, codeHash, purpose, expiresAt, now.toISOString());

  return {
    expiresAt,
    // SMS Gateway is simulated in sandbox mode only; route guards production leakage.
    sandboxOtpPreview: code,
  };
}

function consumeValidOtpCodeAtomic(
  cleanContact: string,
  code: string,
  purpose: 'login' | 'reset',
): number {
  const db = getDb();
  const cleanCode = code.trim();
  const nowIso = new Date().toISOString();

  if (!/^\d{6}$/.test(cleanCode)) {
    throw new AuthError(
      'INVALID_OTP',
      purpose === 'login' ? 'Invalid or expired verification code.' : 'Invalid or expired recovery code.',
      401,
    );
  }

  const latestOtp = db
    .prepare(
      `SELECT id, code_hash, attempts FROM otp_codes
       WHERE contact = ? AND purpose = ? AND used = 0 AND expires_at > ?
       ORDER BY id DESC LIMIT 1`,
    )
    .get(cleanContact, purpose, nowIso) as
    | { id: number; code_hash: string; attempts: number }
    | undefined;

  if (!latestOtp) {
    throw new AuthError(
      'INVALID_OTP',
      purpose === 'login' ? 'Invalid or expired verification code.' : 'Invalid or expired recovery code.',
      401,
    );
  }

  const codeHash = crypto.createHash('sha256').update(cleanCode).digest('hex');
  if (!safeEqualHex(codeHash, latestOtp.code_hash)) {
    const nextAttempts = Number(latestOtp.attempts || 0) + 1;
    const exhausted = nextAttempts >= MAX_OTP_VERIFY_ATTEMPTS;
    db.prepare(`UPDATE otp_codes SET attempts = ?, used = ? WHERE id = ?`).run(
      nextAttempts,
      exhausted ? 1 : 0,
      latestOtp.id,
    );
    logSecurityEvent({
      event: exhausted ? 'OTP_BRUTE_FORCE_INVALIDATED' : 'OTP_VERIFY_FAILED',
      severity: exhausted ? 'high' : 'warn',
      details: { purpose, attempts: nextAttempts },
    });
    throw new AuthError(
      exhausted ? 'OTP_LOCKED' : 'INVALID_OTP',
      exhausted
        ? 'Too many incorrect codes. Please request a fresh verification code.'
        : purpose === 'login'
          ? 'Invalid or expired verification code.'
          : 'Invalid or expired recovery code.',
      exhausted ? 429 : 401,
    );
  }

  const claimResult = db
    .prepare('UPDATE otp_codes SET used = 1 WHERE id = ? AND used = 0')
    .run(latestOtp.id);
  if (Number(claimResult.changes || 0) !== 1) {
    throw new AuthError(
      'INVALID_OTP',
      purpose === 'login' ? 'Invalid or expired verification code.' : 'Invalid or expired recovery code.',
      401,
    );
  }

  return Number(latestOtp.id);
}

export function verifyOtpLogin(phoneOrEmail: string, code: string): User {
  const db = getDb();
  const cleanContact = normalizeOtpContact(phoneOrEmail);
  const now = new Date();
  const nowIso = now.toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    consumeValidOtpCodeAtomic(cleanContact, code, 'login');

    const existing = db
      .prepare('SELECT * FROM users WHERE phone = ? OR LOWER(email) = LOWER(?)')
      .get(cleanContact, cleanContact) as Record<string, unknown> | undefined;

    if (existing) {
      if (existing.locked_until && new Date(String(existing.locked_until)).getTime() > now.getTime()) {
        throw new AuthError('ACCOUNT_LOCKED', 'This account is temporarily locked and cannot sign in.', 423);
      }
      if (String(existing.status) === 'locked' && !existing.locked_until) {
        throw new AuthError('ACCOUNT_LOCKED', 'This account is locked and cannot sign in.', 423);
      }
      db.prepare(
        `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, status = 'active' WHERE id = ?`,
      ).run(Number(existing.id));
      db.exec('COMMIT');
      return mapUserRow(existing);
    }

    // Create new donor profile cleanly for first-time verified phone OTP user
    const randomPasswordHash = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);
    const generatedEmail = `donor_${crypto.randomBytes(4).toString('hex')}@phone.smartzakat.local`;
    const res = db
      .prepare(
        `INSERT INTO users (name, email, phone, password_hash, role, status, must_change_password, preferred_language, created_at)
         VALUES (?, ?, ?, ?, 'donor', 'active', 0, 'en', ?)`,
      )
      .run('Manobshetu Member', generatedEmail, cleanContact, randomPasswordHash, nowIso);

    const created = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as Record<string, unknown>;
    db.exec('COMMIT');
    return mapUserRow(created);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function resetPasswordWithOtp(contact: string, code: string, newPassword: string): void {
  const db = getDb();
  const strongPassword = assertStrongPassword(newPassword, 'New password');
  const cleanContact = normalizeOtpContact(contact);

  db.exec('BEGIN IMMEDIATE');
  try {
    consumeValidOtpCodeAtomic(cleanContact, code, 'reset');

    const user = db
      .prepare('SELECT id, password_hash FROM users WHERE LOWER(email) = LOWER(?) OR phone = ?')
      .get(cleanContact, cleanContact) as { id: number; password_hash: string } | undefined;

    if (!user) {
      throw new AuthError('NOT_FOUND', 'No account found for this contact.', 404);
    }

    const hash = bcrypt.hashSync(strongPassword, 10);
    db.prepare(
      `UPDATE users SET password_hash = ?, must_change_password = 0, failed_login_attempts = 0, locked_until = NULL, status = 'active' WHERE id = ?`,
    ).run(hash, user.id);
    // Revoke all existing sessions on password reset
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    db.exec('COMMIT');

    logAuditEvent({
      actorUserId: user.id,
      action: 'PASSWORD_RESET_SESSIONS_REVOKED',
      entityType: 'user',
      entityId: user.id,
    });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function changeUserPassword(
  userId: number,
  currentPassword: string,
  newPassword: string,
  keepSessionToken?: string | null,
): void {
  const db = getDb();
  if (!currentPassword || !newPassword) {
    throw new AuthError('INVALID_INPUT', 'Current password and new password are required.');
  }
  const strongPassword = assertStrongPassword(newPassword, 'New password');
  if (currentPassword === strongPassword) {
    throw new AuthError('SAME_PASSWORD', 'New password must be different from your current password.');
  }

  const row = db
    .prepare('SELECT id, password_hash FROM users WHERE id = ?')
    .get(userId) as { id: number; password_hash: string } | undefined;
  if (!row) {
    throw new AuthError('NOT_FOUND', 'Account not found.', 404);
  }
  if (!bcrypt.compareSync(currentPassword, row.password_hash)) {
    logSecurityEvent({
      event: 'PASSWORD_CHANGE_INVALID_CURRENT',
      severity: 'warn',
      actorUserId: userId,
    });
    throw new AuthError('INVALID_CURRENT_PASSWORD', 'Your current password is incorrect.', 401);
  }

  const nextHash = bcrypt.hashSync(strongPassword, 10);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(
    nextHash,
    userId,
  );

  if (keepSessionToken) {
    const keepHash = hashSessionToken(keepSessionToken);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ? AND token != ?').run(
      userId,
      keepHash,
      keepSessionToken,
    );
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }

  logAuditEvent({
    actorUserId: userId,
    action: 'PASSWORD_CHANGED',
    entityType: 'user',
    entityId: userId,
  });
}

export function updateUserProfile(
  userId: number,
  input: { name: string; phone?: string | null },
): User {
  const db = getDb();
  const cleanName = input.name.trim();
  const cleanPhone = input.phone?.trim() ? input.phone.trim() : null;

  if (cleanName.length < 2 || cleanName.length > 100) {
    throw new AuthError('INVALID_INPUT', 'Full name must be between 2 and 100 characters.');
  }
  if (cleanPhone && !/^\+?[0-9\-\s]{7,20}$/.test(cleanPhone)) {
    throw new AuthError('INVALID_PHONE', 'Please enter a valid phone number.');
  }
  if (cleanPhone) {
    const existingPhone = db
      .prepare('SELECT id FROM users WHERE phone = ? AND id != ?')
      .get(cleanPhone, userId);
    if (existingPhone) {
      throw new AuthError('DUPLICATE_PHONE', 'An account with this phone number already exists.', 409);
    }
  }

  db.prepare('UPDATE users SET name = ?, phone = ? WHERE id = ?').run(cleanName, cleanPhone, userId);
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
  if (!updated) {
    throw new AuthError('NOT_FOUND', 'User account not found.', 404);
  }

  logAuditEvent({
    actorUserId: userId,
    action: 'PROFILE_UPDATED',
    entityType: 'user',
    entityId: userId,
  });

  return mapUserRow(updated);
}
