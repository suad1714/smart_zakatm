import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { serverConfig } from '../config';
import { getDb } from '../db/sqlite/client';
import { CapabilityRole, User, UserRole } from '../../src/domain/types';
import { logSecurityEvent } from '../services/auth/auditService';

export interface AuthenticatedRequest extends Request {
  user?: User;
  sessionToken?: string;
}

export const COOKIE_NAME = 'sz_session';

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    try {
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      result[key] = val;
    } catch {
      result[key] = part.slice(idx + 1).trim();
    }
  }
  return result;
}

export function createSession(userId: number): string {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + serverConfig.sessionInactivityMs).toISOString();
  const nowIso = now.toISOString();

  db.prepare(
    `INSERT INTO sessions (token, user_id, expires_at, last_active_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(tokenHash, userId, expiresAt, nowIso, nowIso);

  return token;
}

export function destroySession(token: string): void {
  const db = getDb();
  const tokenHash = hashSessionToken(token);
  db.prepare('DELETE FROM sessions WHERE token = ? OR token = ?').run(tokenHash, token);
}

export function destroyAllUserSessions(userId: number, exceptToken?: string | null): number {
  const db = getDb();
  if (exceptToken) {
    const keepHash = hashSessionToken(exceptToken);
    const info = db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND token != ? AND token != ?')
      .run(userId, keepHash, exceptToken);
    return Number(info.changes || 0);
  }
  const info = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return Number(info.changes || 0);
}

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  return req.secure || proto === 'https' || serverConfig.nodeEnv === 'production';
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const https = isHttpsRequest(req);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: https ? 'none' : 'lax',
    secure: https,
    maxAge: serverConfig.sessionInactivityMs,
    path: '/',
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: https ? 'none' : 'lax',
    secure: https,
    path: '/',
  });
}

export function getUserCapabilities(userId: number, baseRole: UserRole): CapabilityRole[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT role_name FROM user_roles WHERE user_id = ?`)
    .all(userId) as { role_name: string }[];
  const set = new Set<CapabilityRole>();
  for (const r of rows) {
    set.add(r.role_name as CapabilityRole);
  }
  if (baseRole === 'admin') {
    set.add('super_admin');
    set.add('volunteer_coordinator');
    set.add('blood_coordinator');
  } else if (baseRole === 'volunteer_coordinator') {
    set.add('volunteer_coordinator');
  } else if (baseRole === 'blood_coordinator') {
    set.add('blood_coordinator');
  }
  return Array.from(set);
}

export function attachSessionUser(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const bearerToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[COOKIE_NAME] || '';
  const token = bearerToken || cookieToken;
  if (!token) {
    next();
    return;
  }

  const tokenHash = hashSessionToken(token);
  const db = getDb();
  const row = db
    .prepare(
      `SELECT s.token, s.expires_at, u.id, u.name, u.email, u.phone, u.role, u.status, u.must_change_password, u.preferred_language, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`,
    )
    .get(tokenHash) as Record<string, unknown> | undefined;

  if (!row) {
    if (cookieToken) clearSessionCookie(req, res);
    next();
    return;
  }

  const now = new Date();
  if (
    String(row.status) === 'locked' ||
    new Date(String(row.expires_at)).getTime() <= now.getTime()
  ) {
    destroySession(token);
    if (cookieToken) clearSessionCookie(req, res);
    next();
    return;
  }

  // Sliding 30-minute inactivity expiration (SRS 6.3)
  const newExpires = new Date(now.getTime() + serverConfig.sessionInactivityMs).toISOString();
  db.prepare('UPDATE sessions SET last_active_at = ?, expires_at = ? WHERE token = ?').run(
    now.toISOString(),
    newExpires,
    tokenHash,
  );
  setSessionCookie(req, res, token);

  const userId = Number(row.id);
  const baseRole = String(row.role) as UserRole;
  req.sessionToken = token;
  req.user = {
    id: userId,
    name: String(row.name),
    email: String(row.email),
    phone: row.phone ? String(row.phone) : null,
    role: baseRole,
    capabilities: getUserCapabilities(userId, baseRole),
    status: String(row.status) as 'active' | 'locked',
    mustChangePassword: Boolean(row.must_change_password),
    preferredLanguage: String(row.preferred_language) as 'en' | 'bn',
    createdAt: String(row.created_at),
  };

  next();
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    logSecurityEvent({
      event: 'UNAUTHORIZED_ACCESS_ATTEMPT',
      severity: 'warn',
      path: req.originalUrl,
      ip: req.ip || req.socket.remoteAddress || 'unknown',
    });
    res.status(401).json({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required. Please sign in to continue.',
      },
    });
    return;
  }
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      logSecurityEvent({
        event: 'UNAUTHORIZED_ROLE_ATTEMPT',
        severity: 'warn',
        path: req.originalUrl,
        ip: req.ip || req.socket.remoteAddress || 'unknown',
      });
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Authentication required.' },
      });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      logSecurityEvent({
        event: 'FORBIDDEN_ROLE_ACCESS',
        severity: 'high',
        actorUserId: req.user.id,
        path: req.originalUrl,
        ip: req.ip || req.socket.remoteAddress || 'unknown',
        details: { userRole: req.user.role, allowedRoles: allowedRoles.join(',') },
      });
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'You do not have permission to access this resource.',
        },
      });
      return;
    }
    next();
  };
}

