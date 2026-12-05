import { getDb } from '../../db/sqlite/client';

const SENSITIVE_KEY_PATTERN =
  /^(password|newPassword|currentPassword|passwordHash|token|sessionToken|idToken|refreshToken|secret|webhookSecret|sessionSecret|otp|otpCode|codeHash|cookie|authorization|apiKey|privateKey|sandboxCodeHint)$/i;

export function scrubSensitiveFields(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[redacted]';
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      out[key] = scrubSensitiveFields(val);
    } else if (typeof val === 'string' && val.length > 240) {
      out[key] = `${val.slice(0, 240)}...`;
    } else {
      out[key] = val;
    }
  }
  return out;
}

export function logAuditEvent(params: {
  actorUserId: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: Record<string, unknown>;
}): void {
  const db = getDb();
  const safeDetails = params.details ? JSON.stringify(scrubSensitiveFields(params.details)) : '{}';
  db.prepare(
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    params.actorUserId,
    params.action,
    params.entityType,
    params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
    safeDetails,
    new Date().toISOString(),
  );
}

export function logSecurityEvent(params: {
  event: string;
  severity: 'info' | 'warn' | 'high';
  actorUserId?: number | null;
  path?: string;
  ip?: string;
  details?: Record<string, unknown>;
}): void {
  const safeDetails = scrubSensitiveFields({
    ip: params.ip || 'unknown',
    path: params.path || undefined,
    ...(params.details || {}),
  });

  try {
    logAuditEvent({
      actorUserId: params.actorUserId ?? null,
      action: params.event,
      entityType: 'security',
      details: safeDetails,
    });
  } catch {
    // Never break request handling if audit storage is unavailable
  }

  if (process.env.NODE_ENV !== 'test') {
    console.warn(
      JSON.stringify({
        type: 'security_event',
        severity: params.severity,
        event: params.event,
        actorUserId: params.actorUserId ?? null,
        at: new Date().toISOString(),
        ...safeDetails,
      }),
    );
  }
}
