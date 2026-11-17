import { LanguageCode } from '../domain/types';

const BENGALI_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function toBanglaDigits(input: string): string {
  return input.replace(/\d/g, (d) => BENGALI_DIGITS[Number(d)] ?? d);
}

export function formatNumber(value: number, lang: LanguageCode): string {
  const rounded = Math.round(Number.isFinite(value) ? value : 0);
  const formatted = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0,
  }).format(rounded);
  return lang === 'bn' ? toBanglaDigits(formatted) : formatted;
}

export function formatBdt(value: number, lang: LanguageCode): string {
  const num = formatNumber(value, lang);
  return `BDT ${num}`;
}

function formatBdDecimal(num: number): string {
  const rounded = Math.round(num * 100) / 100;
  return String(rounded);
}

/**
 * Returns Bangladeshi compact scale label (e.g. "1.13 lakh", "1.25 crore")
 * for values >= 1,00,000 (1 lakh), or null below 1 lakh.
 */
export function formatBdShortScale(value: number, lang: LanguageCode): string | null {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  const sign = safe < 0 ? '-' : '';

  if (abs >= 1_00_00_000) {
    const crore = formatBdDecimal(abs / 1_00_00_000);
    return lang === 'bn'
      ? `${sign}${toBanglaDigits(crore)} কোটি`
      : `${sign}${crore} crore`;
  }
  if (abs >= 1_00_000) {
    const lakh = formatBdDecimal(abs / 1_00_000);
    return lang === 'bn'
      ? `${sign}${toBanglaDigits(lakh)} লাখ`
      : `${sign}${lakh} lakh`;
  }
  return null;
}

export function formatCompactBdt(value: number, lang: LanguageCode): string {
  const scaleLabel = formatBdShortScale(value, lang);
  if (scaleLabel) {
    return `BDT ${scaleLabel}`;
  }
  return formatBdt(value, lang);
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BN_MONTHS = ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'];

/**
 * Formats ISO date strings as "DD Mon YYYY" in English (SRS 1.2)
 * or localized Bangla day-month-year in Bangla.
 */
export function formatDate(isoDate: string, lang: LanguageCode): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  const day = String(date.getUTCDate()).padStart(2, '0');
  const monthIdx = date.getUTCMonth();
  const year = String(date.getUTCFullYear());

  if (lang === 'bn') {
    return `${toBanglaDigits(day)} ${BN_MONTHS[monthIdx]} ${toBanglaDigits(year)}`;
  }
  return `${day} ${EN_MONTHS[monthIdx]} ${year}`;
}
