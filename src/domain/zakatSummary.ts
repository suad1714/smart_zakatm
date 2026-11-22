import type { Donation, PaymentMethod } from './types';

export type ZakatHistoryExportScope = 'all' | 'year' | 'custom';

export interface ZakatHistoryFilterOptions {
  scope: ZakatHistoryExportScope;
  year?: number;
  fromDate?: string;
  toDate?: string;
  currentYear?: number;
}

export interface LatestZakatCalculationSnapshot {
  zakatDue: number;
  netWealth?: number;
  nisabBasis?: string;
  nisabThresholdBdt?: number;
  createdAt?: string;
}

export interface YearlyZakatBreakdownRow {
  year: number;
  paymentCount: number;
  totalBdt: number;
  sharePercent: number;
}

export interface PaymentMethodBreakdownRow {
  method: PaymentMethod;
  paymentCount: number;
  totalBdt: number;
  sharePercent: number;
}

export interface RecipientBreakdownRow {
  recipientLabel: string;
  allocationCount: number;
  totalBdt: number;
  sharePercent: number;
}

export interface ZakatHistorySummary {
  scope: ZakatHistoryExportScope;
  periodLabel: string;
  periodCode: string;
  filenameSlug: string;
  generatedAt: string;
  totalZakatPaidBdt: number;
  transactionCount: number;
  averagePaymentBdt: number;
  totalLivesAffected: number;
  availableYears: number[];
  latestZakatDueBdt: number;
  currentYear: number;
  currentYearZakatPaidBdt: number;
  remainingObligationBdt: number;
  obligationFulfillmentPercent: number;
  latestCalculationDate: string | null;
  latestNisabBasis: string | null;
  excludedSadaqahCount: number;
  yearlyBreakdown: YearlyZakatBreakdownRow[];
  paymentMethodBreakdown: PaymentMethodBreakdownRow[];
  recipientBreakdown: RecipientBreakdownRow[];
  payments: Donation[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDateOnly(value: string | undefined): value is string {
  if (!value || !ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

export function validateZakatHistoryFilter(options: ZakatHistoryFilterOptions): string | null {
  if (options.scope === 'year') {
    if (!Number.isInteger(options.year) || (options.year ?? 0) < 2000 || (options.year ?? 0) > 2100) {
      return 'Please select a valid year between 2000 and 2100.';
    }
  }
  if (options.scope === 'custom') {
    if (!isValidIsoDateOnly(options.fromDate) || !isValidIsoDateOnly(options.toDate)) {
      return 'Please select both a valid start date and end date.';
    }
    if (options.fromDate > options.toDate) {
      return 'Start date must be on or before the end date.';
    }
  }
  return null;
}

function formatReadableIsoDate(dateOnly: string): string {
  const dt = new Date(`${dateOnly}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) return dateOnly;
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function extractRecipientLabel(rawRef: string, fallbackSummary: string): string {
  const clean = (rawRef || '').trim();
  if (!clean) return fallbackSummary || 'Verified Zakat Recipient';
  // Common format in ledger: "City Hospital — Patient Bill #41" or "Care Foundation (Medicine)"
  const dashSplit = clean.split(/\s[—–-]\s/);
  if (dashSplit[0] && dashSplit[0].trim().length >= 3) {
    return dashSplit[0].trim();
  }
  return clean;
}

/**
 * Pure personal-finance aggregator for Zakat Payment History PDF Summaries.
 * Enforces strict separation: ONLY succeeded Zakat-type payments are included.
 * General Sadaqah donations, failed/pending/cancelled, and refunded records are excluded.
 */
export function buildZakatHistorySummary(
  donations: Donation[],
  latestCalculation: LatestZakatCalculationSnapshot | null,
  options: ZakatHistoryFilterOptions,
  now: Date = new Date(),
): ZakatHistorySummary {
  const currentYear = options.currentYear ?? now.getUTCFullYear();

  const allSucceededZakat = donations
    .filter((d) => d.status === 'succeeded' && d.type === 'zakat')
    .slice()
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const excludedSadaqahCount = donations.filter(
    (d) => d.status === 'succeeded' && d.type === 'donation',
  ).length;

  const yearSet = new Set<number>([currentYear]);
  for (const d of allSucceededZakat) {
    const y = new Date(d.date).getUTCFullYear();
    if (Number.isFinite(y)) yearSet.add(y);
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);

  let filtered: Donation[];
  let periodLabel: string;
  let periodCode: string;
  let filenameSlug: string;

  if (options.scope === 'year' && Number.isInteger(options.year)) {
    const targetYear = Number(options.year);
    filtered = allSucceededZakat.filter((d) => new Date(d.date).getUTCFullYear() === targetYear);
    periodLabel = `Calendar Year ${targetYear}`;
    periodCode = `FY ${targetYear}`;
    filenameSlug = String(targetYear);
  } else if (
    options.scope === 'custom' &&
    isValidIsoDateOnly(options.fromDate) &&
    isValidIsoDateOnly(options.toDate)
  ) {
    const fromMs = new Date(`${options.fromDate}T00:00:00.000Z`).getTime();
    const toMs = new Date(`${options.toDate}T23:59:59.999Z`).getTime();
    filtered = allSucceededZakat.filter((d) => {
      const ts = new Date(d.date).getTime();
      return ts >= fromMs && ts <= toMs;
    });
    periodLabel = `${formatReadableIsoDate(options.fromDate)} to ${formatReadableIsoDate(options.toDate)}`;
    periodCode = `${options.fromDate} .. ${options.toDate}`;
    filenameSlug = `${options.fromDate}-to-${options.toDate}`;
  } else {
    filtered = allSucceededZakat;
    periodLabel = 'All-Time Verified Zakat History';
    periodCode = 'ALL-TIME';
    filenameSlug = 'All-Time';
  }

  const totalZakatPaidBdt = filtered.reduce((sum, d) => sum + d.amountBdt, 0);
  const transactionCount = filtered.length;
  const averagePaymentBdt = transactionCount > 0 ? Math.round(totalZakatPaidBdt / transactionCount) : 0;
  const totalLivesAffected = filtered.reduce((sum, d) => sum + Math.max(0, d.peopleHelpedEstimate || 0), 0);

  // Obligation tracking uses currentYear verified Zakat against latest saved calculation
  const currentYearZakatPaidBdt = allSucceededZakat
    .filter((d) => new Date(d.date).getUTCFullYear() === currentYear)
    .reduce((sum, d) => sum + d.amountBdt, 0);
  const latestZakatDueBdt = Math.max(0, Number(latestCalculation?.zakatDue || 0));
  const remainingObligationBdt = Math.max(0, latestZakatDueBdt - currentYearZakatPaidBdt);
  const obligationFulfillmentPercent =
    latestZakatDueBdt > 0
      ? Math.min(100, Math.round((currentYearZakatPaidBdt / latestZakatDueBdt) * 100))
      : currentYearZakatPaidBdt > 0
        ? 100
        : 0;

  // Yearly breakdown
  const yearMap = new Map<number, { paymentCount: number; totalBdt: number }>();
  for (const d of filtered) {
    const yr = new Date(d.date).getUTCFullYear();
    const cur = yearMap.get(yr) ?? { paymentCount: 0, totalBdt: 0 };
    cur.paymentCount += 1;
    cur.totalBdt += d.amountBdt;
    yearMap.set(yr, cur);
  }
  const yearlyBreakdown: YearlyZakatBreakdownRow[] = Array.from(yearMap.entries())
    .sort(([a], [b]) => b - a)
    .map(([year, stats]) => ({
      year,
      paymentCount: stats.paymentCount,
      totalBdt: stats.totalBdt,
      sharePercent: totalZakatPaidBdt > 0 ? Math.round((stats.totalBdt / totalZakatPaidBdt) * 100) : 0,
    }));

  // Payment method breakdown
  const methodMap = new Map<PaymentMethod, { paymentCount: number; totalBdt: number }>();
  for (const d of filtered) {
    const cur = methodMap.get(d.paymentMethod) ?? { paymentCount: 0, totalBdt: 0 };
    cur.paymentCount += 1;
    cur.totalBdt += d.amountBdt;
    methodMap.set(d.paymentMethod, cur);
  }
  const paymentMethodBreakdown: PaymentMethodBreakdownRow[] = Array.from(methodMap.entries())
    .sort(([, a], [, b]) => b.totalBdt - a.totalBdt)
    .map(([method, stats]) => ({
      method,
      paymentCount: stats.paymentCount,
      totalBdt: stats.totalBdt,
      sharePercent: totalZakatPaidBdt > 0 ? Math.round((stats.totalBdt / totalZakatPaidBdt) * 100) : 0,
    }));

  // Recipient breakdown across allocations
  const recipientMap = new Map<string, { allocationCount: number; totalBdt: number }>();
  for (const d of filtered) {
    if (d.allocations.length === 0) {
      const label = d.summaryLabel || 'Verified Partner Allocation';
      const cur = recipientMap.get(label) ?? { allocationCount: 0, totalBdt: 0 };
      cur.allocationCount += 1;
      cur.totalBdt += d.amountBdt;
      recipientMap.set(label, cur);
    } else {
      for (const alloc of d.allocations) {
        const label = extractRecipientLabel(alloc.billOrCampaignRef, d.summaryLabel);
        const cur = recipientMap.get(label) ?? { allocationCount: 0, totalBdt: 0 };
        cur.allocationCount += 1;
        cur.totalBdt += alloc.amountBdt;
        recipientMap.set(label, cur);
      }
    }
  }
  const recipientBreakdown: RecipientBreakdownRow[] = Array.from(recipientMap.entries())
    .sort(([, a], [, b]) => b.totalBdt - a.totalBdt)
    .map(([recipientLabel, stats]) => ({
      recipientLabel,
      allocationCount: stats.allocationCount,
      totalBdt: stats.totalBdt,
      sharePercent: totalZakatPaidBdt > 0 ? Math.round((stats.totalBdt / totalZakatPaidBdt) * 100) : 0,
    }));

  return {
    scope: options.scope,
    periodLabel,
    periodCode,
    filenameSlug,
    generatedAt: now.toISOString(),
    totalZakatPaidBdt,
    transactionCount,
    averagePaymentBdt,
    totalLivesAffected,
    availableYears,
    latestZakatDueBdt,
    currentYear,
    currentYearZakatPaidBdt,
    remainingObligationBdt,
    obligationFulfillmentPercent,
    latestCalculationDate: latestCalculation?.createdAt ?? null,
    latestNisabBasis: latestCalculation?.nisabBasis ?? null,
    excludedSadaqahCount,
    yearlyBreakdown,
    paymentMethodBreakdown,
    recipientBreakdown,
    payments: filtered,
  };
}
