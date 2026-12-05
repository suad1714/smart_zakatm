import { NextFunction, Request, Response } from 'express';
import { getDb } from '../db/sqlite/client';

let cleanupCounter = 0;

export function consumeRateLimit(
  bucketKey: string,
  windowMs: number,
  maxRequests: number,
  now = Date.now(),
): {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfterSec: number;
} {
  const db = getDb();

  db.exec('BEGIN IMMEDIATE');
  try {
    // Periodic lightweight cleanup of expired buckets
    cleanupCounter += 1;
    if (cleanupCounter % 50 === 0) {
      db.prepare('DELETE FROM rate_limit_buckets WHERE reset_at <= ?').run(now);
    }

    const existing = db
      .prepare('SELECT count, reset_at FROM rate_limit_buckets WHERE bucket_key = ?')
      .get(bucketKey) as { count: number; reset_at: number } | undefined;

    if (!existing || existing.reset_at <= now) {
      const resetAt = now + windowMs;
      db.prepare(
        `INSERT INTO rate_limit_buckets (bucket_key, count, reset_at)
         VALUES (?, 1, ?)
         ON CONFLICT(bucket_key) DO UPDATE SET count = 1, reset_at = excluded.reset_at`,
      ).run(bucketKey, resetAt);
      db.exec('COMMIT');
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - 1),
        resetAt,
        retryAfterSec: 0,
      };
    }

    if (existing.count >= maxRequests) {
      db.exec('COMMIT');
      const retryAfterSec = Math.max(1, Math.ceil((existing.reset_at - now) / 1000));
      return {
        allowed: false,
        remaining: 0,
        resetAt: existing.reset_at,
        retryAfterSec,
      };
    }

    const nextCount = existing.count + 1;
    db.prepare('UPDATE rate_limit_buckets SET count = ? WHERE bucket_key = ?').run(
      nextCount,
      bucketKey,
    );
    db.exec('COMMIT');
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - nextCount),
      resetAt: existing.reset_at,
      retryAfterSec: 0,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  keyFn?: (req: Request) => string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const customPart = options.keyFn ? options.keyFn(req) : ip;
    const key = `${options.keyPrefix}:${customPart}`;
    const decision = consumeRateLimit(key, options.windowMs, options.maxRequests);

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(decision.resetAt / 1000)));

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSec));
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: `Too many requests. Please wait ${decision.retryAfterSec} seconds before trying again.`,
        },
      });
      return;
    }

    next();
  };
}
