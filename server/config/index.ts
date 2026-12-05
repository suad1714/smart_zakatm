import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { DEFAULT_ZAKAT_CONFIG } from '../../src/domain/zakat';
import type { PaymentMethod } from '../../src/domain/types';

dotenv.config({ quiet: true });

export type EnvironmentMode = 'development' | 'test' | 'production';
export type PaymentMode = 'disabled' | 'mock' | 'sandbox' | 'live';
export type GatewayId = 'bkash' | 'nagad' | 'sslcommerz';
export type ProviderAvailabilityMode = 'disabled' | 'mock' | 'sandbox' | 'live' | 'unavailable';

export interface EnvVarMetadata {
  name: string;
  classification:
    | 'always_required'
    | 'development_default'
    | 'production_required'
    | 'feature_dependent'
    | 'optional';
  sensitive: boolean;
  description: string;
}

export const ENV_VARIABLE_CATALOG: readonly EnvVarMetadata[] = [
  { name: 'NODE_ENV', classification: 'development_default', sensitive: false, description: 'Runtime mode (development | test | production).' },
  { name: 'PORT', classification: 'always_required', sensitive: false, description: 'HTTP listening port (default 3000).' },
  { name: 'APP_URL', classification: 'production_required', sensitive: false, description: 'Canonical HTTPS origin for CORS/SEO.' },
  { name: 'SESSION_SECRET', classification: 'production_required', sensitive: true, description: '32+ char secret for HMAC/session integrity.' },
  { name: 'SQLITE_DB_PATH', classification: 'development_default', sensitive: false, description: 'SQLite file path (dev default ./data/app.db or existing .data/smart_zakat.db).' },
  { name: 'SQLITE_PERSISTENT_STORAGE', classification: 'feature_dependent', sensitive: false, description: 'Set true only when SQLITE_DB_PATH is on a persistent volume in production.' },
  { name: 'PAYMENT_MODE', classification: 'development_default', sensitive: false, description: 'disabled | mock | sandbox | live (prod rejects mock).' },
  { name: 'WEBHOOK_SECRET', classification: 'feature_dependent', sensitive: true, description: 'Required when live/sandbox payment webhooks are enabled.' },
  { name: 'SANDBOX_OTP_PREVIEW', classification: 'development_default', sensitive: false, description: 'Always false in production; defaults to false unless explicitly true in dev.' },
  { name: 'VITE_ENABLE_STATIC_DEMO', classification: 'development_default', sensitive: false, description: 'Frontend static demo flag; must be false in production.' },
  { name: 'ADMIN_EMAIL', classification: 'feature_dependent', sensitive: false, description: 'Authorized sole administrator email.' },
  { name: 'ADMIN_INITIAL_PASSWORD', classification: 'feature_dependent', sensitive: true, description: 'One-time initial admin password (hashed on first seed only).' },
  { name: 'BKASH_APP_KEY', classification: 'feature_dependent', sensitive: true, description: 'bKash Tokenized Checkout app key.' },
  { name: 'BKASH_APP_SECRET', classification: 'feature_dependent', sensitive: true, description: 'bKash Tokenized Checkout app secret.' },
  { name: 'BKASH_USERNAME', classification: 'feature_dependent', sensitive: true, description: 'bKash merchant API username.' },
  { name: 'BKASH_PASSWORD', classification: 'feature_dependent', sensitive: true, description: 'bKash merchant API password.' },
  { name: 'NAGAD_MERCHANT_ID', classification: 'feature_dependent', sensitive: true, description: 'Nagad merchant ID.' },
  { name: 'NAGAD_PRIVATE_KEY', classification: 'feature_dependent', sensitive: true, description: 'Nagad RSA private key PEM.' },
  { name: 'NAGAD_PUBLIC_KEY', classification: 'feature_dependent', sensitive: false, description: 'Nagad payment gateway RSA public key PEM.' },
  { name: 'SSLCOMMERZ_STORE_ID', classification: 'feature_dependent', sensitive: true, description: 'SSLCommerz store ID.' },
  { name: 'SSLCOMMERZ_STORE_PASSWORD', classification: 'feature_dependent', sensitive: true, description: 'SSLCommerz store password.' },
  { name: 'GEMINI_API_KEY', classification: 'optional', sensitive: true, description: 'Server-side Gemini API key for AI Zakat Assistant.' },
  { name: 'SQL_HOST', classification: 'feature_dependent', sensitive: false, description: 'Cloud SQL PostgreSQL host/socket path.' },
  { name: 'SQL_DB_NAME', classification: 'feature_dependent', sensitive: false, description: 'Cloud SQL database name.' },
  { name: 'SQL_USER', classification: 'feature_dependent', sensitive: true, description: 'Cloud SQL username.' },
  { name: 'SQL_PASSWORD', classification: 'feature_dependent', sensitive: true, description: 'Cloud SQL password.' },
  { name: 'FIREBASE_PROJECT_ID', classification: 'optional', sensitive: false, description: 'Firebase project ID for Google Sign-In verification.' },
  { name: 'OTP_PROVIDER', classification: 'optional', sensitive: false, description: 'External SMS/Email OTP gateway identifier when configured.' },
];

