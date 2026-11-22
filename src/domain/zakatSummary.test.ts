import test from 'node:test';
import assert from 'node:assert/strict';
import type { Donation } from './types';
import {
  buildZakatHistorySummary,
  validateZakatHistoryFilter,
} from './zakatSummary';

const SAMPLE_DONATIONS: Donation[] = [
  {
    id: 1,
    userId: 1,
    date: '2026-10-04T10:00:00.000Z',
    type: 'zakat',
    amountBdt: 12500,
    anonymous: false,
    recurring: false,
    paymentMethod: 'bkash',
    status: 'succeeded',
    providerReference: 'BK-10482',
    summaryLabel: '3 recipients',
    peopleHelpedEstimate: 6,
    isSandbox: true,
    isDemo: true,
    planId: null,
    allocations: [
      {
        id: 1,
        donationId: 1,
        recipientId: 1,
        recipientName: 'City Hospital',
        caseId: 1,
        campaignId: null,
        percent: 40,
        amountBdt: 5000,
        billOrCampaignRef: 'City Hospital — Dialysis Bill #41',
        anonymisedPatientId: 'PAT-101',
      },
      {
        id: 2,
        donationId: 1,
        recipientId: 2,
        recipientName: 'Care Foundation',
        caseId: null,
        campaignId: 1,
        percent: 60,
        amountBdt: 7500,
        billOrCampaignRef: 'Care Foundation — Medicine Grant',
        anonymisedPatientId: null,
      },
    ],
    receipt: {
      id: 1,
      donationId: 1,
      receiptRef: 'ZK-10482',
      issuedAt: '2026-10-04T10:01:00.000Z',
      verificationToken: 'TOK-1',
      scholarEligibilityNote: 'Scholar-reviewed Zakat distribution.',
    },
  },
  {
    id: 2,
    userId: 1,
    date: '2026-03-12T10:00:00.000Z',
    type: 'donation',
    amountBdt: 25000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'card',
    status: 'succeeded',
    providerReference: 'CD-10319',
    summaryLabel: 'Free Dialysis Centre',
    peopleHelpedEstimate: 12,
    isSandbox: true,
    isDemo: true,
    planId: null,
    allocations: [],
    receipt: null,
  },
  {
    id: 3,
    userId: 1,
    date: '2025-03-10T10:00:00.000Z',
    type: 'zakat',
    amountBdt: 45000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'bank_transfer',
    status: 'succeeded',
    providerReference: 'BT-09114',
    summaryLabel: 'Care Foundation',
    peopleHelpedEstimate: 22,
    isSandbox: true,
    isDemo: true,
    planId: null,
    allocations: [
      {
        id: 3,
        donationId: 3,
        recipientId: 2,
        recipientName: 'Care Foundation',
        caseId: null,
        campaignId: 1,
        percent: 100,
        amountBdt: 45000,
        billOrCampaignRef: 'Care Foundation — Zakat Relief',
        anonymisedPatientId: null,
      },
    ],
    receipt: null,
  },
  {
    id: 4,
    userId: 1,
    date: '2026-05-01T10:00:00.000Z',
    type: 'zakat',
    amountBdt: 9000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'nagad',
    status: 'failed',
    providerReference: 'NG-FAIL',
    summaryLabel: 'Failed Attempt',
    peopleHelpedEstimate: 0,
    isSandbox: true,
    isDemo: true,
    planId: null,
    allocations: [],
    receipt: null,
  },
  {
    id: 5,
    userId: 1,
    date: '2026-06-01T10:00:00.000Z',
    type: 'zakat',
    amountBdt: 5000,
    anonymous: false,
    recurring: false,
    paymentMethod: 'bkash',
    status: 'refunded',
    providerReference: 'BK-REFUND',
    summaryLabel: 'Refunded Gift',
    peopleHelpedEstimate: 0,
    isSandbox: true,
    isDemo: true,
    planId: null,
    allocations: [],
    receipt: null,
  },
];

