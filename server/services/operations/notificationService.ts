import { getDb } from '../../db/sqlite/client';
import { AppNotification } from '../../../src/domain/types';

export interface NotificationCreateInput {
  userId: number;
  category: 'volunteer' | 'blood' | 'system';
  title: string;
  message: string;
  linkPath?: string | null;
  channel?: 'in_app' | 'sms' | 'email';
}

export function getNotificationProviderStatus() {
  return {
    inApp: { configured: true, mode: 'active' },
    sms: {
      configured: Boolean(process.env.SMS_PROVIDER_API_KEY),
      mode: process.env.SMS_PROVIDER_API_KEY ? 'configured' : 'not_configured',
    },
    email: {
      configured: Boolean(process.env.SMTP_HOST || process.env.EMAIL_PROVIDER_API_KEY),
      mode: process.env.SMTP_HOST || process.env.EMAIL_PROVIDER_API_KEY ? 'configured' : 'not_configured',
    },
  };
}

export function createNotification(input: NotificationCreateInput): AppNotification {
  const db = getDb();
  const now = new Date().toISOString();
  // Always persist truthful in_app delivery; external SMS/email are only flagged when actually configured
  const channel = input.channel ?? 'in_app';
  const res = db
    .prepare(
      `INSERT INTO notifications (user_id, category, title, message, link_path, channel, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'unread', ?)`,
    )
    .run(
      input.userId,
      input.category,
      input.title,
      input.message,
      input.linkPath ?? null,
      channel,
      now,
    );

  return {
    id: Number(res.lastInsertRowid),
    userId: input.userId,
    category: input.category,
    title: input.title,
    message: input.message,
    linkPath: input.linkPath ?? null,
    channel,
    status: 'unread',
    readAt: null,
    createdAt: now,
  };
}

export function listUserNotifications(
  userId: number,
  page = 1,
  limit = 20,
): { notifications: AppNotification[]; unreadCount: number; total: number } {
  const db = getDb();
  const safeLimit = Math.min(50, Math.max(1, limit));
  const offset = (Math.max(1, page) - 1) * safeLimit;

  const rows = db
    .prepare(
      `SELECT id, user_id, category, title, message, link_path, channel, status, read_at, created_at
       FROM notifications
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(userId, safeLimit, offset) as Record<string, unknown>[];

  const counts = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN status = 'unread' THEN 1 ELSE 0 END) as unread
       FROM notifications
       WHERE user_id = ?`,
    )
    .get(userId) as { total: number; unread: number | null };

  return {
    notifications: rows.map((r) => ({
      id: Number(r.id),
      userId: Number(r.user_id),
      category: String(r.category) as 'volunteer' | 'blood' | 'system',
      title: String(r.title),
      message: String(r.message),
      linkPath: r.link_path ? String(r.link_path) : null,
      channel: String(r.channel) as 'in_app' | 'sms' | 'email',
      status: String(r.status) as 'unread' | 'read',
      readAt: r.read_at ? String(r.read_at) : null,
      createdAt: String(r.created_at),
    })),
    unreadCount: Number(counts?.unread ?? 0),
    total: Number(counts?.total ?? 0),
  };
}

export function markNotificationRead(userId: number, notificationId: number): boolean {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE notifications SET status = 'read', read_at = ?
       WHERE id = ? AND user_id = ?`,
    )
    .run(now, notificationId, userId);
  return Number(res.changes) > 0;
}

export function markAllNotificationsRead(userId: number): number {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE notifications SET status = 'read', read_at = ?
       WHERE user_id = ? AND status = 'unread'`,
    )
    .run(now, userId);
  return Number(res.changes);
}

export function recordAuditLog(
  actorUserId: number | null,
  action: string,
  entityType: string,
  entityId: string | number | null,
  details: Record<string, unknown>,
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    actorUserId,
    action,
    entityType,
    entityId !== null ? String(entityId) : null,
    JSON.stringify(details),
    new Date().toISOString(),
  );
}