const DEV_PLACEHOLDER_SECRETS = new Set([
  'dev-session-secret-change-in-production',
  'dev-webhook-secret-change-in-production',
  'changeme',
  'secret',
  'replace-me',
  'example-secret',
]);

export function normalizeNodeEnv(rawEnv = process.env.NODE_ENV): EnvironmentMode {
  const clean = (rawEnv || '').trim().toLowerCase();
  if (clean === 'production') return 'production';
  if (clean === 'test') return 'test';
  return 'development';
}

export function validateSecretStrength(
  envVarName: string,
  value: string | undefined,
  nodeEnv: string,
): string {
  const trimmed = (value || '').trim();
  const isProd = nodeEnv === 'production';

  if (isProd) {
    if (!trimmed || trimmed.length < 32 || DEV_PLACEHOLDER_SECRETS.has(trimmed.toLowerCase())) {
      throw new Error(
        `[SECURITY] ${envVarName} must be set to a cryptographically strong random secret (at least 32 characters) when NODE_ENV=production. Generate one with: openssl rand -hex 32`,
      );
    }
    return trimmed;
  }

  if (trimmed.length >= 16 && !DEV_PLACEHOLDER_SECRETS.has(trimmed.toLowerCase())) {
    return trimmed;
  }

  // Ephemeral 256-bit secret for isolated development/test only (never reused in production)
  return crypto.randomBytes(32).toString('hex');
}

export function resolveWebhookSecret(
  value: string | undefined,
  nodeEnv: EnvironmentMode,
  paymentMode: PaymentMode,
): { secret: string | null; source: 'env' | 'ephemeral_mock' | 'disabled' } {
  const trimmed = (value || '').trim();
  const externalPaymentsActive = paymentMode === 'live' || paymentMode === 'sandbox';

  if (trimmed) {
    if (
      (nodeEnv === 'production' && trimmed.length < 32) ||
      trimmed.length < 16 ||
      DEV_PLACEHOLDER_SECRETS.has(trimmed.toLowerCase())
    ) {
      throw new Error(
        '[SECURITY] WEBHOOK_SECRET is too weak or uses a placeholder value. Provide at least 32 random characters (openssl rand -hex 32).',
      );
    }
    return { secret: trimmed, source: 'env' };
  }

  if (nodeEnv === 'production' && externalPaymentsActive) {
    throw new Error(
      `[SECURITY] WEBHOOK_SECRET is required in production when PAYMENT_MODE=${paymentMode}. Configure WEBHOOK_SECRET (openssl rand -hex 32) or set PAYMENT_MODE=disabled.`,
    );
  }

  if (nodeEnv !== 'production' && (paymentMode === 'mock' || paymentMode === 'sandbox')) {
    return { secret: crypto.randomBytes(32).toString('hex'), source: 'ephemeral_mock' };
  }

  return { secret: null, source: 'disabled' };
}

export function resolvePaymentMode(rawMode: string | undefined, nodeEnv: EnvironmentMode): PaymentMode {
  const clean = (rawMode || '').trim().toLowerCase();
  if (!clean) {
    return nodeEnv === 'production' ? 'disabled' : 'mock';
  }
  if (clean === 'disabled' || clean === 'mock' || clean === 'sandbox' || clean === 'live') {
    if (nodeEnv === 'production' && clean === 'mock') {
      throw new Error(
        '[SECURITY] PAYMENT_MODE=mock cannot be used when NODE_ENV=production. Use PAYMENT_MODE=disabled, sandbox, or live.',
      );
    }
    return clean;
  }
  throw new Error(
    `[CONFIG] Invalid PAYMENT_MODE "${clean}". Allowed values: disabled, mock, sandbox, live.`,
  );
}