export function userHasCapability(user: User | undefined, ...caps: CapabilityRole[]): boolean {
  if (!user) return false;
  const userCaps = user.capabilities ?? getUserCapabilities(user.id, user.role);
  if (userCaps.includes('super_admin') || user.role === 'admin') return true;
  return caps.some((c) => userCaps.includes(c));
}

export function requireCapability(...allowedCaps: CapabilityRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      logSecurityEvent({
        event: 'UNAUTHORIZED_CAPABILITY_ATTEMPT',
        severity: 'warn',
        path: req.originalUrl,
        ip: req.ip || req.socket.remoteAddress || 'unknown',
      });
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Authentication required.' },
      });
      return;
    }
    if (!userHasCapability(req.user, ...allowedCaps)) {
      logSecurityEvent({
        event: 'FORBIDDEN_CAPABILITY_ACCESS',
        severity: 'high',
        actorUserId: req.user.id,
        path: req.originalUrl,
        ip: req.ip || req.socket.remoteAddress || 'unknown',
        details: { requiredCapabilities: allowedCaps.join(',') },
      });
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Coordinator or administrator permission required.',
        },
      });
      return;
    }
    next();
  };
}

export function isOriginAllowedForHost(originHeader: string, expectedHost: string): boolean {
  if (!originHeader) return false;
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (expectedHost && parsed.host === expectedHost) return true;
    try {
      const configured = new URL(serverConfig.appUrl);
      if (parsed.origin === configured.origin) return true;
    } catch {
      // ignore invalid APP_URL
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * CSRF protection for mutating requests.
 * Rejects any cross-site Origin immediately, then verifies either same-origin
 * Origin/Referer, Bearer token, or X-Requested-With on cookie-authenticated calls.
 */
export function verifyCsrfOrigin(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  if (req.path.startsWith('/webhooks/')) {
    next();
    return;
  }

  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const explicitOrigin = String(req.headers.origin || '').trim();
  if (explicitOrigin && !isOriginAllowedForHost(explicitOrigin, expectedHost)) {
    logSecurityEvent({
      event: 'CSRF_ORIGIN_BLOCKED',
      severity: 'high',
      path: req.originalUrl,
      ip: req.ip || req.socket.remoteAddress || 'unknown',
      details: { origin: explicitOrigin },
    });
    res.status(403).json({
      error: {
        code: 'CSRF_ORIGIN_MISMATCH',
        message: 'Cross-site state-changing request blocked for security.',
      },
    });
    return;
  }

  const hasBearer =
    typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
  if (hasBearer) {
    next();
    return;
  }

  const hasSessionCookie = Boolean(req.headers.cookie && req.headers.cookie.includes(`${COOKIE_NAME}=`));
  if (!hasSessionCookie) {
    next();
    return;
  }

  const originOrReferer = explicitOrigin || String(req.headers.referer || '').trim();
  if (originOrReferer && isOriginAllowedForHost(originOrReferer, expectedHost)) {
    next();
    return;
  }

  const xRequestedWith = String(req.headers['x-requested-with'] || '');
  if (!explicitOrigin && xRequestedWith.toLowerCase() === 'xmlhttprequest') {
    next();
    return;
  }

  logSecurityEvent({
    event: 'CSRF_CHECK_FAILED',
    severity: 'warn',
    path: req.originalUrl,
    ip: req.ip || req.socket.remoteAddress || 'unknown',
  });

  res.status(403).json({
    error: {
      code: 'CSRF_ORIGIN_MISMATCH',
      message: 'Cross-site state-changing request blocked for security.',
    },
  });
}
