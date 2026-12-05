import crypto from 'node:crypto';
import { Request, Response, Router } from 'express';
import { serverConfig } from '../../config';
import { AuthenticatedRequest } from '../../middleware/auth';
import { createRateLimiter } from '../../middleware/rateLimit';
import { getDb } from '../../db/sqlite/client';
import { askZakatAssistant } from '../../services/zakat/aiService';

const router = Router();
const GUEST_COOKIE_NAME = 'sz_guest';
const GUEST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const aiLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  keyPrefix: 'ai_assistant',
});

function signGuestId(guestId: string): string {
  const sig = crypto
    .createHmac('sha256', serverConfig.sessionSecret)
    .update(guestId)
    .digest('hex')
    .slice(0, 32);
  return `${guestId}.${sig}`;
}

function verifySignedGuestCookie(rawCookieValue: string | undefined): string | null {
  if (!rawCookieValue) return null;
  const dotIdx = rawCookieValue.indexOf('.');
  if (dotIdx <= 0) return null;
  const guestId = rawCookieValue.slice(0, dotIdx);
  if (!/^[a-f0-9]{16,32}$/.test(guestId)) return null;
  const expected = signGuestId(guestId);
  const a = Buffer.from(rawCookieValue, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return guestId;
}

function readGuestCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === GUEST_COOKIE_NAME) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return undefined;
}

function setGuestCookie(req: Request, res: Response, guestId: string): void {
  const https =
    req.secure || req.headers['x-forwarded-proto'] === 'https' || serverConfig.nodeEnv === 'production';
  res.cookie(GUEST_COOKIE_NAME, signGuestId(guestId), {
    httpOnly: true,
    sameSite: https ? 'none' : 'lax',
    secure: https,
    maxAge: GUEST_MAX_AGE_MS,
    path: '/',
  });
}

function resolveSessionKey(req: AuthenticatedRequest, res: Response, createIfMissing: boolean): string | null {
  if (req.user) return `user:${req.user.id}`;
  const existingGuestId = verifySignedGuestCookie(readGuestCookie(req));
  if (existingGuestId) {
    return `guest:${existingGuestId}`;
  }
  if (!createIfMissing) {
    return null;
  }
  const freshId = crypto.randomBytes(12).toString('hex');
  setGuestCookie(req, res, freshId);
  return `guest:${freshId}`;
}

