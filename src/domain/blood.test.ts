import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BloodDonorProfile,
  computeBloodRequestProgress,
  evaluateDonationIntervalGuidance,
  getCompatibleDonorGroups,
  isCompatibleDonor,
  matchDonorsForRequest,
} from './blood';

test('blood compatibility matrix follows validated ABO/Rh whole-blood rules', () => {
  assert.deepEqual(getCompatibleDonorGroups('O-'), ['O-']);
  assert.deepEqual(getCompatibleDonorGroups('B+'), ['B+', 'B-', 'O+', 'O-']);
  assert.equal(isCompatibleDonor('O-', 'AB+'), true);
  assert.equal(isCompatibleDonor('A+', 'B+'), false);
  assert.equal(isCompatibleDonor('B+', 'O+'), false);
});

test('evaluateDonationIntervalGuidance checks 90-day whole-blood interval guidance', () => {
  const ref = new Date('2026-11-20T00:00:00Z');
  const recent = evaluateDonationIntervalGuidance('2026-10-01', ref);
  assert.equal(recent.eligibleByInterval, false);
  assert.equal(recent.daysSinceLastDonation, 50);
  assert.equal(recent.daysRemaining, 40);

  const eligible = evaluateDonationIntervalGuidance('2026-07-01', ref);
  assert.equal(eligible.eligibleByInterval, true);
  assert.equal(eligible.daysRemaining, 0);

  const none = evaluateDonationIntervalGuidance(null, ref);
  assert.equal(none.eligibleByInterval, true);
});

test('matchDonorsForRequest prioritizes exact group & location and excludes ineligible/unavailable donors', () => {
  const ref = new Date('2026-11-20T00:00:00Z');
  const makeDonor = (overrides: Partial<BloodDonorProfile>): BloodDonorProfile => ({
    id: 1,
    userId: 10,
    donorCode: 'BDN-1001',
    fullName: 'Donor One',
    bloodGroup: 'B+',
    division: 'Dhaka',
    district: 'Dhaka',
    upazila: 'Mirpur',
    area: 'Mirpur 10',
    lastDonationDate: '2026-06-01',
    availabilityStatus: 'available',
    verificationStatus: 'verified',
    allowRequests: true,
    notifyInApp: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  });

  const donors: BloodDonorProfile[] = [
    makeDonor({ id: 1, donorCode: 'BDN-1001', bloodGroup: 'O+', district: 'Dhaka', area: 'Dhanmondi' }),
    makeDonor({ id: 2, donorCode: 'BDN-1002', bloodGroup: 'B+', district: 'Dhaka', area: 'Mirpur 10' }),
    makeDonor({ id: 3, donorCode: 'BDN-1003', bloodGroup: 'B+', availabilityStatus: 'temporarily_unavailable' }),
    makeDonor({ id: 4, donorCode: 'BDN-1004', bloodGroup: 'B+', lastDonationDate: '2026-11-01' }),
    makeDonor({ id: 5, donorCode: 'BDN-1005', bloodGroup: 'B+', allowRequests: false }),
    makeDonor({ id: 6, donorCode: 'BDN-1006', bloodGroup: 'B+', verificationStatus: 'pending_verification' }),
  ];

  const matches = matchDonorsForRequest({
    donors,
    requiredBloodGroup: 'B+',
    district: 'Dhaka',
    hospitalAddress: 'Mirpur 10, Dhaka',
    includeCompatible: true,
    referenceDate: ref,
  });

  assert.equal(matches.length, 2);
  assert.equal(matches[0].donor.donorCode, 'BDN-1002');
  assert.equal(matches[0].exactBloodMatch, true);
  assert.equal(matches[0].sameAreaOrUpazila, true);
  assert.equal(matches[1].donor.donorCode, 'BDN-1001');
  assert.equal(matches[1].exactBloodMatch, false);
});

test('computeBloodRequestProgress tracks requested, confirmed, remaining, and percentages', () => {
  const progress = computeBloodRequestProgress({
    unitsNeeded: 3,
    unitsConfirmed: 1,
    donorsContacted: 5,
    donorsAccepted: 2,
  });
  assert.equal(progress.unitsRemaining, 2);
  assert.equal(progress.percentFulfilled, 33);
  assert.equal(progress.donorsContacted, 5);
  assert.equal(progress.donorsAccepted, 2);
});
