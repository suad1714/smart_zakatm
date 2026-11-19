import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canApplyToOpportunity,
  canWithdrawApplication,
  computeHoursBetween,
  validateHoursReview,
} from './volunteer';

test('canApplyToOpportunity enforces approval, open status, capacity, deadline, and duplicate prevention', () => {
  const base = {
    volunteerStatus: 'approved' as const,
    opportunityStatus: 'published' as const,
    applicationDeadline: '2026-12-30',
    requiredVolunteers: 10,
    assignedCount: 4,
    hasActiveApplication: false,
    now: new Date('2026-12-01T10:00:00Z'),
  };

  assert.equal(canApplyToOpportunity(base).allowed, true);
  assert.equal(
    canApplyToOpportunity({ ...base, volunteerStatus: 'pending_verification' }).allowed,
    false,
  );
  assert.equal(canApplyToOpportunity({ ...base, opportunityStatus: 'closed' }).allowed, false);
  assert.equal(canApplyToOpportunity({ ...base, assignedCount: 10 }).allowed, false);
  assert.equal(canApplyToOpportunity({ ...base, hasActiveApplication: true }).allowed, false);
  assert.equal(
    canApplyToOpportunity({ ...base, now: new Date('2027-01-02T00:00:00Z') }).allowed,
    false,
  );
});

test('canWithdrawApplication allows withdrawal before assignment and blocks after assignment', () => {
  assert.equal(canWithdrawApplication('pending').allowed, true);
  assert.equal(canWithdrawApplication('approved').allowed, true);
  assert.equal(canWithdrawApplication('assigned').allowed, false);
  assert.equal(canWithdrawApplication('rejected').allowed, false);
});

test('validateHoursReview blocks volunteer self-approval and invalid hour ranges', () => {
  assert.equal(
    validateHoursReview({ reviewerUserId: 5, volunteerUserId: 5, hours: 4 }).allowed,
    false,
  );
  assert.equal(
    validateHoursReview({ reviewerUserId: 2, volunteerUserId: 5, hours: 4.5 }).allowed,
    true,
  );
  assert.equal(
    validateHoursReview({ reviewerUserId: 2, volunteerUserId: 5, hours: -1 }).allowed,
    false,
  );
  assert.equal(
    validateHoursReview({ reviewerUserId: 2, volunteerUserId: 5, hours: 30 }).allowed,
    false,
  );
});

test('computeHoursBetween calculates elapsed duration accurately', () => {
  assert.equal(computeHoursBetween('2026-11-20T09:00:00Z', '2026-11-20T13:30:00Z'), 4.5);
  assert.equal(computeHoursBetween(null, '2026-11-20T13:30:00Z'), 0);
});
