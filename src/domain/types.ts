export type LanguageCode = 'en' | 'bn';

export type UserRole =
  | 'guest'
  | 'donor'
  | 'admin'
  | 'scholar'
  | 'partner'
  | 'volunteer_coordinator'
  | 'blood_coordinator';

export type CapabilityRole =
  | 'volunteer'
  | 'blood_donor'
  | 'volunteer_coordinator'
  | 'blood_coordinator'
  | 'super_admin';

export type GiftType = 'zakat' | 'donation';

export type PaymentMethod = 'bkash' | 'nagad' | 'card' | 'bank_transfer';

export type TransactionMode = 'mock' | 'sandbox' | 'live';

export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'cancelled' | 'refunded';

export type PaymentModeSetting = 'disabled' | 'mock' | 'sandbox' | 'live';

export type GatewayId = 'bkash' | 'nagad' | 'sslcommerz';

export interface GatewayAvailabilityStatus {
  id: GatewayId;
  displayName: string;
  configured: boolean;
  enabled: boolean;
  mode: 'disabled' | 'mock' | 'sandbox' | 'live' | 'unavailable';
  available: boolean;
  isTestMode: boolean;
  message: string;
}

export interface PaymentMethodAvailability {
  id: PaymentMethod;
  gatewayId: GatewayId;
  label: string;
  mode: 'disabled' | 'mock' | 'sandbox' | 'live' | 'unavailable';
  available: boolean;
  isTestMode: boolean;
  message: string;
}

export interface PaymentAvailabilityResponse {
  paymentMode: PaymentModeSetting;
  anyAvailable: boolean;
  globalNotice: string;
  providers: Record<GatewayId, GatewayAvailabilityStatus>;
  methods: PaymentMethodAvailability[];
}

export type NisabBasis = 'silver' | 'gold';

export type CampaignCategory = 'surgery' | 'dialysis' | 'medicine';

export type AutoPaySchedule = 'ramadan_yearly' | 'monthly' | 'annual';

export type AutoPayStatus = 'active' | 'paused' | 'cancelled' | 'failed_max_retries';

export type ReminderChannel = 'email' | 'sms' | 'in_app';

export type ReminderStatus = 'active' | 'paused' | 'disabled';

export interface User {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  capabilities?: CapabilityRole[];
  status: 'active' | 'locked';
  mustChangePassword?: boolean;
  preferredLanguage: LanguageCode;
  createdAt: string;
}

export interface ZakatConfig {
  goldPricePerGramBdt: number;
  silverPricePerGramBdt: number;
  goldNisabGrams: number;
  silverNisabGrams: number;
  nisabBasis: NisabBasis;
  zakatRate: number;
  minDonationBdt: number;
  ramadanYear: number;
  ramadanStartDate: string;
  ramadanEndDate: string;
  metalPricesUpdatedAt?: string;
}

export interface ZakatInput {
  cash: number;
  goldGrams: number;
  silverGrams: number;
  investments: number;
  businessAssets?: number;
  debts: number;
  heldFullLunarYear: boolean;
}

export interface ZakatCalculationResult {
  cash: number;
  goldGrams: number;
  silverGrams: number;
  goldValueBdt: number;
  silverValueBdt: number;
  investments: number;
  businessAssets: number;
  debts: number;
  zakatableWealth: number;
  netWealth: number;
  nisabThresholdBdt: number;
  goldNisabThresholdBdt: number;
  silverNisabThresholdBdt: number;
  nisabBasis: NisabBasis;
  meetsNisab: boolean;
  heldFullLunarYear: boolean;
  isZakatDue: boolean;
  zakatDue: number;
}

export interface SavedZakatCalculation extends ZakatCalculationResult {
  id: number;
  userId: number;
  createdAt: string;
}

export interface Recipient {
  id: number;
  name: string;
  nameBn: string;
  type: 'hospital' | 'charity';
  category: string;
  categoryBn: string;
  defaultPercent: number;
  scholarApproved: boolean;
  isActive: boolean;
}

