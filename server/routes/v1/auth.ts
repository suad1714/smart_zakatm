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
  issueOtpCode,
  registerDonorAccount,
  resetPasswordWithOtp,
  updateUserProfile,
  verifyOtpLogin,
} from '../../services/authService';
import { getDb } from '../../db/database';

const router = Router();

const authLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 25,
  keyPrefix: 'auth',
});

router.get('/me', (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user ?? null });
});

router.post('/register', authLimiter, (req, res) => {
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
      sessionToken: token,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to create account.' } });
  }
});

router.post('/login', authLimiter, (req, res) => {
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
      sessionToken: token,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to sign in.' } });
  }
});

router.post('/otp/send', authLimiter, (req, res) => {
  try {
    const { phone } = req.body ?? {};
    const otp = issueOtpCode(String(phone || ''), 'login');
    const responseBody: Record<string, unknown> = {
      sent: true,
      sandbox: serverConfig.paymentMode === 'sandbox',
      expiresAt: otp.expiresAt,
    };
    if (serverConfig.allowSandboxOtpPreview) {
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

router.post('/otp/verify', authLimiter, (req, res) => {
  try {
    const { phone, code } = req.body ?? {};
    const user = verifyOtpLogin(String(phone || ''), String(code || ''));
    const token = createSession(user.id);
    setSessionCookie(req, res, token);
    res.json({
      user: { ...user, capabilities: getUserCapabilities(user.id, user.role) },
      sessionToken: token,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Unable to verify OTP.' } });
  }
});

router.post('/password/reset-request', authLimiter, (req, res) => {
  try {
    const { contact } = req.body ?? {};
    const otp = issueOtpCode(String(contact || ''), 'reset');
    const responseBody: Record<string, unknown> = {
      sent: true,
      sandbox: serverConfig.paymentMode === 'sandbox',
      expiresAt: otp.expiresAt,
    };
    if (serverConfig.allowSandboxOtpPreview) {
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

router.post('/password/reset-confirm', authLimiter, (req, res) => {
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
