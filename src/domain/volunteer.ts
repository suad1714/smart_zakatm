export type VolunteerStatus =
  | 'pending_verification'
  | 'approved'
  | 'rejected'
  | 'suspended';

export type OpportunityCategory =
  | 'Food Distribution'
  | 'Education Support'
  | 'Community Development'
  | 'Blood Donation Campaign'
  | 'Medical Camp'
  | 'Disaster Relief'
  | 'Environmental Activities'
  | 'Fundraising'
  | 'Event Management';

export const OPPORTUNITY_CATEGORIES: OpportunityCategory[] = [
  'Food Distribution',
  'Education Support',
  'Community Development',
  'Blood Donation Campaign',
  'Medical Camp',
  'Disaster Relief',
  'Environmental Activities',
  'Fundraising',
  'Event Management',
];

export type OpportunityStatus = 'draft' | 'published' | 'closed' | 'cancelled' | 'completed';

export type ApplicationStatus = 'pending' | 'approved' | 'rejected' | 'assigned' | 'withdrawn';

export type AttendanceStatus = 'scheduled' | 'checked_in' | 'checked_out' | 'present' | 'late' | 'absent';

export type HourReviewStatus = 'not_submitted' | 'pending_review' | 'approved' | 'rejected';

export interface OpportunityTeamPlan {
  teamName: string;
  requiredCount: number;
}

export interface VolunteerProfile {
  id: number;
  userId: number;
  volunteerCode: string;
  fullName: string;
  phone: string;
  email: string;
  district: string;
  workingArea: string;
  skills: string;
  interests: string;
  availableDays: string;
  availableTimes: string;
  emergencyContact: string;
  intro: string;
  profilePictureUrl: string | null;
  status: VolunteerStatus;
  verifiedBy: number | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VolunteerOpportunity {
  id: number;
  title: string;
  description: string;
  category: OpportunityCategory;
  location: string;
  district: string;
  area: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  requiredVolunteers: number;
  assignedCount: number;
  applicationCount: number;
  requiredSkills: string;
  eligibility: string;
  applicationDeadline: string;
  responsibilities: string;
  coordinatorName: string;
  coordinatorPhone?: string | null;
  coordinatorEmail?: string | null;
  shifts: string[];
  teams: OpportunityTeamPlan[];
  status: OpportunityStatus;
  relatedBloodCamp: boolean;
  createdBy: number;
  createdAt: string;
  updatedAt: string;
}

export interface VolunteerApplication {
  id: number;
  opportunityId: number;
  opportunityTitle?: string;
  eventDate?: string;
  district?: string;
  location?: string;
  volunteerId: number;
  volunteerCode?: string;
  volunteerName?: string;
  volunteerDistrict?: string;
  volunteerSkills?: string;
  userId: number;
  message: string;
  selectedShift: string | null;
  status: ApplicationStatus;
  reviewedBy: number | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VolunteerAssignment {
  id: number;
  opportunityId: number;
  applicationId: number;
  volunteerId: number;
  volunteerCode?: string;
  volunteerName?: string;
  userId: number;
  teamName: string;
  roleNotes: string;
  opportunityTitle: string;
  category: string;
  location: string;
  district: string;
  area: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  responsibilities: string;
  coordinatorName: string;
  coordinatorPhone: string;
  coordinatorEmail: string;
  opportunityStatus: OpportunityStatus;
  attendance?: VolunteerAttendance | null;
  createdAt: string;
}

export interface VolunteerAttendance {
  id: number;
  assignmentId: number;
  opportunityId: number;
  opportunityTitle?: string;
  eventDate?: string;
  volunteerId: number;
  volunteerCode?: string;
  volunteerName?: string;
  userId: number;
  checkInAt: string | null;
  checkOutAt: string | null;
  submittedHours: number;
  approvedHours: number;
  completionReport: string;
  attendanceStatus: AttendanceStatus;
  reviewStatus: HourReviewStatus;
  reviewedBy: number | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  updatedAt: string;
}

export interface EligibilityCheckResult {
  allowed: boolean;
  reason?: string;
}

export function canApplyToOpportunity(params: {
  volunteerStatus: VolunteerStatus;
  opportunityStatus: OpportunityStatus;
  applicationDeadline: string;
  requiredVolunteers: number;
  assignedCount: number;
  hasActiveApplication: boolean;
  now?: Date;
}): EligibilityCheckResult {
  const now = params.now ?? new Date();
  if (params.volunteerStatus !== 'approved') {
    return {
      allowed: false,
      reason: 'Only verified and approved volunteers can apply for opportunities.',
    };
  }
  if (params.opportunityStatus !== 'published') {
    return {
      allowed: false,
      reason: 'This opportunity is not currently open for applications.',
    };
  }
  if (params.hasActiveApplication) {
    return {
      allowed: false,
      reason: 'You have already applied for this opportunity.',
    };
  }
  if (params.assignedCount >= params.requiredVolunteers) {
    return {
      allowed: false,
      reason: 'This opportunity has reached full volunteer capacity.',
    };
  }
  const deadlineEnd = new Date(`${params.applicationDeadline}T23:59:59Z`);
  if (!Number.isNaN(deadlineEnd.getTime()) && now.getTime() > deadlineEnd.getTime()) {
    return {
      allowed: false,
      reason: 'The application deadline for this opportunity has passed.',
    };
  }
  return { allowed: true };
}

export function canWithdrawApplication(status: ApplicationStatus): EligibilityCheckResult {
  if (status === 'pending' || status === 'approved') {
    return { allowed: true };
  }
  if (status === 'assigned') {
    return {
      allowed: false,
      reason: 'Assigned applications cannot be withdrawn directly. Contact your coordinator.',
    };
  }
  return {
    allowed: false,
    reason: 'This application can no longer be withdrawn.',
  };
}

export function validateHoursReview(params: {
  reviewerUserId: number;
  volunteerUserId: number;
  hours: number;
}): EligibilityCheckResult {
  if (params.reviewerUserId === params.volunteerUserId) {
    return {
      allowed: false,
      reason: 'Volunteers cannot approve or review their own attendance records.',
    };
  }
  if (!Number.isFinite(params.hours) || params.hours < 0 || params.hours > 24) {
    return {
      allowed: false,
      reason: 'Working hours must be between 0 and 24 hours per assignment.',
    };
  }
  return { allowed: true };
}

export function computeHoursBetween(checkInIso: string | null, checkOutIso: string | null): number {
  if (!checkInIso || !checkOutIso) return 0;
  const start = new Date(checkInIso).getTime();
  const end = new Date(checkOutIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round(((end - start) / (1000 * 60 * 60)) * 100) / 100;
}
