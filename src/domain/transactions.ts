import { AutoPayPlan, Donation, RamadanPlan } from './types';

export interface DonorDashboardMetrics {
  lifetimeGivingBdt: number;
  thisYearGivingBdt: number;
  zakatThisYearBdt: number;
  generalDonationsThisYearBdt: number;
  peopleHelped: number;
  latestZakatDueBdt: number;
  remainingZakatDueBdt: number;
}

/**
 * Derives dashboard and history totals strictly from succeeded transactions.
 * Enforces BR-11: general donations are never counted as Zakat.
 */
export function deriveDonorMetrics(
  donations: Donation[],
  latestZakatDueBdt: number,
  currentYear: number,
): DonorDashboardMetrics {
  const succeeded = donations.filter((d) => d.status === 'succeeded');

  let lifetimeGivingBdt = 0;
  let thisYearGivingBdt = 0;
  let zakatThisYearBdt = 0;
  let generalDonationsThisYearBdt = 0;
  let peopleHelped = 0;

  for (const d of succeeded) {
    lifetimeGivingBdt += d.amountBdt;
    peopleHelped += d.peopleHelpedEstimate;
    const year = new Date(d.date).getUTCFullYear();
    if (year === currentYear) {
      thisYearGivingBdt += d.amountBdt;
      if (d.type === 'zakat') {
        zakatThisYearBdt += d.amountBdt;
      } else {
        generalDonationsThisYearBdt += d.amountBdt;
      }
    }
  }

  const remainingZakatDueBdt = Math.max(0, latestZakatDueBdt - zakatThisYearBdt);

  return {
    lifetimeGivingBdt,
    thisYearGivingBdt,
    zakatThisYearBdt,
    generalDonationsThisYearBdt,
    peopleHelped,
    latestZakatDueBdt,
    remainingZakatDueBdt,
  };
}

/**
 * Filters donations for the Yearly Zakat Statement.
 * Enforces BR-16: yearly Zakat statement includes Zakat-type gifts only.
 */
export function filterYearlyZakatStatement(donations: Donation[], year: number): Donation[] {
  return donations.filter(
    (d) =>
      d.status === 'succeeded' &&
      d.type === 'zakat' &&
      new Date(d.date).getUTCFullYear() === year,
  );
}

export interface RamadanPlanProgress {
  completedZakatBdt: number;
  remainingToTargetBdt: number;
  progressPercent: number;
}

/**
 * Computes Ramadan Planner progress.
 * Enforces BR-22 and BR-23: only successful, verified Zakat transactions count as completed Zakat.
 */
export function computeRamadanPlanProgress(
  plan: Pick<RamadanPlan, 'id' | 'year' | 'targetAmountBdt'>,
  donations: Donation[],
): RamadanPlanProgress {
  const completedZakatBdt = donations
    .filter(
      (d) =>
        d.status === 'succeeded' &&
        d.type === 'zakat' &&
        (d.planId === plan.id || new Date(d.date).getUTCFullYear() === plan.year),
    )
    .reduce((sum, d) => sum + d.amountBdt, 0);

  const remainingToTargetBdt = Math.max(0, plan.targetAmountBdt - completedZakatBdt);
  const progressPercent =
    plan.targetAmountBdt > 0
      ? Math.min(100, Math.round((completedZakatBdt / plan.targetAmountBdt) * 100))
      : 0;

  return {
    completedZakatBdt,
    remainingToTargetBdt,
    progressPercent,
  };
}

export const AUTOPAY_NOTICE_MIN_DAYS = 3;
export const AUTOPAY_MAX_FAILED_RETRIES = 3;

export function isAutoPayNoticeRequired(plan: AutoPayPlan, now: Date = new Date()): boolean {
  if (plan.status !== 'active' || plan.noticeSentAt) return false;
  const nextRun = new Date(plan.nextRunAt);
  const msUntilRun = nextRun.getTime() - now.getTime();
  const daysUntilRun = msUntilRun / (1000 * 60 * 60 * 24);
  return daysUntilRun <= AUTOPAY_NOTICE_MIN_DAYS && daysUntilRun >= 0;
}

export function canCancelAutoPayBeforeExecution(plan: AutoPayPlan, now: Date = new Date()): boolean {
  if (plan.status === 'cancelled') return false;
  return new Date(plan.nextRunAt).getTime() > now.getTime();
}

export function applyAutoPayFailure(plan: AutoPayPlan): AutoPayPlan {
  const nextFailures = plan.failedAttempts + 1;
  const maxRetries = plan.maxRetries || AUTOPAY_MAX_FAILED_RETRIES;
  return {
    ...plan,
    failedAttempts: nextFailures,
    status: nextFailures >= maxRetries ? 'failed_max_retries' : plan.status,
  };
}

