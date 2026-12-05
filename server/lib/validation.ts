import { isSafeWebUrl, sanitizeCsvCell } from '../../src/lib/urlSafety';

export { isSafeWebUrl, sanitizeCsvCell };

export const ALLOWED_PAYMENT_METHODS = ['bkash', 'nagad', 'card', 'bank_transfer'] as const;
export type AllowedPaymentMethod = (typeof ALLOWED_PAYMENT_METHODS)[number];

export const ALLOWED_AUTOPAY_SCHEDULES = ['monthly', 'ramadan_last_10'] as const;

const COMMON_WEAK_PASSWORDS = new Set([
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password123',
  'qwerty123',
  'qwertyui',
  'admin123',
  'admin1234',
  'letmein1',
  'welcome1',
  'aaaaaaaa',
  '00000000',
]);

export class InputValidationError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
  ) {
    super(message);
  }
}

export function parsePositiveIntId(raw: unknown, label = 'record ID'): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new InputValidationError('INVALID_ID', `Valid positive ${label} is required.`, 400);
  }
  return n;
}

export function parseFiniteNumber(
  raw: unknown,
  label: string,
  options: { min?: number; max?: number; defaultValue?: number } = {},
): number {
  if (raw === undefined || raw === null || raw === '') {
    if (options.defaultValue !== undefined) return options.defaultValue;
    throw new InputValidationError('INVALID_NUMBER', `${label} is required.`, 400);
  }
  if (typeof raw === 'boolean') {
    throw new InputValidationError('INVALID_NUMBER', `${label} must be a valid number.`, 400);
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new InputValidationError('INVALID_NUMBER', `${label} must be a finite number.`, 400);
  }
  const min = options.min ?? 0;
  const max = options.max ?? 1_000_000_000;
  if (n < min || n > max) {
    throw new InputValidationError(
      'OUT_OF_RANGE',
      `${label} must be between ${min} and ${max}.`,
      400,
    );
  }
  return n;
}

export function parsePaginationParam(raw: unknown, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function validatePasswordStrength(password: unknown, label = 'Password'): string {
  if (typeof password !== 'string') {
    throw new InputValidationError('WEAK_PASSWORD', `${label} must be a valid string.`, 400);
  }
  if (password.length < 8) {
    throw new InputValidationError(
      'WEAK_PASSWORD',
      `${label} must be at least 8 characters long.`,
      400,
    );
  }
  if (password.length > 128) {
    throw new InputValidationError(
      'WEAK_PASSWORD',
      `${label} must not exceed 128 characters.`,
      400,
    );
  }
  if (!password.trim() || COMMON_WEAK_PASSWORDS.has(password.trim().toLowerCase())) {
    throw new InputValidationError(
      'WEAK_PASSWORD',
      `Please choose a stronger ${label.toLowerCase()} (avoid common or all-numeric defaults).`,
      400,
    );
  }
  return password;
}

export function validateSafeWebUrl(
  raw: unknown,
  options: { allowRelativePath?: boolean; fieldName?: string } = {},
): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (!isSafeWebUrl(s, { allowRelativePath: options.allowRelativePath })) {
    throw new InputValidationError(
      'INVALID_URL',
      `${options.fieldName || 'URL'} must be a valid http(s) link.`,
      400,
    );
  }
  return s;
}

export function validatePaymentMethod(raw: unknown, fieldName = 'payment method'): AllowedPaymentMethod {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (!(ALLOWED_PAYMENT_METHODS as readonly string[]).includes(clean)) {
    throw new InputValidationError(
      'INVALID_PAYMENT_METHOD',
      `Unsupported ${fieldName}. Choose bKash, Nagad, card, or bank transfer.`,
      400,
    );
  }
  return clean as AllowedPaymentMethod;
}