test('buildZakatHistorySummary includes only succeeded Zakat payments and computes breakdowns accurately', () => {
  const summary = buildZakatHistorySummary(
    SAMPLE_DONATIONS,
    { zakatDue: 20000, nisabBasis: 'silver', createdAt: '2026-02-01T00:00:00.000Z' },
    { scope: 'all', currentYear: 2026 },
    new Date('2026-11-21T10:00:00.000Z'),
  );

  // Excludes Sadaqah (#2), failed (#4), and refunded (#5)
  assert.equal(summary.transactionCount, 2);
  assert.equal(summary.totalZakatPaidBdt, 57500);
  assert.equal(summary.averagePaymentBdt, 28750);
  assert.equal(summary.totalLivesAffected, 28);
  assert.equal(summary.excludedSadaqahCount, 1);

  // Obligation balance for 2026: 12,500 paid of 20,000 due -> 7,500 remaining (63%)
  assert.equal(summary.currentYearZakatPaidBdt, 12500);
  assert.equal(summary.remainingObligationBdt, 7500);
  assert.equal(summary.obligationFulfillmentPercent, 63);

  // Yearly breakdown sorted descending
  assert.equal(summary.yearlyBreakdown.length, 2);
  assert.equal(summary.yearlyBreakdown[0].year, 2026);
  assert.equal(summary.yearlyBreakdown[0].totalBdt, 12500);
  assert.equal(summary.yearlyBreakdown[1].year, 2025);
  assert.equal(summary.yearlyBreakdown[1].totalBdt, 45000);

  // Payment method breakdown sorted by total descending
  assert.equal(summary.paymentMethodBreakdown[0].method, 'bank_transfer');
  assert.equal(summary.paymentMethodBreakdown[0].totalBdt, 45000);
  assert.equal(summary.paymentMethodBreakdown[1].method, 'bkash');
  assert.equal(summary.paymentMethodBreakdown[1].totalBdt, 12500);

  // Recipient aggregation combines Care Foundation across 2025 & 2026
  assert.equal(summary.recipientBreakdown[0].recipientLabel, 'Care Foundation');
  assert.equal(summary.recipientBreakdown[0].totalBdt, 52500);
  assert.equal(summary.recipientBreakdown[1].recipientLabel, 'City Hospital');
  assert.equal(summary.recipientBreakdown[1].totalBdt, 5000);
});

test('buildZakatHistorySummary filters cleanly by year and custom date range', () => {
  const yearSummary = buildZakatHistorySummary(
    SAMPLE_DONATIONS,
    null,
    { scope: 'year', year: 2025, currentYear: 2026 },
  );
  assert.equal(yearSummary.transactionCount, 1);
  assert.equal(yearSummary.totalZakatPaidBdt, 45000);
  assert.equal(yearSummary.filenameSlug, '2025');

  const customSummary = buildZakatHistorySummary(
    SAMPLE_DONATIONS,
    null,
    { scope: 'custom', fromDate: '2026-01-01', toDate: '2026-12-31', currentYear: 2026 },
  );
  assert.equal(customSummary.transactionCount, 1);
  assert.equal(customSummary.totalZakatPaidBdt, 12500);
  assert.equal(customSummary.filenameSlug, '2026-01-01-to-2026-12-31');
});

test('validateZakatHistoryFilter rejects invalid years and inverted custom ranges', () => {
  assert.equal(validateZakatHistoryFilter({ scope: 'all' }), null);
  assert.equal(validateZakatHistoryFilter({ scope: 'year', year: 2026 }), null);
  assert.ok(validateZakatHistoryFilter({ scope: 'year', year: 1800 }));
  assert.ok(validateZakatHistoryFilter({ scope: 'custom', fromDate: '2026-12-01', toDate: '2026-01-01' }));
  assert.ok(validateZakatHistoryFilter({ scope: 'custom', fromDate: 'not-a-date', toDate: '2026-01-01' }));
  assert.equal(
    validateZakatHistoryFilter({ scope: 'custom', fromDate: '2025-01-01', toDate: '2026-12-31' }),
    null,
  );
});
