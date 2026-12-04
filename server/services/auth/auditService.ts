import { getDb } from '../../db/sqlite/client';

export function logAuditEvent(params: {
  actorUserId: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: Record<string, unknown>;
}): void {
  const db = getDb();
  const safeDetails = params.details ? JSON.stringify(params.details) : '{}';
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