export function resolveSqliteDbPath(rawPath = process.env.SQLITE_DB_PATH): string {
  const trimmed = (rawPath || '').trim();
  if (trimmed) {
    return trimmed;
  }
  // Preserve existing workspace database if present before defaulting new installs to ./data/app.db
  const legacyPath = path.resolve('.data/smart_zakat.db');
  if (fs.existsSync(legacyPath)) {
    return '.data/smart_zakat.db';
  }
  return './data/app.db';
}

export interface GatewayCredentialCheck {
  id: GatewayId;
  displayName: string;
  configured: boolean;
  enabledFlag: boolean;
  sandboxMode: boolean;
  missingFields: string[];
}

function isEnabledFlag(raw: string | undefined, defaultValue = true): boolean {
  const clean = (raw || '').trim().toLowerCase();
  if (clean === 'false' || clean === '0' || clean === 'off' || clean === 'no') return false;
  if (clean === 'true' || clean === '1' || clean === 'on' || clean === 'yes') return true;
  return defaultValue;
}

export function normalizePemKey(raw: string | undefined): string {
  return (raw || '').trim().replace(/\\n/g, '\n');
}

export function inspectPaymentGateways(
  env: Record<string, string | undefined> = process.env,
  globalPaymentMode: PaymentMode = serverConfig?.paymentMode ?? 'mock',
): Record<GatewayId, GatewayCredentialCheck> {
  const bkashMissing: string[] = [];
  if (!env.BKASH_APP_KEY?.trim()) bkashMissing.push('BKASH_APP_KEY');
  if (!env.BKASH_APP_SECRET?.trim()) bkashMissing.push('BKASH_APP_SECRET');
  if (!env.BKASH_USERNAME?.trim()) bkashMissing.push('BKASH_USERNAME');
  if (!env.BKASH_PASSWORD?.trim()) bkashMissing.push('BKASH_PASSWORD');

  const nagadMissing: string[] = [];
  if (!env.NAGAD_MERCHANT_ID?.trim()) nagadMissing.push('NAGAD_MERCHANT_ID');
  const nagadPrivateKey = normalizePemKey(env.NAGAD_PRIVATE_KEY);
  if (!nagadPrivateKey || nagadPrivateKey.length < 64) {
    nagadMissing.push('NAGAD_PRIVATE_KEY');
  }

  const sslMissing: string[] = [];
  if (!env.SSLCOMMERZ_STORE_ID?.trim()) sslMissing.push('SSLCOMMERZ_STORE_ID');
  if (!env.SSLCOMMERZ_STORE_PASSWORD?.trim()) sslMissing.push('SSLCOMMERZ_STORE_PASSWORD');

  const defaultSandbox = globalPaymentMode === 'sandbox' || globalPaymentMode === 'mock';

  return {
    bkash: {
      id: 'bkash',
      displayName: 'bKash',
      configured: bkashMissing.length === 0,
      enabledFlag: isEnabledFlag(env.BKASH_ENABLED, true),
      sandboxMode: isEnabledFlag(env.BKASH_SANDBOX, defaultSandbox),
      missingFields: bkashMissing,
    },
    nagad: {
      id: 'nagad',
      displayName: 'Nagad',
      configured: nagadMissing.length === 0,
      enabledFlag: isEnabledFlag(env.NAGAD_ENABLED, true),
      sandboxMode: isEnabledFlag(env.NAGAD_SANDBOX, defaultSandbox),
      missingFields: nagadMissing,
    },
    sslcommerz: {
      id: 'sslcommerz',
      displayName: 'SSLCommerz',
      configured: sslMissing.length === 0,
      enabledFlag: isEnabledFlag(env.SSLCOMMERZ_ENABLED, true),
      sandboxMode: isEnabledFlag(env.SSLCOMMERZ_SANDBOX, defaultSandbox),
      missingFields: sslMissing,
    },
  };
}

export interface GatewayPublicStatus {
  id: GatewayId;
  displayName: string;
  configured: boolean;
  enabled: boolean;
  mode: ProviderAvailabilityMode;
  available: boolean;
  isTestMode: boolean;
  message: string;
}

export interface PaymentMethodPublicStatus {
  id: PaymentMethod;
  gatewayId: GatewayId;
  label: string;
  mode: ProviderAvailabilityMode;
  available: boolean;
  isTestMode: boolean;
  message: string;
}