export interface Campaign {
  id: number;
  recipientId: number;
  recipientName: string;
  title: string;
  titleBn: string;
  category: CampaignCategory;
  goalBdt: number;
  raisedBdt: number;
  percentFunded: number;
  verifiedPartner: boolean;
  isActive: boolean;
  isDemo: boolean;
  imageUrl: string;
}

export interface PatientCase {
  id: number;
  recipientId: number;
  recipientName: string;
  caseRef: string;
  title: string;
  titleBn: string;
  category: CampaignCategory;
  amountNeededBdt: number;
  raisedBdt: number;
  percentFunded: number;
  hospitalVerified: boolean;
  scholarApprovedRecipient: boolean;
  anonymisedPatientId: string;
  billRef: string;
  summary: string;
  summaryBn: string;
  verificationStatus: 'verified' | 'pending_review' | 'rejected';
  submittedDateLabel: string;
  isDemo: boolean;
  imageUrl: string;
}

export interface AllocationInput {
  recipientId: number;
  percent: number;
  caseId?: number | null;
  campaignId?: number | null;
}

export interface ComputedAllocation {
  recipientId: number;
  recipientName: string;
  percent: number;
  amountBdt: number;
  billOrCampaignRef: string;
  anonymisedPatientId: string | null;
  caseId: number | null;
  campaignId: number | null;
}

export interface AllocationRecord extends ComputedAllocation {
  id: number;
  donationId: number;
}

export interface Receipt {
  id: number;
  donationId: number;
  receiptRef: string;
  issuedAt: string;
  verificationToken: string;
  scholarEligibilityNote: string | null;
}

export interface Donation {
  id: number;
  userId: number;
  date: string;
  type: GiftType;
  amountBdt: number;
  anonymous: boolean;
  recurring: boolean;
  paymentMethod: PaymentMethod;
  status: PaymentStatus;
  providerReference: string | null;
  isSandbox: boolean;
  transactionMode?: TransactionMode;
  expiresAt?: string | null;
  isDemo: boolean;
  planId: number | null;
  summaryLabel: string;
  peopleHelpedEstimate: number;
  refundedAt?: string | null;
  refundReason?: string | null;
  reconciledAt?: string | null;
  allocations: AllocationRecord[];
  receipt: Receipt | null;
}

export interface AutoPayPlan {
  id: number;
  userId: number;
  title: string;
  amountBdt: number;
  schedule: AutoPaySchedule;
  method: PaymentMethod;
  nextRunAt: string;
  noticeSentAt: string | null;
  failedAttempts: number;
  maxRetries: number;
  status: AutoPayStatus;
  createdAt: string;
}

export interface Reminder {
  id: number;
  userId: number;
  planId: number;
  label: string;
  channel: ReminderChannel;
  scheduledAt: string;
  status: ReminderStatus;
  consent: boolean;
  createdAt: string;
}

export interface RamadanPlan {
  id: number;
  userId: number;
  year: number;
  targetAmountBdt: number;
  plannedAmountBdt: number;
  savedZakatCalculationId: number | null;
  linkedZakatDueBdt: number | null;
  status: 'active' | 'completed' | 'archived';
  notes: string;
  updatedAt: string;
  reminders: Reminder[];
}

export interface ApprovedKnowledgeItem {
  id: number;
  topic: string;
  language: LanguageCode;
  title: string;
  content: string;
  source: string;
  scholarApprovalStatus: 'approved' | 'pending' | 'rejected';
  version: string;
}

export interface AIMessage {
  id: number;
  conversationId: number;
  role: 'user' | 'assistant';
  messageText: string;
  safetyFlag: string | null;
  citations?: { title: string; source: string }[];
  escalateToScholar?: boolean;
  createdAt: string;
}

export interface AppNotification {
  id: number;
  userId: number;
  category: 'volunteer' | 'blood' | 'system';
  title: string;
  message: string;
  linkPath: string | null;
  channel: 'in_app' | 'sms' | 'email';
  status: 'unread' | 'read';
  readAt: string | null;
  createdAt: string;
}
