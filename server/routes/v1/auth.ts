import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { serverConfig } from '../../config';
import {
  AuthenticatedRequest,
  clearSessionCookie,
  createSession,
  destroyAllUserSessions,
  destroySession,
  getUserCapabilities,
  requireAuth,
  setSessionCookie,
} from '../../middleware/auth';
import { createRateLimiter } from '../../middleware/rateLimit';
import {
  authenticateWithPassword,
  AuthError,
  changeUserPassword,
  claimInitialAdminAccount,
  issueOtpCode,
  registerDonorAccount,
  resetPasswordWithOtp,
  updateUserProfile,
  verifyOtpLogin,
} from '../../services/auth/authService';
import {
  getAdminEmail,
  getAdminStatusSummary,
  getDb,
  isAdminSetupPending,
} from '../../db/sqlite/client';
import { adminAuth } from '../../lib/firebaseAdmin.ts';
import { isCloudSqlConfigured } from '../../db/cloud/client.ts';
import { getOrCreateUser } from '../../db/cloud/users.ts';

const router = Router();

const authLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 25,
  keyPrefix: 'auth',
});

const loginLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  keyPrefix: 'auth_login',
});

const registerLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 12,
  keyPrefix: 'auth_register',
});

const otpSendLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 6,
  keyPrefix: 'auth_otp_send',
});

const otpVerifyLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 12,
  keyPrefix: 'auth_otp_verify',
});

router.get('/me', (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user ?? null });
});

router.get('/admin-setup-status', (_req, res) => {
  const needsClaim = isAdminSetupPending();
  const adminEmail = getAdminEmail();
  const status = getAdminStatusSummary();
  res.json({
    needsClaim,
    adminEmail: needsClaim && adminEmail ? adminEmail : null,
    adminConfigured: status.adminConfigured,
  });
});

