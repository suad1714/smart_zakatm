import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAutoPayFailure,
  buildDonationImpactSeries,
  canCancelAutoPayBeforeExecution,
  computeRamadanPlanProgress,
  deriveDonorMetrics,
  filterYearlyZakatStatement,
  isAutoPayNoticeRequired,
} from './transactions';
import { AutoPayPlan, Donation } from './types';

const sampleDonations: Donation[] = [
  {
    id: 1,
    userId: 1,
    date: '2026-10-04T10:00:00Z',
    type: 'zakat',
    amountBdt: 12500,
    anonymous: false,
    recurring: false,
    paymentMethod: 'bkash',
    status: 'succeeded',
    providerReference: 'BK-1',
    isSandbox: true,
    isDemo: true,
    planId: 10,
    summaryLabel: '3 recipients',
    peopleHelpedEstimate: 14,
    allocations: [],
    receipt: null,
  },
  {
    id: 2,
    userId: 1,
    date: '2026-03-12T10:00:00Z',
    type: 'donation',
    amountBdt: 25000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'card',
    status: 'succeeded',
    providerReference: 'CD-2',
    isSandbox: true,
    isDemo: true,
    planId: null,
    summaryLabel: 'Dialysis Fund',
    peopleHelpedEstimate: 10,
    allocations: [],
    receipt: null,
  },
  {
    id: 3,
    userId: 1,
    date: '2026-04-01T10:00:00Z',
    type: 'zakat',
    amountBdt: 5000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'nagad',
    status: 'failed',
    providerReference: null,
    isSandbox: true,
    isDemo: false,
    planId: 10,
    summaryLabel: 'Failed attempt',
    peopleHelpedEstimate: 0,
    allocations: [],
    receipt: null,
  },
  {
    id: 4,
    userId: 1,
    date: '2025-03-10T10:00:00Z',
    type: 'zakat',
    amountBdt: 50000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'bank_transfer',
    status: 'succeeded',
    providerReference: 'BT-4',
    isSandbox: true,
    isDemo: true,
    planId: null,
    summaryLabel: 'Care Foundation',
    peopleHelpedEstimate: 19,
    allocations: [],
    receipt: null,
  },
];

test('deriveDonorMetrics excludes failed transactions and separates Zakat from general donations (BR-11)', () => {
  const metrics = deriveDonorMetrics(sampleDonations, 20000, 2026);
  assert.equal(metrics.lifetimeGivingBdt, 87500);
  assert.equal(metrics.thisYearGivingBdt, 37500);
  assert.equal(metrics.zakatThisYearBdt, 12500);
  assert.equal(metrics.generalDonationsThisYearBdt, 25000);
  assert.equal(metrics.remainingZakatDueBdt, 7500);
  assert.equal(metrics.peopleHelped, 43);
});

test('filterYearlyZakatStatement includes only succeeded Zakat gifts (BR-16)', () => {
  const rows2026 = filterYearlyZakatStatement(sampleDonations, 2026);
  assert.equal(rows2026.length, 1);
  assert.equal(rows2026[0].id, 1);
});

test('computeRamadanPlanProgress counts only succeeded Zakat gifts (BR-23)', () => {
  const progress = computeRamadanPlanProgress(
    { id: 10, year: 2026, targetAmountBdt: 50000 },
    sampleDonations,
  );
  // Donation #2 is general donation (excluded), #3 is failed (excluded), only #1 (12,500) counts
  assert.equal(progress.completedZakatBdt, 12500);
  assert.equal(progress.remainingToTargetBdt, 37500);
  assert.equal(progress.progressPercent, 25);
});

test('Auto-Pay enforces 3-day notice, pre-run cancellation, and max 3 failed retries (BR-17)', () => {
  const plan: AutoPayPlan = {
    id: 1,
    userId: 1,
    title: 'Ramadan 2027',
    amountBdt: 12500,
    schedule: 'ramadan_yearly',
    method: 'bkash',
    nextRunAt: '2027-02-08T00:00:00Z',
    noticeSentAt: null,
    failedAttempts: 0,
    maxRetries: 3,
    status: 'active',
    createdAt: '2026-11-01T00:00:00Z',
  };

  assert.equal(isAutoPayNoticeRequired(plan, new Date('2027-02-06T00:00:00Z')), true);
  assert.equal(isAutoPayNoticeRequired(plan, new Date('2027-02-01T00:00:00Z')), false);
  assert.equal(canCancelAutoPayBeforeExecution(plan, new Date('2027-02-07T00:00:00Z')), true);

  const f1 = applyAutoPayFailure(plan);
  const f2 = applyAutoPayFailure(f1);
  const f3 = applyAutoPayFailure(f2);
  assert.equal(f2.status, 'active');
  assert.equal(f3.failedAttempts, 3);
  assert.equal(f3.status, 'failed_max_retries');
});

test('buildDonationImpactSeries separates Zakat from Sadaqah, excludes failed gifts, and computes cumulative impact', () => {
  const { series, summary } = buildDonationImpactSeries(sampleDonations, 'en');

  assert.equal(summary.granularity, 'yearly');
  assert.equal(summary.totalZakatDistributedBdt, 62500);
  assert.equal(summary.totalSadaqahDistributedBdt, 25000);
  assert.equal(summary.totalLivesAffected, 43);
  assert.equal(summary.zakatLivesAffected, 33);

  assert.equal(series.length, 2);
  assert.deepEqual(
    series.map((p) => ({
      periodKey: p.periodKey,
      zakatDistributedBdt: p.zakatDistributedBdt,
      sadaqahDistributedBdt: p.sadaqahDistributedBdt,
      livesAffected: p.livesAffected,
      cumulativeZakatBdt: p.cumulativeZakatBdt,
      cumulativeLivesAffected: p.cumulativeLivesAffected,
    })),
    [
      {
        periodKey: '2025',
        zakatDistributedBdt: 50000,
        sadaqahDistributedBdt: 0,
        livesAffected: 19,
        cumulativeZakatBdt: 50000,
        cumulativeLivesAffected: 19,
      },
      {
        periodKey: '2026',
        zakatDistributedBdt: 12500,
        sadaqahDistributedBdt: 25000,
        livesAffected: 24,
        cumulativeZakatBdt: 62500,
        cumulativeLivesAffected: 43,
      },
    ],
  );

  // Single-year gifts switch automatically to monthly granularity
  const singleYearOnly = sampleDonations.filter((d) => d.date.startsWith('2026') && d.status === 'succeeded');
  const monthly = buildDonationImpactSeries(singleYearOnly, 'bn');
  assert.equal(monthly.summary.granularity, 'monthly');
  assert.equal(monthly.series.length, 2);
  assert.equal(monthly.series[0].periodKey, '2026-03');
  assert.equal(monthly.series[1].periodKey, '2026-10');
});
