import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAllocationAmounts, distributeFairly, validateAllocations } from './allocations';
import { Recipient } from './types';

const recipients = new Map<number, Recipient>([
  [
    1,
    {
      id: 1,
      name: 'City Hospital',
      nameBn: 'সিটি হাসপাতাল',
      type: 'hospital',
      category: 'Patient bills',
      categoryBn: 'রোগীর বিল',
      defaultPercent: 40,
      scholarApproved: true,
      isActive: true,
    },
  ],
  [
    2,
    {
      id: 2,
      name: 'Mercy Medical Centre',
      nameBn: 'মার্সি মেডিকেল সেন্টার',
      type: 'hospital',
      category: 'Surgeries',
      categoryBn: 'অস্ত্রোপচার',
      defaultPercent: 35,
      scholarApproved: true,
      isActive: true,
    },
  ],
  [
    3,
    {
      id: 3,
      name: 'General Welfare Fund',
      nameBn: 'সাধারণ কল্যাণ তহবিল',
      type: 'charity',
      category: 'General',
      categoryBn: 'সাধারণ',
      defaultPercent: 0,
      scholarApproved: false,
      isActive: true,
    },
  ],
]);

test('validateAllocations enforces exact 100% total and scholar-approval for Zakat (BR-8, BR-9)', () => {
  const valid = validateAllocations(
    [
      { recipientId: 1, percent: 60 },
      { recipientId: 2, percent: 40 },
    ],
    recipients,
    'zakat',
  );
  assert.equal(valid.valid, true);

  const wrongSum = validateAllocations(
    [
      { recipientId: 1, percent: 50 },
      { recipientId: 2, percent: 40 },
    ],
    recipients,
    'zakat',
  );
  assert.equal(wrongSum.valid, false);
  assert.equal(wrongSum.errorCode, 'INVALID_PERCENT_TOTAL');

  const unapprovedForZakat = validateAllocations(
    [
      { recipientId: 1, percent: 50 },
      { recipientId: 3, percent: 50 },
    ],
    recipients,
    'zakat',
  );
  assert.equal(unapprovedForZakat.valid, false);
  assert.equal(unapprovedForZakat.errorCode, 'UNAPPROVED_RECIPIENT');

  const unapprovedAllowedForDonation = validateAllocations(
    [
      { recipientId: 1, percent: 50 },
      { recipientId: 3, percent: 50 },
    ],
    recipients,
    'donation',
  );
  assert.equal(unapprovedAllowedForDonation.valid, true);
});

test('computeAllocationAmounts assigns rounding remainder to largest share (BR-8)', () => {
  const rows = computeAllocationAmounts(
    101,
    [
      { recipientId: 1, percent: 33 },
      { recipientId: 2, percent: 67 },
    ],
    recipients,
  );

  // 33% of 101 = 33.33 -> floor 33
  // 67% of 101 = 67.67 -> floor 67
  // Remainder = 1 -> goes to largest share (recipient 2, 67%) -> 68
  assert.equal(rows[0].amountBdt, 33);
  assert.equal(rows[1].amountBdt, 68);
  assert.equal(rows[0].amountBdt + rows[1].amountBdt, 101);
});

test('distributeFairly sums to exactly 100%', () => {
  const dist = distributeFairly([1, 2, 3]);
  assert.equal(dist[1] + dist[2] + dist[3], 100);
  assert.equal(dist[1], 34);
  assert.equal(dist[2], 33);
  assert.equal(dist[3], 33);
});