export function getPaymentAvailability(
  env: Record<string, string | undefined> = process.env,
  nodeEnv: EnvironmentMode = normalizeNodeEnv(env.NODE_ENV),
  paymentMode: PaymentMode = resolvePaymentMode(env.PAYMENT_MODE, nodeEnv),
): {
  paymentMode: PaymentMode;
  anyAvailable: boolean;
  globalNotice: string;
  providers: Record<GatewayId, GatewayPublicStatus>;
  methods: PaymentMethodPublicStatus[];
} {
  const checks = inspectPaymentGateways(env, paymentMode);

  const buildGatewayStatus = (check: GatewayCredentialCheck): GatewayPublicStatus => {
    if (paymentMode === 'disabled' || !check.enabledFlag) {
      return {
        id: check.id,
        displayName: check.displayName,
        configured: check.configured,
        enabled: false,
        mode: 'disabled',
        available: false,
        isTestMode: false,
        message: 'Payment method temporarily unavailable.',
      };
    }

    if (paymentMode === 'mock') {
      if (nodeEnv === 'production') {
        return {
          id: check.id,
          displayName: check.displayName,
          configured: check.configured,
          enabled: false,
          mode: 'unavailable',
          available: false,
          isTestMode: false,
          message: 'Payment method temporarily unavailable.',
        };
      }
      return {
        id: check.id,
        displayName: check.displayName,
        configured: check.configured,
        enabled: true,
        mode: 'mock',
        available: true,
        isTestMode: true,
        message: 'Test payment — no real money will be transferred.',
      };
    }

    if (paymentMode === 'sandbox') {
      if (check.configured) {
        return {
          id: check.id,
          displayName: check.displayName,
          configured: true,
          enabled: true,
          mode: 'sandbox',
          available: true,
          isTestMode: true,
          message: 'Provider sandbox test mode — test credentials only.',
        };
      }
      // In non-production dev/test, allow safe isolated mock fallback when provider sandbox keys aren't mounted yet
      if (nodeEnv !== 'production') {
        return {
          id: check.id,
          displayName: check.displayName,
          configured: false,
          enabled: true,
          mode: 'mock',
          available: true,
          isTestMode: true,
          message: 'Test payment — no real money will be transferred.',
        };
      }
      return {
        id: check.id,
        displayName: check.displayName,
        configured: false,
        enabled: true,
        mode: 'unavailable',
        available: false,
        isTestMode: false,
        message: 'Payment method temporarily unavailable.',
      };
    }

    // paymentMode === 'live'
    if (check.configured) {
      return {
        id: check.id,
        displayName: check.displayName,
        configured: true,
        enabled: true,
        mode: 'live',
        available: true,
        isTestMode: false,
        message: 'Live verified gateway.',
      };
    }

    return {
      id: check.id,
      displayName: check.displayName,
      configured: false,
      enabled: true,
      mode: 'unavailable',
      available: false,
      isTestMode: false,
      message: 'Payment method temporarily unavailable.',
    };
  };

  const providers: Record<GatewayId, GatewayPublicStatus> = {
    bkash: buildGatewayStatus(checks.bkash),
    nagad: buildGatewayStatus(checks.nagad),
    sslcommerz: buildGatewayStatus(checks.sslcommerz),
  };

  const methods: PaymentMethodPublicStatus[] = [
    {
      id: 'bkash',
      gatewayId: 'bkash',
      label: 'bKash',
      mode: providers.bkash.mode,
      available: providers.bkash.available,
      isTestMode: providers.bkash.isTestMode,
      message: providers.bkash.message,
    },
    {
      id: 'nagad',
      gatewayId: 'nagad',
      label: 'Nagad',
      mode: providers.nagad.mode,
      available: providers.nagad.available,
      isTestMode: providers.nagad.isTestMode,
      message: providers.nagad.message,
    },
    {
      id: 'card',
      gatewayId: 'sslcommerz',
      label: 'Card (SSLCommerz)',
      mode: providers.sslcommerz.mode,
      available: providers.sslcommerz.available,
      isTestMode: providers.sslcommerz.isTestMode,
      message: providers.sslcommerz.message,
    },
    {
      id: 'bank_transfer',
      gatewayId: 'sslcommerz',
      label: 'Bank Transfer (SSLCommerz)',
      mode: providers.sslcommerz.mode,
      available: providers.sslcommerz.available,
      isTestMode: providers.sslcommerz.isTestMode,
      message: providers.sslcommerz.message,
    },
  ];

  const anyAvailable = methods.some((m) => m.available);
  let globalNotice = 'Payment methods are currently unavailable.';
  if (paymentMode === 'mock') {
    globalNotice = 'Test payment — no real money will be transferred.';
  } else if (paymentMode === 'sandbox') {
    globalNotice = anyAvailable
      ? 'Sandbox test mode active — no real funds are debited.'
      : 'Payment method temporarily unavailable.';
  } else if (paymentMode === 'live') {
    globalNotice = anyAvailable
      ? 'Verified live payment gateways active.'
      : 'Payment method temporarily unavailable.';
  }

  return {
    paymentMode,
    anyAvailable,
    globalNotice,
    providers,
    methods,
  };
}