router.get('/knowledge', (req, res) => {
  const lang = req.query.language === 'bn' ? 'bn' : 'en';
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, topic, language, title, content, source, version
       FROM approved_knowledge_items
       WHERE scholar_approval_status = 'approved' AND language = ?
       ORDER BY id ASC`,
    )
    .all(lang) as Record<string, unknown>[];

  res.json({
    items: rows.map((r) => ({
      id: Number(r.id),
      topic: String(r.topic),
      language: String(r.language),
      title: String(r.title),
      content: String(r.content),
      source: String(r.source),
      version: String(r.version),
    })),
  });
});

router.get('/conversations/latest', (req: AuthenticatedRequest, res) => {
  const sessionKey = resolveSessionKey(req, res, false);
  if (!sessionKey) {
    res.json({ conversationId: null, messages: [] });
    return;
  }

  const db = getDb();
  const conv = db
    .prepare(
      `SELECT * FROM ai_conversations WHERE user_or_session = ? AND status = 'active' ORDER BY id DESC LIMIT 1`,
    )
    .get(sessionKey) as Record<string, unknown> | undefined;

  if (!conv) {
    res.json({ conversationId: null, messages: [] });
    return;
  }

  const msgRows = db
    .prepare('SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC')
    .all(Number(conv.id)) as Record<string, unknown>[];

  res.json({
    conversationId: Number(conv.id),
    messages: msgRows.map((m) => ({
      id: Number(m.id),
      conversationId: Number(m.conversation_id),
      role: String(m.role),
      messageText: String(m.message_text),
      safetyFlag: m.safety_flag ? String(m.safety_flag) : null,
      citations: m.citations_json ? JSON.parse(String(m.citations_json)) : [],
      escalateToScholar: Boolean(m.escalate_to_scholar),
      createdAt: String(m.created_at),
    })),
  });
});

router.post('/ask', aiLimiter, async (req: AuthenticatedRequest, res) => {
  const rawQuestion = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  const question = rawQuestion.slice(0, 800);
  const language = req.body?.language === 'bn' ? 'bn' : 'en';

  const rawNet = Number(req.body?.calculatorSummary?.netWealth);
  const rawDue = Number(req.body?.calculatorSummary?.zakatDue);
  const calculatorSummary =
    req.body?.calculatorSummary &&
    Number.isFinite(rawNet) &&
    Number.isFinite(rawDue) &&
    rawNet >= 0 &&
    rawDue >= 0
      ? {
          netWealth: Math.min(100_000_000_000, Math.round(rawNet)),
          zakatDue: Math.min(100_000_000_000, Math.round(rawDue)),
        }
      : null;

  if (question.length < 2) {
    res.status(400).json({
      error: {
        code: 'EMPTY_QUESTION',
        message: 'Please enter a question about Zakat or how to use Smart Zakat.',
      },
    });
    return;
  }

  const db = getDb();
  const sessionKey = resolveSessionKey(req, res, true)!;
  const now = new Date().toISOString();

  let conv = db
    .prepare(
      `SELECT id FROM ai_conversations WHERE user_or_session = ? AND status = 'active' ORDER BY id DESC LIMIT 1`,
    )
    .get(sessionKey) as { id: number } | undefined;

  if (!conv) {
    const inserted = db
      .prepare(
        `INSERT INTO ai_conversations (user_or_session, language_code, status, created_at)
         VALUES (?, ?, 'active', ?)`,
      )
      .run(sessionKey, language, now);
    conv = { id: Number(inserted.lastInsertRowid) };
  }

  const userMsgInsert = db
    .prepare(
      `INSERT INTO ai_messages (conversation_id, role, message_text, safety_flag, citations_json, escalate_to_scholar, created_at)
       VALUES (?, 'user', ?, NULL, '[]', 0, ?)`,
    )
    .run(conv.id, question, now);

  const aiReply = await askZakatAssistant({
    question,
    language,
    calculatorSummary,
  });

  const replyTime = new Date().toISOString();
  const safetyFlag = aiReply.usedFallback ? 'fallback_static_kb' : aiReply.escalateToScholar ? 'scholar_escalation' : 'ok';

  const assistantMsgInsert = db
    .prepare(
      `INSERT INTO ai_messages (conversation_id, role, message_text, safety_flag, citations_json, escalate_to_scholar, created_at)
       VALUES (?, 'assistant', ?, ?, ?, ?, ?)`,
    )
    .run(
      conv.id,
      aiReply.answer,
      safetyFlag,
      JSON.stringify(aiReply.citations),
      aiReply.escalateToScholar ? 1 : 0,
      replyTime,
    );

  res.json({
    conversationId: conv.id,
    userMessage: {
      id: Number(userMsgInsert.lastInsertRowid),
      conversationId: conv.id,
      role: 'user',
      messageText: question,
      safetyFlag: null,
      citations: [],
      escalateToScholar: false,
      createdAt: now,
    },
    assistantMessage: {
      id: Number(assistantMsgInsert.lastInsertRowid),
      conversationId: conv.id,
      role: 'assistant',
      messageText: aiReply.answer,
      safetyFlag,
      citations: aiReply.citations,
      escalateToScholar: aiReply.escalateToScholar,
      createdAt: replyTime,
    },
    usedFallback: aiReply.usedFallback,
  });
});

router.post('/conversations/clear', (req: AuthenticatedRequest, res) => {
  const sessionKey = resolveSessionKey(req, res, false);
  if (sessionKey) {
    const db = getDb();
    db.prepare(`UPDATE ai_conversations SET status = 'cleared' WHERE user_or_session = ?`).run(
      sessionKey,
    );
  }
  res.json({ cleared: true });
});

router.delete('/conversations', (req: AuthenticatedRequest, res) => {
  const sessionKey = resolveSessionKey(req, res, false);
  if (sessionKey) {
    const db = getDb();
    db.prepare(`UPDATE ai_conversations SET status = 'cleared' WHERE user_or_session = ?`).run(
      sessionKey,
    );
  }
  res.json({ cleared: true });
});

export default router;