export interface DonationImpactPoint {
  periodKey: string;
  label: string;
  zakatDistributedBdt: number;
  sadaqahDistributedBdt: number;
  livesAffected: number;
  zakatLivesAffected: number;
  cumulativeZakatBdt: number;
  cumulativeLivesAffected: number;
  transactionsCount: number;
}

export interface DonationImpactSummary {
  totalZakatDistributedBdt: number;
  totalSadaqahDistributedBdt: number;
  totalLivesAffected: number;
  zakatLivesAffected: number;
  granularity: 'yearly' | 'monthly';
}

const MONTH_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_SHORT_BN = ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'];
const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

function toBnDigits(input: string): string {
  return input.replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

/**
 * Builds chronological series comparing verified Zakat distributed (BDT)
 * against estimated lives positively affected by succeeded contributions.
 * Enforces BR-11 (general donations tracked separately from Zakat) and BR-18.
 */
export function buildDonationImpactSeries(
  donations: Donation[],
  language: 'en' | 'bn' = 'en',
): { series: DonationImpactPoint[]; summary: DonationImpactSummary } {
  const succeeded = donations
    .filter((d) => d.status === 'succeeded')
    .slice()
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  if (succeeded.length === 0) {
    return {
      series: [],
      summary: {
        totalZakatDistributedBdt: 0,
        totalSadaqahDistributedBdt: 0,
        totalLivesAffected: 0,
        zakatLivesAffected: 0,
        granularity: 'yearly',
      },
    };
  }

  const distinctYears = new Set(succeeded.map((d) => new Date(d.date).getUTCFullYear()));
  const granularity: 'yearly' | 'monthly' = distinctYears.size >= 2 ? 'yearly' : 'monthly';

  const buckets = new Map<
    string,
    {
      label: string;
      zakatDistributedBdt: number;
      sadaqahDistributedBdt: number;
      livesAffected: number;
      zakatLivesAffected: number;
      transactionsCount: number;
    }
  >();

  let totalZakatDistributedBdt = 0;
  let totalSadaqahDistributedBdt = 0;
  let totalLivesAffected = 0;
  let zakatLivesAffected = 0;

  for (const d of succeeded) {
    const dt = new Date(d.date);
    const year = dt.getUTCFullYear();
    const month = dt.getUTCMonth();

    const periodKey =
      granularity === 'yearly'
        ? String(year)
        : `${year}-${String(month + 1).padStart(2, '0')}`;

    const label =
      granularity === 'yearly'
        ? language === 'bn'
          ? toBnDigits(String(year))
          : String(year)
        : language === 'bn'
          ? `${MONTH_SHORT_BN[month]} ${toBnDigits(String(year))}`
          : `${MONTH_SHORT_EN[month]} ${year}`;

    const existing = buckets.get(periodKey) ?? {
      label,
      zakatDistributedBdt: 0,
      sadaqahDistributedBdt: 0,
      livesAffected: 0,
      zakatLivesAffected: 0,
      transactionsCount: 0,
    };

    const lives = Math.max(0, d.peopleHelpedEstimate || 0);
    if (d.type === 'zakat') {
      existing.zakatDistributedBdt += d.amountBdt;
      existing.zakatLivesAffected += lives;
      totalZakatDistributedBdt += d.amountBdt;
      zakatLivesAffected += lives;
    } else {
      existing.sadaqahDistributedBdt += d.amountBdt;
      totalSadaqahDistributedBdt += d.amountBdt;
    }

    existing.livesAffected += lives;
    existing.transactionsCount += 1;
    totalLivesAffected += lives;

    buckets.set(periodKey, existing);
  }

  let runningZakat = 0;
  let runningLives = 0;
  const series: DonationImpactPoint[] = [];

  for (const [periodKey, bucket] of Array.from(buckets.entries()).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    runningZakat += bucket.zakatDistributedBdt;
    runningLives += bucket.livesAffected;
    series.push({
      periodKey,
      label: bucket.label,
      zakatDistributedBdt: bucket.zakatDistributedBdt,
      sadaqahDistributedBdt: bucket.sadaqahDistributedBdt,
      livesAffected: bucket.livesAffected,
      zakatLivesAffected: bucket.zakatLivesAffected,
      cumulativeZakatBdt: runningZakat,
      cumulativeLivesAffected: runningLives,
      transactionsCount: bucket.transactionsCount,
    });
  }

  return {
    series,
    summary: {
      totalZakatDistributedBdt,
      totalSadaqahDistributedBdt,
      totalLivesAffected,
      zakatLivesAffected,
      granularity,
    },
  };
}
