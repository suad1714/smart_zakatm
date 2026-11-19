export type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-';

export const BLOOD_GROUPS: BloodGroup[] = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export const BD_DIVISIONS = [
  'Dhaka',
  'Chattogram',
  'Rajshahi',
  'Khulna',
  'Barishal',
  'Sylhet',
  'Rangpur',
  'Mymensingh',
] as const;

export type DonorAvailabilityStatus = 'available' | 'temporarily_unavailable' | 'inactive';

export type DonorVerificationStatus =
  | 'pending_verification'
  | 'verified'
  | 'rejected'
  | 'suspended';

export type BloodRequestStatus =
  | 'pending_review'
  | 'approved'
  | 'searching'
  | 'donor_contacted'
  | 'donor_confirmed'
  | 'partially_fulfilled'
  | 'fulfilled'
  | 'cancelled'
  | 'rejected';

export type DonorContactRequestStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'completed'
  | 'cancelled';

export interface BloodDonorProfile {
  id: number;
  userId: number;
  donorCode: string;
  fullName: string;
  phone?: string; // Omitted in public search results for privacy!
  email?: string | null; // Omitted in public search results for privacy!
  bloodGroup: BloodGroup;
  division: string;
  district: string;
  upazila: string;
  area: string;
  lastDonationDate: string | null;
  availabilityStatus: DonorAvailabilityStatus;
  verificationStatus: DonorVerificationStatus;
  allowRequests: boolean;
  notifyInApp: boolean;
  emergencyContact?: string | null;
  verifiedBy?: number | null;
  verifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  intervalGuidance?: DonationIntervalGuidance;
}

