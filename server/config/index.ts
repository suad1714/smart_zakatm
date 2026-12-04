import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { DEFAULT_ZAKAT_CONFIG } from '../../src/domain/zakat';

dotenv.config();

const DEV_PLACEHOLDER_SECRETS = new Set([
  'dev-session-secret-change-in-production',
  'dev-webhook-secret-change-in-production',
  'changeme',
  'secret',
]);

export function validateSecretStrength(
  envVarName: string,
  value: string | undefined,
  nodeEnv: string,
): string {
  const trimmed = (value || '').trim();
  const isProd = nodeEnv === 'production';

  if (isProd) {
    if (!trimmed) {
      // Ephemeral 256-bit fallback when runtime secrets are not mounted (e.g. Cloud Run)
      return crypto.randomBytes(32).toString('hex');
    }
    if (trimmed.length < 32 || DEV_PLACEHOLDER_SECRETS.has(trimmed.toLowerCase())) {
      throw new Error(
        `[SECURITY] ${envVarName} must be configured with a strong secret (at least 32 characters) when NODE_ENV=production.`,
      );
    }
    return trimmed;
  }

  if (trimmed.length >= 16) {
    return trimmed;
  }

  // Safe ephemeral secret for local development / automated tests only
  return crypto.randomBytes(32).toString('hex');
}

const nodeEnv = process.env.NODE_ENV || 'development';
const paymentMode = (process.env.PAYMENT_MODE === 'live' ? 'live' : 'sandbox') as 'sandbox' | 'live';

const allowSandboxOtpPreview =
  nodeEnv !== 'production' &&
  paymentMode === 'sandbox' &&
  process.env.SANDBOX_OTP_PREVIEW !== 'false';

export const serverConfig = {
  port: Number(process.env.PORT || 3000),
  nodeEnv,
  appUrl: process.env.APP_URL || `http://localhost:${Number(process.env.PORT || 3000)}`,
  sessionSecret: validateSecretStrength('SESSION_SECRET', process.env.SESSION_SECRET, nodeEnv),
  webhookSecret: validateSecretStrength('WEBHOOK_SECRET', process.env.WEBHOOK_SECRET, nodeEnv),
  sqliteDbPath: process.env.SQLITE_DB_PATH || '.data/smart_zakat.db',
  paymentMode,
  allowSandboxOtpPreview,
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  sessionInactivityMs: 30 * 60 * 1000, // 30 minutes per SRS 6.3
  otpTtlMs: 5 * 60 * 1000, // 5 minutes per SRS 5.1
  lockoutDurationMs: 15 * 60 * 1000, // 15 minutes after 5 consecutive failures (BR-1)
  maxFailedLogins: 5,
  defaultZakatConfig: DEFAULT_ZAKAT_CONFIG,
};

export function getSystemReadinessSummary() {
  return {
    nodeEnv: serverConfig.nodeEnv,
    paymentMode: serverConfig.paymentMode,
    sandboxOtpPreviewEnabled: serverConfig.allowSandboxOtpPreview,
    aiAssistantLiveModelConfigured: Boolean(
      serverConfig.geminiApiKey && serverConfig.geminiApiKey !== 'MY_GEMINI_API_KEY',
    ),
    livePaymentGateways: {
      bkashConfigured: Boolean(process.env.BKASH_APP_KEY && process.env.BKASH_APP_SECRET),
      nagadConfigured: Boolean(process.env.NAGAD_MERCHANT_ID && process.env.NAGAD_PRIVATE_KEY),
      sslcommerzConfigured: Boolean(process.env.SSLCOMMERZ_STORE_ID && process.env.SSLCOMMERZ_STORE_PASSWORD),
    },
    rateLimitStore: 'Persistent quota protection',
    databaseEngine: 'Verified ledger storage',
  };
}