export function isCloudSqlConfiguredEnv(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(
    env.SQL_HOST?.trim() &&
      env.SQL_USER?.trim() &&
      env.SQL_PASSWORD?.trim() &&
      env.SQL_DB_NAME?.trim(),
  );
}

export function assertProductionGuardrails(
  env: Record<string, string | undefined> = process.env,
): void {
  const nodeEnv = normalizeNodeEnv(env.NODE_ENV);
  if (nodeEnv !== 'production') return;

  // 1. Validate strong SESSION_SECRET (throws if missing or weak)
  validateSecretStrength('SESSION_SECRET', env.SESSION_SECRET, nodeEnv);

  // 2. Forbid development-only flags in production
  if (env.SANDBOX_OTP_PREVIEW === 'true') {
    throw new Error('[SECURITY] SANDBOX_OTP_PREVIEW=true is strictly forbidden in production.');
  }
  if (env.VITE_ENABLE_STATIC_DEMO === 'true') {
    throw new Error('[SECURITY] VITE_ENABLE_STATIC_DEMO=true is strictly forbidden in production.');
  }
  if (env.DEBUG === 'true' || env.ENABLE_DEBUG_MODE === 'true') {
    throw new Error('[SECURITY] Debug mode must be disabled when NODE_ENV=production.');
  }

  // 3. Payment mode & enabled gateway validation
  const paymentMode = resolvePaymentMode(env.PAYMENT_MODE, nodeEnv);
  resolveWebhookSecret(env.WEBHOOK_SECRET, nodeEnv, paymentMode);

  if (paymentMode === 'live' || paymentMode === 'sandbox') {
    const availability = getPaymentAvailability(env, nodeEnv, paymentMode);
    if (!availability.anyAvailable) {
      throw new Error(
        `[CONFIG] PAYMENT_MODE=${paymentMode} in production requires at least one enabled gateway with valid credentials (bKash, Nagad, or SSLCommerz), or set PAYMENT_MODE=disabled.`,
      );
    }
  }

  // 4. Persistent database safeguard for stateless container runtimes
  const hasCloudSql = isCloudSqlConfiguredEnv(env);
  const confirmedPersistentSqlite = env.SQLITE_PERSISTENT_STORAGE === 'true';
  if (!hasCloudSql && !confirmedPersistentSqlite) {
    throw new Error(
      '[CONFIG] Production database persistence check failed: configure Cloud SQL (SQL_HOST, SQL_DB_NAME, SQL_USER, SQL_PASSWORD) or confirm a persistent mounted volume by setting SQLITE_PERSISTENT_STORAGE=true.',
    );
  }
}

const nodeEnv = normalizeNodeEnv(process.env.NODE_ENV);
const paymentMode = resolvePaymentMode(process.env.PAYMENT_MODE, nodeEnv);
const sessionSecretProvided = Boolean((process.env.SESSION_SECRET || '').trim());
const sessionSecret = validateSecretStrength('SESSION_SECRET', process.env.SESSION_SECRET, nodeEnv);
const webhookResolution = resolveWebhookSecret(process.env.WEBHOOK_SECRET, nodeEnv, paymentMode);

// Strictly disabled in production AND defaults to disabled (false) unless explicitly enabled in dev/test
const allowSandboxOtpPreview =
  nodeEnv !== 'production' &&
  (paymentMode === 'mock' || paymentMode === 'sandbox') &&
  process.env.SANDBOX_OTP_PREVIEW === 'true';

export const serverConfig = {
  port: Number(process.env.PORT || 3000),
  nodeEnv,
  appUrl: (process.env.APP_URL || `http://localhost:${Number(process.env.PORT || 3000)}`).trim(),
  sessionSecret,
  sessionSecretSource: (sessionSecretProvided ? 'env' : 'ephemeral_dev') as 'env' | 'ephemeral_dev',
  webhookSecret: webhookResolution.secret,
  webhookSecretSource: webhookResolution.source,
  sqliteDbPath: resolveSqliteDbPath(process.env.SQLITE_DB_PATH),
  paymentMode,
  allowSandboxOtpPreview,
  staticDemoEnabled: nodeEnv !== 'production' && process.env.VITE_ENABLE_STATIC_DEMO === 'true',
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  otpProviderConfigured: Boolean((process.env.OTP_PROVIDER || '').trim()),
  sessionInactivityMs: 30 * 60 * 1000, // 30 minutes per SRS 6.3
  otpTtlMs: 5 * 60 * 1000, // 5 minutes per SRS 5.1
  lockoutDurationMs: 15 * 60 * 1000, // 15 minutes after 5 consecutive failures (BR-1)
  maxFailedLogins: 5,
  defaultZakatConfig: DEFAULT_ZAKAT_CONFIG,
};