router.post('/admin-claim', registerLimiter, (req, res) => {
  try {
    const { password } = req.body ?? {};
    const user = claimInitialAdminAccount(
      String(password || ''),
      req.ip || req.socket.remoteAddress || 'unknown',
    );
    const token = createSession(user.id);
    setSessionCookie(req, res, token);
    res.status(201).json({
      user: { ...user, capabilities: getUserCapabilities(user.id, user.role) },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to complete administrator setup.' } });
  }
});

router.post('/register', registerLimiter, (req, res) => {
  try {
    const { name, email, phone, password, preferredLanguage } = req.body ?? {};
    const user = registerDonorAccount({
      name: String(name || ''),
      email: String(email || ''),
      phone: phone ? String(phone) : null,
      password: String(password || ''),
      preferredLanguage: preferredLanguage === 'bn' ? 'bn' : 'en',
    });
    const token = createSession(user.id);
    setSessionCookie(req, res, token);
    res.status(201).json({
      user: { ...user, capabilities: getUserCapabilities(user.id, user.role) },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to create account.' } });
  }
});

router.post('/login', loginLimiter, (req, res) => {
  try {
    const { identifier, password } = req.body ?? {};
    const user = authenticateWithPassword(
      String(identifier || ''),
      String(password || ''),
      req.ip || req.socket.remoteAddress || 'unknown',
    );
    const token = createSession(user.id);
    setSessionCookie(req, res, token);
    res.json({
      user: { ...user, capabilities: getUserCapabilities(user.id, user.role) },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to sign in.' } });
  }
});

router.post('/google', authLimiter, async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const bearer =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    const idToken = bearer || String(req.body?.idToken || '').trim();
    if (!idToken) {
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Missing Google sign-in token.' },
      });
      return;
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = (decoded.email || `${decoded.uid}@users.manobshetu.local`).trim().toLowerCase();
    const displayName = (decoded.name || email.split('@')[0] || 'Manobshetu Member').trim().slice(0, 100);

    if (isCloudSqlConfigured()) {
      await getOrCreateUser(decoded.uid, email, displayName);
    }

    const db = getDb();
    const nowIso = new Date().toISOString();
    let row = db
      .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
      .get(email) as Record<string, unknown> | undefined;

    if (!row) {
      const randomPasswordHash = bcrypt.hashSync(crypto.randomBytes(18).toString('hex'), 10);
      const preferredLang = req.body?.preferredLanguage === 'bn' ? 'bn' : 'en';
      const insert = db
        .prepare(
          `INSERT INTO users (name, email, phone, password_hash, role, status, preferred_language, created_at)
           VALUES (?, ?, NULL, ?, 'donor', 'active', ?, ?)`,
        )
        .run(displayName, email, randomPasswordHash, preferredLang, nowIso);
      row = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(Number(insert.lastInsertRowid)) as Record<string, unknown>;
    }

    if (String(row.status) === 'locked') {
      res.status(423).json({
        error: { code: 'ACCOUNT_LOCKED', message: 'This account is locked and cannot sign in.' },
      });
      return;
    }

    const userId = Number(row.id);
    const role = String(row.role) as 'donor' | 'admin' | 'scholar' | 'partner' | 'volunteer_coordinator' | 'blood_coordinator';
    const token = createSession(userId);
    setSessionCookie(req, res, token);

    res.json({
      user: {
        id: userId,
        name: String(row.name),
        email: String(row.email),
        phone: row.phone ? String(row.phone) : null,
        role,
        capabilities: getUserCapabilities(userId, role),
        status: String(row.status) as 'active' | 'locked',
        mustChangePassword: Boolean(row.must_change_password),
        preferredLanguage: String(row.preferred_language) as 'en' | 'bn',
        createdAt: String(row.created_at),
      },
    });
  } catch (err) {
    console.warn('Google Sign-In verification failed:', err instanceof Error ? err.message : 'Invalid token');
    res.status(401).json({
      error: {
        code: 'GOOGLE_AUTH_FAILED',
        message: 'Could not verify Google Sign-In. Please try again.',
      },
    });
  }
});

router.post('/otp/send', otpSendLimiter, (req, res) => {
  try {
    const { phone } = req.body ?? {};
    const otp = issueOtpCode(String(phone || ''), 'login');
    const previewEnabled =
      serverConfig.nodeEnv !== 'production' && serverConfig.allowSandboxOtpPreview;
    const responseBody: Record<string, unknown> = {
      sent: true,
      sandbox: serverConfig.paymentMode === 'sandbox' || serverConfig.paymentMode === 'mock',
      otpPreviewEnabled: previewEnabled,
      otpProviderConfigured: serverConfig.otpProviderConfigured,
      expiresAt: otp.expiresAt,
    };
    if (previewEnabled) {
      responseBody.sandboxCodeHint = otp.sandboxOtpPreview;
    }
    res.json(responseBody);
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to send OTP.' } });
  }
});

router.post('/otp/verify', otpVerifyLimiter, (req, res) => {
  try {
    const { phone, code } = req.body ?? {};
    const user = verifyOtpLogin(String(phone || ''), String(code || ''));
    const token = createSession(user.id);
    setSessionCookie(req, res, token);
    res.json({
      user: { ...user, capabilities: getUserCapabilities(user.id, user.role) },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to verify OTP.' } });
  }
});

router.post('/password/reset-request', otpSendLimiter, (req, res) => {
  try {
    const { contact } = req.body ?? {};
    const otp = issueOtpCode(String(contact || ''), 'reset');
    const previewEnabled =
      serverConfig.nodeEnv !== 'production' && serverConfig.allowSandboxOtpPreview;
    const responseBody: Record<string, unknown> = {
      sent: true,
      sandbox: serverConfig.paymentMode === 'sandbox' || serverConfig.paymentMode === 'mock',
      otpPreviewEnabled: previewEnabled,
      otpProviderConfigured: serverConfig.otpProviderConfigured,
      expiresAt: otp.expiresAt,
    };
    if (previewEnabled) {
      responseBody.sandboxCodeHint = otp.sandboxOtpPreview;
    }
    res.json(responseBody);
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to send reset code.' } });
  }
});

router.post('/password/reset-confirm', otpVerifyLimiter, (req, res) => {
  try {
    const { contact, code, newPassword } = req.body ?? {};
    resetPasswordWithOtp(String(contact || ''), String(code || ''), String(newPassword || ''));
    res.json({ reset: true });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to reset password.' } });
  }
});

router.post('/logout', (req: AuthenticatedRequest, res) => {
  if (req.sessionToken) {
    destroySession(req.sessionToken);
  }
  clearSessionCookie(req, res);
  res.json({ signedOut: true });
});

router.put('/language', (req: AuthenticatedRequest, res) => {
  const lang = req.body?.language === 'bn' ? 'bn' : 'en';
  const db = getDb();
  const now = new Date().toISOString();

  if (req.user) {
    db.prepare('UPDATE users SET preferred_language = ? WHERE id = ?').run(lang, req.user.id);
    db.prepare(
      `INSERT INTO language_preferences (user_or_session, language_code, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_or_session) DO UPDATE SET language_code = excluded.language_code, updated_at = excluded.updated_at`,
    ).run(`user:${req.user.id}`, lang, now);
  }

  res.json({ language: lang });
});

router.patch('/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const { name, phone } = req.body ?? {};
    const user = updateUserProfile(req.user!.id, {
      name: String(name ?? ''),
      phone: phone !== undefined && phone !== null ? String(phone) : null,
    });
    res.json({ user: { ...user, capabilities: getUserCapabilities(user.id, user.role) } });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to update profile.' } });
  }
});

router.post('/change-password', requireAuth, authLimiter, (req: AuthenticatedRequest, res) => {
  try {
    const { currentPassword, newPassword } = req.body ?? {};
    changeUserPassword(
      req.user!.id,
      String(currentPassword || ''),
      String(newPassword || ''),
      req.sessionToken,
    );
    res.json({ changed: true });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to change password.' } });
  }
});

router.post('/sessions/revoke-others', requireAuth, (req: AuthenticatedRequest, res) => {
  const revokedCount = destroyAllUserSessions(req.user!.id, req.sessionToken);
  res.json({ revokedCount });
});

export default router;
