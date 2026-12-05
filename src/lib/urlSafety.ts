/**
 * Validates that a URL uses an explicit safe web scheme (http/https) or,
 * when permitted, an app-relative path starting with a single slash.
 * Blocks javascript:, data:, vbscript:, file:, and protocol-relative // links.
 */
export function isSafeWebUrl(
  raw: string | null | undefined,
  options: { allowRelativePath?: boolean } = {},
): boolean {
  const s = String(raw ?? '').trim();
  if (!s) return false;
  if (/[\u0000-\u001F\u007F]/.test(s)) return false;

  if (options.allowRelativePath && s.startsWith('/') && !s.startsWith('//')) {
    return true;
  }

  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and quotes RFC-4180 CSV cells.
 */
export function sanitizeCsvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[ \t\r]*[=+\-@]|^[\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}
