import { AllocationInput, ComputedAllocation, GiftType, Recipient } from './types';

export interface AllocationValidationResult {
  valid: boolean;
  totalPercent: number;
  errorCode:
    | 'INVALID_PERCENT_TOTAL'
    | 'NEGATIVE_PERCENT'
    | 'UNAPPROVED_RECIPIENT'
    | 'EMPTY_ALLOCATIONS'
    | null;
}

/**
 * Validates allocation rules per SRS V3.0 BR-8 and BR-9:
 * - BR-8: Allocations must total exactly 100%
 * - BR-9: Only scholar-approved recipients are eligible for Zakat gifts
 */
export function validateAllocations(
  allocations: AllocationInput[],
  recipientsById: Map<number, Recipient>,
  giftType: GiftType,
): AllocationValidationResult {
  if (allocations.length === 0) {
    return { valid: false, totalPercent: 0, errorCode: 'EMPTY_ALLOCATIONS' };
  }

  let totalPercent = 0;
  for (const item of allocations) {
    if (!Number.isFinite(item.percent) || item.percent < 0 || item.percent > 100) {
      return { valid: false, totalPercent, errorCode: 'NEGATIVE_PERCENT' };
    }
    if (item.percent > 0) {
      const recipient = recipientsById.get(item.recipientId);
      if (!recipient || !recipient.isActive) {
        return { valid: false, totalPercent, errorCode: 'UNAPPROVED_RECIPIENT' };
      }
      if (giftType === 'zakat' && !recipient.scholarApproved) {
        return { valid: false, totalPercent, errorCode: 'UNAPPROVED_RECIPIENT' };
      }
    }
    totalPercent += item.percent;
  }

  // Allow tiny floating point representation tolerance only if rounded integer equals 100,
  // while enforcing exact integer/exact 100% total.
  const roundedTotal = Math.round(totalPercent * 100) / 100;
  if (roundedTotal !== 100) {
    return { valid: false, totalPercent: roundedTotal, errorCode: 'INVALID_PERCENT_TOTAL' };
  }

  return { valid: true, totalPercent: 100, errorCode: null };
}

/**
 * Computes BDT amounts per recipient with deterministic rounding remainder assignment:
 * - BR-8: Rounding remainder goes to the largest share (tie-broken by first positive share).
 */
export function computeAllocationAmounts(
  totalAmountBdt: number,
  allocations: AllocationInput[],
  recipientsById: Map<number, Recipient>,
  billRefResolver?: (item: AllocationInput, recipient: Recipient) => {
    billOrCampaignRef: string;
    anonymisedPatientId: string | null;
  },
): ComputedAllocation[] {
  const cleanTotal = Math.max(0, Math.round(totalAmountBdt));
  const activeItems = allocations.filter((a) => a.percent > 0);
  if (activeItems.length === 0 || cleanTotal === 0) {
    return [];
  }

  const provisional = activeItems.map((item) => {
    const exact = (cleanTotal * item.percent) / 100;
    const floored = Math.floor(exact);
    const recipient = recipientsById.get(item.recipientId);
    const refs =
      recipient && billRefResolver
        ? billRefResolver(item, recipient)
        : {
            billOrCampaignRef: recipient ? `${recipient.category} allocation` : 'Verified allocation',
            anonymisedPatientId: null,
          };

    return {
      recipientId: item.recipientId,
      recipientName: recipient?.name ?? 'Verified Recipient',
      percent: item.percent,
      amountBdt: floored,
      billOrCampaignRef: refs.billOrCampaignRef,
      anonymisedPatientId: refs.anonymisedPatientId,
      caseId: item.caseId ?? null,
      campaignId: item.campaignId ?? null,
    };
  });

  const sumFloored = provisional.reduce((sum, row) => sum + row.amountBdt, 0);
  const remainder = cleanTotal - sumFloored;

  if (remainder !== 0) {
    let largestIdx = 0;
    for (let i = 1; i < provisional.length; i++) {
      if (provisional[i].percent > provisional[largestIdx].percent) {
        largestIdx = i;
      }
    }
    provisional[largestIdx].amountBdt += remainder;
  }

  return provisional;
}

/**
 * Evenly distributes 100% across the provided recipient IDs for "Auto-distribute fairly".
 */
export function distributeFairly(recipientIds: number[]): Record<number, number> {
  const result: Record<number, number> = {};
  if (recipientIds.length === 0) return result;
  const base = Math.floor(100 / recipientIds.length);
  const remainder = 100 - base * recipientIds.length;
  recipientIds.forEach((id, index) => {
    result[id] = base + (index < remainder ? 1 : 0);
  });
  return result;
}