export function logStartupConfigurationNotice(): void {
  const availability = getPaymentAvailability(process.env, serverConfig.nodeEnv, serverConfig.paymentMode);
  console.info(
    `[Manobshetu Config] env=${serverConfig.nodeEnv} | paymentMode=${serverConfig.paymentMode} | sqlite=${serverConfig.sqliteDbPath} | otpPreview=${serverConfig.allowSandboxOtpPreview ? 'dev-enabled' : 'disabled'} | webhooks=${serverConfig.webhookSecret ? serverConfig.webhookSecretSource : 'disabled'}`,
  );
  if (serverConfig.nodeEnv !== 'production' && serverConfig.sessionSecretSource === 'ephemeral_dev') {
    console.warn(
      '[Manobshetu Config] Using ephemeral development SESSION_SECRET. Existing browser sessions will expire on server restart until SESSION_SECRET is configured.',
    );
  }
  if (!availability.anyAvailable && serverConfig.paymentMode !== 'disabled') {
    console.warn('[Manobshetu Config] No live payment gateway credentials configured; real gateways remain unavailable.');
  }
}

export function getSystemReadinessSummary(extra?: {
  adminConfigured?: boolean;
  adminSetupPending?: boolean;
  adminMustChangePassword?: boolean;
}) {
  const availability = getPaymentAvailability(process.env, serverConfig.nodeEnv, serverConfig.paymentMode);
  const cloudSqlConfigured = isCloudSqlConfiguredEnv(process.env);
  const firebaseProjectConfigured = Boolean((process.env.FIREBASE_PROJECT_ID || '').trim());

  return {
    nodeEnv: serverConfig.nodeEnv,
    paymentMode: serverConfig.paymentMode,
    sandboxOtpPreviewEnabled: serverConfig.allowSandboxOtpPreview,
    otpProviderConfigured: serverConfig.otpProviderConfigured,
    staticDemoDisabled: !serverConfig.staticDemoEnabled,
    sessionConfigured: serverConfig.sessionSecretSource === 'env',
    sessionStatus:
      serverConfig.sessionSecretSource === 'env'
        ? 'Configured (Server Environment)'
        : 'Ephemeral Development Secret (Resets on Restart)',
    webhookConfigured: Boolean(serverConfig.webhookSecret),
    webhookStatus:
      serverConfig.webhookSecretSource === 'env'
        ? 'Configured (HMAC-SHA256 Verified)'
        : serverConfig.webhookSecretSource === 'ephemeral_mock'
          ? 'Isolated Mock Callback Verification'
          : 'Disabled (Awaiting WEBHOOK_SECRET)',
    authStatus: {
      adminInitialized: extra?.adminConfigured ?? false,
      adminSetupPending: extra?.adminSetupPending ?? false,
      adminMustChangePassword: extra?.adminMustChangePassword ?? false,
      firebaseConfigured: firebaseProjectConfigured,
    },
    aiAssistantLiveModelConfigured: Boolean(
      serverConfig.geminiApiKey && serverConfig.geminiApiKey !== 'MY_GEMINI_API_KEY',
    ),
    livePaymentGateways: {
      bkashConfigured: availability.providers.bkash.configured,
      nagadConfigured: availability.providers.nagad.configured,
      sslcommerzConfigured: availability.providers.sslcommerz.configured,
    },
    gatewayDetails: availability.providers,
    rateLimitStore: 'Persistent quota protection',
    databaseEngine: cloudSqlConfigured
      ? 'SQLite + Cloud SQL (PostgreSQL) Connected'
      : 'SQLite Local Store',
    databaseStatus: {
      sqlitePathConfigured: Boolean(serverConfig.sqliteDbPath),
      cloudSqlConfigured,
      persistentStorageConfirmed: cloudSqlConfigured || process.env.SQLITE_PERSISTENT_STORAGE === 'true',
    },
  };
}
