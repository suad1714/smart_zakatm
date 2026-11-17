import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { DEFAULT_ZAKAT_CONFIG } from '../src/domain/zakat';

dotenv.config();

export const serverConfig = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  webhookSecret: process.env.WEBHOOK_SECRET || crypto.randomBytes(32).toString('hex'),
  sqliteDbPath: process.env.SQLITE_DB_PATH || '.data/smart_zakat.db',
  paymentMode: (process.env.PAYMENT_MODE || 'sandbox') as 'sandbox' | 'live',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  sessionInactivityMs: 30 * 60 * 1000, // 30 minutes per SRS 6.3
  otpTtlMs: 5 * 60 * 1000, // 5 minutes per SRS 5.1
  lockoutDurationMs: 15 * 60 * 1000, // 15 minutes after 5 consecutive failures (BR-1)
  maxFailedLogins: 5,
  defaultZakatConfig: DEFAULT_ZAKAT_CONFIG,
};