export interface BloodRequest {
  id: number;
  requestCode: string;
  requesterUserId: number;
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  unitsConfirmed: number;
  patientName: string | null;
  hospitalName: string;
  hospitalAddress: string;
  district: string;
  requiredDate: string;
  requiredTime: string;
  contactName: string;
  contactPhone: string;
  urgency: 'emergency' | 'normal';
  notes: string;
  status: BloodRequestStatus;
  isFlagged: boolean;
  flagReason: string | null;
  reviewedBy: number | null;
  reviewedAt: string | null;
  donorsContactedCount?: number;
  donorsAcceptedCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface DonorContactRequest {
  id: number;
  bloodRequestId: number;
  requestCode?: string;
  bloodGroup?: BloodGroup;
  hospitalName?: string;
  hospitalAddress?: string;
  district?: string;
  requiredDate?: string;
  requiredTime?: string;
  unitsNeeded?: number;
  urgency?: 'emergency' | 'normal';
  donorId: number;
  donorCode?: string;
  donorName?: string;
  donorBloodGroup?: BloodGroup;
  donorLocation?: string;
  // Authorized contact information shared ONLY after donor grants consent
  authorizedDonorPhone?: string | null;
  authorizedDonorEmail?: string | null;
  authorizedRequesterContactName?: string | null;
  authorizedRequesterPhone?: string | null;
  requestedByUserId: number;
  requesterNote: string;
  status: DonorContactRequestStatus;
  consentGranted: boolean;
  consentAt: string | null;
  donorResponseNote: string | null;
  respondedAt: string | null;
  createdAt: string;
}

export interface BloodDonationRecord {
  id: number;
  donorId: number;
  donorCode?: string;
  donorName?: string;
  bloodRequestId: number | null;
  requestCode?: string | null;
  donationDate: string;
  bloodGroup: BloodGroup;
  hospitalLocation: string;
  units: number;
  verifiedStatus: 'verified' | 'corrected';
  verifiedBy: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface DonationIntervalGuidance {
  minIntervalDays: number;
  daysSinceLastDonation: number | null;
  eligibleByInterval: boolean;
  nextEligibleDate: string | null;
  daysRemaining: number;
  guidanceNote: string;
}

/**
 * Validated RBC (whole blood) ABO/Rh donor-to-recipient compatibility matrix.
 * Key = Recipient blood group; Value = Compatible donor blood groups (exact match first).
 * Software matching is guidance only — final crossmatch & eligibility MUST be confirmed by the hospital/blood bank.
 */
export const COMPATIBLE_DONOR_MATRIX: Record<BloodGroup, BloodGroup[]> = {
  'O-': ['O-'],
  'O+': ['O+', 'O-'],
  'A-': ['A-', 'O-'],
  'A+': ['A+', 'A-', 'O+', 'O-'],
  'B-': ['B-', 'O-'],
  'B+': ['B+', 'B-', 'O+', 'O-'],
  'AB-': ['AB-', 'A-', 'B-', 'O-'],
  'AB+': ['AB+', 'AB-', 'A+', 'A-', 'B+', 'B-', 'O+', 'O-'],
};

export const WHOLE_BLOOD_INTERVAL_DAYS = 90; // Standard 90-day (3-month) guidance in Bangladesh blood banks

export function getCompatibleDonorGroups(recipientGroup: BloodGroup): BloodGroup[] {
  return [...COMPATIBLE_DONOR_MATRIX[recipientGroup]];
}

export function isCompatibleDonor(donorGroup: BloodGroup, recipientGroup: BloodGroup): boolean {
  return COMPATIBLE_DONOR_MATRIX[recipientGroup].includes(donorGroup);
}

export function evaluateDonationIntervalGuidance(
  lastDonationDate: string | null,
  referenceDate: Date = new Date(),
  minIntervalDays: number = WHOLE_BLOOD_INTERVAL_DAYS,
): DonationIntervalGuidance {
  if (!lastDonationDate) {
    return {
      minIntervalDays,
      daysSinceLastDonation: null,
      eligibleByInterval: true,
      nextEligibleDate: null,
      daysRemaining: 0,
      guidanceNote:
        'No previous donation date recorded. Final medical eligibility must be confirmed by the hospital or blood bank.',
    };
  }

  const parsed = new Date(`${lastDonationDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return {
      minIntervalDays,
      daysSinceLastDonation: null,
      eligibleByInterval: true,
      nextEligibleDate: null,
      daysRemaining: 0,
      guidanceNote: 'Final medical eligibility must be confirmed by the hospital or blood bank.',
    };
  }

  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );
  const lastUtc = Date.UTC(
    parsed.getUTCFullYear(),
    parsed.getUTCMonth(),
    parsed.getUTCDate(),
  );
  const diffDays = Math.floor((refUtc - lastUtc) / (1000 * 60 * 60 * 24));
  const nextDate = new Date(lastUtc + minIntervalDays * 24 * 60 * 60 * 1000);
  const nextIso = nextDate.toISOString().slice(0, 10);
  const remaining = Math.max(0, minIntervalDays - diffDays);
  const eligible = diffDays >= minIntervalDays;

  return {
    minIntervalDays,
    daysSinceLastDonation: diffDays,
    eligibleByInterval: eligible,
    nextEligibleDate: nextIso,
    daysRemaining: remaining,
    guidanceNote: eligible
      ? `Standard ${minIntervalDays}-day interval guidance met (${diffDays} days since last donation). Hospital screening is still required.`
      : `Standard ${minIntervalDays}-day whole-blood guidance suggests waiting until ${nextIso} (${remaining} days remaining). Always follow medical advice.`,
  };
}

export interface ScoredDonorMatch {
  donor: BloodDonorProfile;
  matchScore: number;
  exactBloodMatch: boolean;
  sameDistrict: boolean;
  sameAreaOrUpazila: boolean;
  intervalGuidance: DonationIntervalGuidance;
}

export function matchDonorsForRequest(params: {
  donors: BloodDonorProfile[];
  requiredBloodGroup: BloodGroup;
  district: string;
  hospitalAddress?: string;
  includeCompatible?: boolean;
  referenceDate?: Date;
}): ScoredDonorMatch[] {
  const compatible = params.includeCompatible
    ? getCompatibleDonorGroups(params.requiredBloodGroup)
    : [params.requiredBloodGroup];
  const targetDistrict = params.district.trim().toLowerCase();
  const targetAddress = (params.hospitalAddress ?? '').trim().toLowerCase();

  const matches: ScoredDonorMatch[] = [];

  for (const donor of params.donors) {
    if (donor.verificationStatus !== 'verified') continue;
    if (donor.availabilityStatus !== 'available') continue;
    if (!donor.allowRequests) continue;
    if (!compatible.includes(donor.bloodGroup)) continue;

    const guidance = evaluateDonationIntervalGuidance(donor.lastDonationDate, params.referenceDate);
    if (!guidance.eligibleByInterval) continue;

    const exactBloodMatch = donor.bloodGroup === params.requiredBloodGroup;
    const donorDistrict = donor.district.trim().toLowerCase();
    const donorArea = donor.area.trim().toLowerCase();
    const donorUpazila = donor.upazila.trim().toLowerCase();

    const sameDistrict = Boolean(targetDistrict && donorDistrict === targetDistrict);
    const sameAreaOrUpazila = Boolean(
      targetAddress &&
        ((donorArea && targetAddress.includes(donorArea)) ||
          (donorUpazila && targetAddress.includes(donorUpazila))),
    );

    let score = 0;
    if (exactBloodMatch) score += 50;
    else score += 20;
    if (sameDistrict) score += 30;
    if (sameAreaOrUpazila) score += 20;

    matches.push({
      donor,
      matchScore: score,
      exactBloodMatch,
      sameDistrict,
      sameAreaOrUpazila,
      intervalGuidance: guidance,
    });
  }

  return matches.sort((a, b) => b.matchScore - a.matchScore);
}

export function computeBloodRequestProgress(params: {
  unitsNeeded: number;
  unitsConfirmed: number;
  donorsContacted: number;
  donorsAccepted: number;
}) {
  const unitsNeeded = Math.max(1, Math.round(params.unitsNeeded));
  const unitsConfirmed = Math.max(0, Math.min(unitsNeeded, Math.round(params.unitsConfirmed)));
  const unitsRemaining = Math.max(0, unitsNeeded - unitsConfirmed);
  const percentFulfilled = Math.round((unitsConfirmed / unitsNeeded) * 100);
  return {
    unitsNeeded,
    unitsConfirmed,
    unitsRemaining,
    donorsContacted: Math.max(0, params.donorsContacted),
    donorsAccepted: Math.max(0, params.donorsAccepted),
    percentFulfilled,
  };
}
