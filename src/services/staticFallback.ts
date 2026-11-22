import {
  AIMessage,
  ApprovedKnowledgeItem,
  AutoPayPlan,
  AutoPaySchedule,
  Campaign,
  Donation,
  LanguageCode,
  NisabBasis,
  PatientCase,
  PaymentMethod,
  RamadanPlan,
  Recipient,
  SavedZakatCalculation,
  User,
  ZakatConfig,
} from '../domain/types';
import { calculateZakat, DEFAULT_ZAKAT_CONFIG } from '../domain/zakat';
import { computeAllocationAmounts, validateAllocations } from '../domain/allocations';
import {
  applyAutoPayFailure,
  AUTOPAY_MAX_FAILED_RETRIES,
  canCancelAutoPayBeforeExecution,
  computeRamadanPlanProgress,
  deriveDonorMetrics,
  filterYearlyZakatStatement,
  isAutoPayNoticeRequired,
} from '../domain/transactions';
import { buildClientReceiptPdfBlob, buildClientYearlyStatementPdfBlob } from './clientPdf';

const STORAGE_KEY = 'sz_static_store_v1';

interface StoredUser extends User {
  password: string;
  failedLoginAttempts: number;
  lockedUntil: string | null;
}

interface StoredCase extends PatientCase {
  isVerifiedFlag?: boolean;
}

interface StoredAuditLog {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string | null;
  created_at: string;
}

interface StaticStore {
  nextId: number;
  config: ZakatConfig;
  users: StoredUser[];
  sessions: Record<string, number>;
  otpCodes: Record<string, { code: string; purpose: 'login' | 'reset'; expiresAt: number }>;
  recipients: Recipient[];
  campaigns: Campaign[];
  cases: StoredCase[];
  calculations: SavedZakatCalculation[];
  donations: Donation[];
  autoPayPlans: AutoPayPlan[];
  ramadanPlans: RamadanPlan[];
  aiConversations: Record<string, { id: number; messages: AIMessage[] }>;
  auditLogs: StoredAuditLog[];
}

const APPROVED_KB: ApprovedKnowledgeItem[] = [
  {
    id: 1,
    topic: 'savings',
    language: 'en',
    title: 'What Counts as Zakatable Wealth',
    content:
      'Zakatable wealth includes cash in hand, bank savings and current accounts, fixed deposits, gold and silver held, tradable business inventory, and zakatable investment assets that have remained above Nisab for one full lunar year (Hawl). Non-tradable personal residence and everyday household items are generally excluded.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 2,
    topic: 'gold',
    language: 'en',
    title: 'How to Value Gold & Silver',
    content:
      'Enter the total weight of your gold and silver in grams or Vori (1 Vori = 11.664g in Bangladesh) using current local market resale rates per gram in BDT. In Smart Zakat, configurable benchmark rates convert your holdings into BDT so 2.5% applies once net wealth meets Nisab.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 3,
    topic: 'debts',
    language: 'en',
    title: 'Deducting Debts & Liabilities',
    content:
      'Immediate short-term debts and personal or business liabilities currently due within the lunar year—such as unpaid utility bills, rent, short-term loans, or immediate installments—may be deducted from gross zakatable wealth before applying 2.5%. Multi-year long-term mortgage principal treatment can vary by scholarly school; consult a qualified scholar for complex debt structures.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 4,
    topic: 'recipients',
    language: 'en',
    title: 'Who Can Receive Zakat',
    content:
      'Zakat may only be distributed to the eight Quranic categories of eligible recipients, including the poor (Al-Fuqara), the needy (Al-Masakin), and verified indigent patients unable to afford essential medical bills. On Smart Zakat, only scholar-approved hospital and charity programmes receive Zakat. Voluntary Sadaqah (general donations) is tracked separately and never counted as Zakat.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 5,
    topic: 'nisab',
    language: 'en',
    title: 'Nisab Threshold & Lunar Year (Hawl)',
    content:
      'Zakat becomes obligatory when net zakatable wealth equals or exceeds the Nisab threshold (7.5 Vori / 87.48g of gold or 52.5 Vori / 612.36g of silver) and remains above Nisab for one full lunar year (Hawl). Silver Nisab is often used in Bangladesh to maximise benefit for eligible recipients, though scholars may advise either standard.',
    source: 'Smart Zakat Scholar Board Guide v1.0',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 6,
    topic: 'platform',
    language: 'en',
    title: 'How to Use Smart Zakat',
    content:
      'Use the Zakat Calculator to compute 2.5% of net wealth, choose scholar-approved recipients or hospital-verified patient bills on Distribute & Pay, complete payment through a verified method, and download your PDF receipt or yearly Zakat statement from Dashboard Receipts or History.',
    source: 'Smart Zakat User Guide v3.0',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 7,
    topic: 'savings',
    language: 'bn',
    title: 'নগদ অর্থ, সঞ্চয় ও যাকাতযোগ্য সম্পদ',
    content:
      'হাতে থাকা নগদ অর্থ, ব্যাংক সঞ্চয়ী ও চলতি হিসাব, এফডিআর, স্বর্ণ-রূপা, বিক্রয়যোগ্য ব্যবসায়িক পণ্য এবং বিনিয়োগকৃত মূলধন যাকাতযোগ্য সম্পদের অন্তর্ভুক্ত। ব্যক্তিগত বসবাসের বাড়ি ও নিত্যপ্রয়োজনীয় ব্যবহার্য সামগ্রী সাধারণত যাকাতের হিসাবের বাইরে থাকে।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 8,
    topic: 'gold',
    language: 'bn',
    title: 'স্বর্ণ ও রূপার মূল্য নির্ধারণ',
    content:
      'আপনার মালিকানাধীন স্বর্ণ ও রূপার মোট ওজন গ্রামে বা ভরিতে (বাংলাদেশে ১ ভরি = ১১.৬৬৪ গ্রাম) হিসাব করে স্থানীয় বাজারের বর্তমান বিক্রয়মূল্য অনুযায়ী মূল্যায়ন করুন। স্মার্ট যাকাত ক্যালকুলেটর স্বয়ংক্রিয়ভাবে টাকায় রূপান্তর করে ২.৫% যাকাত গণনা করে।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 9,
    topic: 'debts',
    language: 'bn',
    title: 'স্বল্পমেয়াদি ঋণ ও দায় বাদ দেওয়া',
    content:
      'চলতি বছরে তাৎক্ষণিকভাবে পরিশোধযোগ্য স্বল্পমেয়াদি ঋণ ও বকেয়া দায় (যেমন বকেয়া ভাড়া, বিল, বা স্বল্পমেয়াদি ঋণের কিস্তি) মোট যাকাতযোগ্য সম্পদ থেকে বাদ দিয়ে নিট সম্পদের ওপর ২.৫% যাকাত হিসাব করা যায়। দীর্ঘমেয়াদি ঋণ বা জটিল মাসআলার ক্ষেত্রে যোগ্য আলেমের পরামর্শ নেওয়া উত্তম।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 10,
    topic: 'recipients',
    language: 'bn',
    title: 'যাকাত পাওয়ার যোগ্য কারা',
    content:
      'যাকাত কেবল কুরআনে বর্ণিত আটটি নির্ধারিত খাতেই ব্যয় করা যায়, যেমন দরিদ্র, মিসকিন ও চিকিৎসার ব্যয় বহনে অক্ষম অভাবগ্রস্ত রোগী। স্মার্ট যাকাতে কেবল আলেম-অনুমোদিত প্রতিষ্ঠান যাকাত গ্রহণ করে। সাধারণ দান (সদকা) আলাদাভাবে হিসাব করা হয় এবং যাকাত হিসেবে গণ্য হয় না।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 11,
    topic: 'nisab',
    language: 'bn',
    title: 'নিসাব সীমা ও পূর্ণ চন্দ্রবছর (হাওল)',
    content:
      'নিট যাকাতযোগ্য সম্পদ নিসাব পরিমাণ (৭.৫ ভরি / ৮৭.৪৮ গ্রাম স্বর্ণ বা ৫২.৫ ভরি / ৬১২.৩৬ গ্রাম রূপার মূল্য) সমান বা তার বেশি হলে এবং পূর্ণ এক চন্দ্রবছর (হাওল) স্থায়ী থাকলে ২.৫% হারে যাকাত ফরজ হয়।',
    source: 'স্মার্ট যাকাত আলেম বোর্ড নির্দেশিকা ১.০',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
  {
    id: 12,
    topic: 'platform',
    language: 'bn',
    title: 'স্মার্ট যাকাত ব্যবহার নির্দেশিকা',
    content:
      'যাকাত ক্যালকুলেটরের মাধ্যমে নিট সম্পদের ২.৫% হিসাব করুন, বণ্টন ও পেমেন্ট পাতায় আলেম-অনুমোদিত গ্রহীতা বা হাসপাতাল-যাচাইকৃত রোগীর বিল নির্বাচন করুন এবং পেমেন্ট শেষে ড্যাশবোর্ড বা ইতিহাস পাতা থেকে PDF রসিদ বা বাৎসরিক যাকাত বিবরণী ডাউনলোড করুন।',
    source: 'স্মার্ট যাকাত ব্যবহার নির্দেশিকা ৩.০',
    scholarApprovalStatus: 'approved',
    version: '1.0',
  },
];

function createSeedStore(): StaticStore {
  const now = new Date().toISOString();
  const recipients: Recipient[] = [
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
    {
      id: 3,
      name: 'Care Foundation',
      nameBn: 'কেয়ার ফাউন্ডেশন',
      type: 'charity',
      category: 'Charity - medicine',
      categoryBn: 'দাতব্য - ওষুধ',
      defaultPercent: 25,
      scholarApproved: true,
      isActive: true,
    },
    {
      id: 4,
      name: 'Orphan Aid Trust',
      nameBn: 'অরফান এইড ট্রাস্ট',
      type: 'charity',
      category: 'Charity - food',
      categoryBn: 'দাতব্য - খাদ্য',
      defaultPercent: 0,
      scholarApproved: true,
      isActive: true,
    },
  ];

  const campaigns: Campaign[] = [
    {
      id: 1,
      recipientId: 2,
      recipientName: 'Mercy Medical Centre',
      title: 'Emergency Surgery Fund',
      titleBn: 'জরুরি সার্জারি তহবিল',
      category: 'surgery',
      goalBdt: 100000,
      raisedBdt: 72000,
      percentFunded: 72,
      verifiedPartner: true,
      isActive: true,
      isDemo: true,
      imageUrl: '/src/assets/images/case_hospital_care_1794931514065.jpg',
    },
    {
      id: 2,
      recipientId: 1,
      recipientName: 'City Hospital',
      title: 'Free Dialysis Centre',
      titleBn: 'বিনামূল্যে ডায়ালাইসিস কেন্দ্র',
      category: 'dialysis',
      goalBdt: 100000,
      raisedBdt: 45000,
      percentFunded: 45,
      verifiedPartner: true,
      isActive: true,
      isDemo: true,
      imageUrl: '/src/assets/images/case_hospital_care_1794931514065.jpg',
    },
    {
      id: 3,
      recipientId: 3,
      recipientName: 'Care Foundation',
      title: 'Child Medicine Pack',
      titleBn: 'শিশু চিকিৎসা ওষুধ প্যাক',
      category: 'medicine',
      goalBdt: 100000,
      raisedBdt: 60000,
      percentFunded: 60,
      verifiedPartner: true,
      isActive: true,
      isDemo: true,
      imageUrl: '/src/assets/images/campaign_medical_relief_1794931513564.jpg',
    },
  ];

  const cases: StoredCase[] = [
    {
      id: 1,
      recipientId: 1,
      recipientName: 'City Hospital',
      caseRef: '#A-2291',
      title: 'Heart surgery',
      titleBn: 'হৃদরোগের অস্ত্রোপচার',
      category: 'surgery',
      amountNeededBdt: 90000,
      raisedBdt: 58500,
      percentFunded: 65,
      hospitalVerified: true,
      scholarApprovedRecipient: true,
      anonymisedPatientId: 'P-***41',
      billRef: 'Bill #A-2291',
      summary: 'Hospital-confirmed cardiac valve procedure for an eligible low-income patient.',
      summaryBn: 'অসহায় ও যোগ্য রোগীর জন্য হাসপাতাল কর্তৃক নিশ্চিতকৃত হৃদরোগের অস্ত্রোপচার।',
      verificationStatus: 'verified',
      submittedDateLabel: '10 Nov 2026',
      isDemo: true,
      imageUrl: '/src/assets/images/case_hospital_care_1794931514065.jpg',
    },
    {
      id: 2,
      recipientId: 2,
      recipientName: 'Mercy Medical Centre',
      caseRef: '#B-1180',
      title: 'Dialysis, 3 months',
      titleBn: 'ডায়ালাইসিস, ৩ মাস',
      category: 'dialysis',
      amountNeededBdt: 36000,
      raisedBdt: 10800,
      percentFunded: 30,
      hospitalVerified: true,
      scholarApprovedRecipient: true,
      anonymisedPatientId: 'P-***17',
      billRef: 'Bill #M-5530',
      summary: 'Three-month renal dialysis cycle verified by Mercy Medical billing office.',
      summaryBn: 'মার্সি মেডিকেল বিলিং অফিস কর্তৃক যাচাইকৃত তিন মাসের ডায়ালাইসিস চিকিৎসা।',
      verificationStatus: 'verified',
      submittedDateLabel: '12 Nov 2026',
      isDemo: true,
      imageUrl: '/src/assets/images/case_hospital_care_1794931514065.jpg',
    },
    {
      id: 3,
      recipientId: 3,
      recipientName: 'Care Foundation',
      caseRef: '#C-0742',
      title: 'Child cancer care',
      titleBn: 'শিশু ক্যান্সার চিকিৎসা',
      category: 'medicine',
      amountNeededBdt: 150000,
      raisedBdt: 120000,
      percentFunded: 80,
      hospitalVerified: true,
      scholarApprovedRecipient: true,
      anonymisedPatientId: 'P-***88',
      billRef: 'Bill #C-0742',
      summary: 'Essential pediatric oncology medication cycle verified by partner hospital.',
      summaryBn: 'অংশীদার হাসপাতাল কর্তৃক যাচাইকৃত শিশু ক্যান্সার চিকিৎসার প্রয়োজনীয় ওষুধ।',
      verificationStatus: 'verified',
      submittedDateLabel: '14 Nov 2026',
      isDemo: true,
      imageUrl: '/src/assets/images/campaign_medical_relief_1794931513564.jpg',
    },
    {
      id: 4,
      recipientId: 1,
      recipientName: 'City Hospital',
      caseRef: '#D-3012',
      title: 'Orthopedic trauma care',
      titleBn: 'অর্থোপেডিক ট্রমা চিকিৎসা',
      category: 'surgery',
      amountNeededBdt: 65000,
      raisedBdt: 0,
      percentFunded: 0,
      hospitalVerified: false,
      scholarApprovedRecipient: true,
      anonymisedPatientId: 'P-***62',
      billRef: 'Bill #D-3012',
      summary: 'Awaiting final hospital billing signature.',
      summaryBn: 'হাসপাতালের চূড়ান্ত স্বাক্ষরের অপেক্ষায়।',
      verificationStatus: 'pending_review',
      submittedDateLabel: 'Today',
      isDemo: true,
      imageUrl: '/src/assets/images/case_hospital_care_1794931514065.jpg',
    },
    {
      id: 5,
      recipientId: 2,
      recipientName: 'Mercy Medical Centre',
      caseRef: '#E-4109',
      title: 'Kidney dialysis support',
      titleBn: 'কিডনি ডায়ালাইসিস সহায়তা',
      category: 'dialysis',
      amountNeededBdt: 42000,
      raisedBdt: 0,
      percentFunded: 0,
      hospitalVerified: false,
      scholarApprovedRecipient: true,
      anonymisedPatientId: 'P-***29',
      billRef: 'Bill #E-4109',
      summary: 'Pending medical eligibility review.',
      summaryBn: 'চিকিৎসা যোগ্যতা পর্যালোচনার অপেক্ষায়।',
      verificationStatus: 'pending_review',
      submittedDateLabel: 'Yesterday',
      isDemo: true,
      imageUrl: '/src/assets/images/case_hospital_care_1794931514065.jpg',
    },
    {
      id: 6,
      recipientId: 3,
      recipientName: 'Care Foundation',
      caseRef: '#F-5281',
      title: 'Pediatric respiratory meds',
      titleBn: 'শিশু শ্বাসযন্ত্রের ওষুধ',
      category: 'medicine',
      amountNeededBdt: 28000,
      raisedBdt: 0,
      percentFunded: 0,
      hospitalVerified: false,
      scholarApprovedRecipient: true,
      anonymisedPatientId: 'P-***93',
      billRef: 'Bill #F-5281',
      summary: 'Awaiting partner clinic invoice check.',
      summaryBn: 'ক্লিনিক ইনভয়েস যাচাইয়ের অপেক্ষায়।',
      verificationStatus: 'pending_review',
      submittedDateLabel: '15 Nov',
      isDemo: true,
      imageUrl: '/src/assets/images/campaign_medical_relief_1794931513564.jpg',
    },
  ];

  const donations: Donation[] = [
    {
      id: 1,
      userId: 1,
      date: '2026-10-04T10:30:00Z',
      type: 'zakat',
      amountBdt: 12500,
      anonymous: false,
      recurring: false,
      paymentMethod: 'bkash',
      status: 'succeeded',
      providerReference: 'BK-DEMO-10482',
      isSandbox: true,
      isDemo: true,
      planId: null,
      summaryLabel: '3 recipients',
      peopleHelpedEstimate: 14,
      allocations: [
        {
          id: 1,
          donationId: 1,
          recipientId: 1,
          recipientName: 'City Hospital',
          caseId: 1,
          campaignId: null,
          billOrCampaignRef: 'City Hospital - Bill #A-2291 (Heart surgery)',
          anonymisedPatientId: 'P-***41',
          amountBdt: 5000,
          percent: 40,
        },
        {
          id: 2,
          donationId: 1,
          recipientId: 2,
          recipientName: 'Mercy Medical Centre',
          caseId: 2,
          campaignId: null,
          billOrCampaignRef: 'Mercy Medical - Bill #M-5530 (Dialysis)',
          anonymisedPatientId: 'P-***17',
          amountBdt: 4375,
          percent: 35,
        },
        {
          id: 3,
          donationId: 1,
          recipientId: 3,
          recipientName: 'Care Foundation',
          caseId: null,
          campaignId: 3,
          billOrCampaignRef: 'Care Foundation - Medicine pack (12 patients)',
          anonymisedPatientId: null,
          amountBdt: 3125,
          percent: 25,
        },
      ],
      receipt: {
        id: 1,
        donationId: 1,
        receiptRef: 'ZK-10482',
        issuedAt: '2026-10-04T10:30:05Z',
        verificationToken: 'verify-zk-10482-demo',
        scholarEligibilityNote: 'Scholar-reviewed Zakat distribution paid directly to verified providers.',
      },
    },
    {
      id: 2,
      userId: 1,
      date: '2026-03-12T14:15:00Z',
      type: 'donation',
      amountBdt: 25000,
      anonymous: false,
      recurring: false,
      paymentMethod: 'card',
      status: 'succeeded',
      providerReference: 'CD-DEMO-10319',
      isSandbox: true,
      isDemo: true,
      planId: null,
      summaryLabel: 'Free Dialysis Centre',
      peopleHelpedEstimate: 10,
      allocations: [
        {
          id: 4,
          donationId: 2,
          recipientId: 1,
          recipientName: 'City Hospital',
          caseId: null,
          campaignId: 2,
          billOrCampaignRef: 'Free Dialysis Centre (Campaign)',
          anonymisedPatientId: null,
          amountBdt: 25000,
          percent: 100,
        },
      ],
      receipt: {
        id: 2,
        donationId: 2,
        receiptRef: 'DN-10319',
        issuedAt: '2026-03-12T14:15:05Z',
        verificationToken: 'verify-dn-10319-demo',
        scholarEligibilityNote: null,
      },
    },
    {
      id: 3,
      userId: 1,
      date: '2025-03-10T11:00:00Z',
      type: 'zakat',
      amountBdt: 45000,
      anonymous: false,
      recurring: false,
      paymentMethod: 'bank_transfer',
      status: 'succeeded',
      providerReference: 'BT-DEMO-09114',
      isSandbox: true,
      isDemo: true,
      planId: null,
      summaryLabel: 'Care Foundation',
      peopleHelpedEstimate: 16,
      allocations: [
        {
          id: 5,
          donationId: 3,
          recipientId: 3,
          recipientName: 'Care Foundation',
          caseId: null,
          campaignId: 3,
          billOrCampaignRef: 'Care Foundation - Pediatric Oncology Medicine',
          anonymisedPatientId: null,
          amountBdt: 45000,
          percent: 100,
        },
      ],
      receipt: {
        id: 3,
        donationId: 3,
        receiptRef: 'ZK-09114',
        issuedAt: '2025-03-10T11:00:05Z',
        verificationToken: 'verify-zk-09114-demo',
        scholarEligibilityNote: 'Scholar-reviewed Zakat distribution paid directly to verified providers.',
      },
    },
    {
      id: 4,
      userId: 1,
      date: '2024-03-02T09:45:00Z',
      type: 'zakat',
      amountBdt: 5000,
      anonymous: false,
      recurring: false,
      paymentMethod: 'nagad',
      status: 'succeeded',
      providerReference: 'NG-DEMO-07801',
      isSandbox: true,
      isDemo: true,
      planId: null,
      summaryLabel: 'City Hospital',
      peopleHelpedEstimate: 3,
      allocations: [
        {
          id: 6,
          donationId: 4,
          recipientId: 1,
          recipientName: 'City Hospital',
          caseId: 1,
          campaignId: null,
          billOrCampaignRef: 'City Hospital - Cardiac Care Support',
          anonymisedPatientId: 'P-***12',
          amountBdt: 5000,
          percent: 100,
        },
      ],
      receipt: {
        id: 4,
        donationId: 4,
        receiptRef: 'ZK-07801',
        issuedAt: '2024-03-02T09:45:05Z',
        verificationToken: 'verify-zk-07801-demo',
        scholarEligibilityNote: 'Scholar-reviewed Zakat distribution paid directly to verified providers.',
      },
    },
  ];

  const baseCalc = calculateZakat(
    {
      cash: 410000,
      goldGrams: 0,
      silverGrams: 0,
      investments: 120000,
      debts: 30000,
      heldFullLunarYear: true,
    },
    DEFAULT_ZAKAT_CONFIG,
  );

  return {
    nextId: 100,
    config: { ...DEFAULT_ZAKAT_CONFIG },
    users: [
      {
        id: 1,
        name: 'Rahim Ahmed',
        email: 'rahim@example.com',
        phone: '+8801711000001',
        password: 'DonorPass123!',
        role: 'donor',
        status: 'active',
        failedLoginAttempts: 0,
        lockedUntil: null,
        preferredLanguage: 'en',
        createdAt: now,
      },
      {
        id: 2,
        name: 'Nadia Karim (Admin)',
        email: 'admin@smartzakat.org',
        phone: '+8801711000002',
        password: 'AdminPass123!',
        role: 'admin',
        status: 'active',
        failedLoginAttempts: 0,
        lockedUntil: null,
        preferredLanguage: 'en',
        createdAt: now,
      },
    ],
    sessions: {},
    otpCodes: {},
    recipients,
    campaigns,
    cases,
    calculations: [
      {
        id: 1,
        userId: 1,
        ...baseCalc,
        createdAt: '2026-10-01T09:00:00Z',
      },
    ],
    donations,
    autoPayPlans: [
      {
        id: 1,
        userId: 1,
        title: 'Ramadan 2027',
        amountBdt: 12500,
        schedule: 'ramadan_yearly',
        method: 'bkash',
        nextRunAt: '2027-02-08T09:00:00Z',
        noticeSentAt: null,
        failedAttempts: 0,
        maxRetries: 3,
        status: 'active',
        createdAt: now,
      },
    ],
    ramadanPlans: [
      {
        id: 1,
        userId: 1,
        year: 2027,
        targetAmountBdt: 50000,
        plannedAmountBdt: 22500,
        savedZakatCalculationId: 1,
        linkedZakatDueBdt: baseCalc.zakatDue,
        status: 'active',
        notes: 'Split across pre-Ramadan, mid-month, and final 10 nights.',
        updatedAt: now,
        reminders: [
          {
            id: 1,
            userId: 1,
            planId: 1,
            label: 'Pre-Ramadan asset review reminder',
            channel: 'email',
            scheduledAt: '2027-02-01T09:00:00Z',
            status: 'active',
            consent: true,
            createdAt: now,
          },
        ],
      },
    ],
    aiConversations: {},
    auditLogs: [
      {
        id: 1,
        action: 'SYSTEM_SEEDED',
        entity_type: 'platform',
        entity_id: '1',
        created_at: now,
      },
    ],
  };
}

function loadStore(): StaticStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as StaticStore;
    }
  } catch {
    // ignore storage corruption
  }
  const seeded = createSeedStore();
  saveStore(seeded);
  return seeded;
}

function saveStore(store: StaticStore): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}

function toPublicUser(u: StoredUser): User {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    status: u.status,
    preferredLanguage: u.preferredLanguage,
    createdAt: u.createdAt,
  };
}

function throwApi(code: string, message: string, status: number): never {
  throw { isStaticApiError: true, code, message, status };
}

function getCurrentUser(store: StaticStore, token: string | null): StoredUser | null {
  if (!token) return null;
  const userId = store.sessions[token];
  if (!userId) return null;
  return store.users.find((u) => u.id === userId) ?? null;
}

function requireCurrentUser(store: StaticStore, token: string | null): StoredUser {
  const user = getCurrentUser(store, token);
  if (!user) {
    throwApi('UNAUTHENTICATED', 'Authentication required. Please sign in to continue.', 401);
  }
  return user;
}

function requireRole(user: StoredUser, ...roles: User['role'][]): void {
  if (!roles.includes(user.role)) {
    throwApi('FORBIDDEN', 'You do not have permission for this action.', 403);
  }
}

function matchAssistantTopic(query: string): string {
  const q = query.toLowerCase().replace(/[?!.,।]/g, ' ').replace(/\s+/g, ' ').trim();
  if (q.includes('savings') || q.includes('cash') || q.includes('bank') || q.includes('নগদ') || q.includes('সঞ্চয়')) {
    return 'savings';
  }
  if (q.includes('gold') || q.includes('silver') || q.includes('vori') || q.includes('স্বর্ণ') || q.includes('রূপা')) {
    return 'gold';
  }
  if (q.includes('debt') || q.includes('deduct') || q.includes('loan') || q.includes('ঋণ') || q.includes('দায়')) {
    return 'debts';
  }
  if (q.includes('recipient') || q.includes('receive') || q.includes('who can') || q.includes('গ্রহীতা') || q.includes('কারা')) {
    return 'recipients';
  }
  if (q.includes('nisab') || q.includes('hawl') || q.includes('lunar') || q.includes('নিসাব') || q.includes('হাওল')) {
    return 'nisab';
  }
  return 'platform';
}

export function handleStaticApiRequest<T>(
  rawPath: string,
  options: RequestInit = {},
  token: string | null,
  guestSessionId: string,
): T {
  const store = loadStore();
  const method = (options.method || 'GET').toUpperCase();
  const url = new URL(rawPath, 'https://smartzakat.local');
  const pathname = url.pathname;
  let body: Record<string, unknown> = {};
  if (typeof options.body === 'string' && options.body.trim()) {
    try {
      body = JSON.parse(options.body) as Record<string, unknown>;
    } catch {
      body = {};
    }
  }

  const nextId = () => {
    store.nextId += 1;
    return store.nextId;
  };

  // ---- AUTH ----
  if (pathname === '/api/v1/auth/me' && method === 'GET') {
    const user = getCurrentUser(store, token);
    return { user: user ? toPublicUser(user) : null } as T;
  }

  if (pathname === '/api/v1/auth/login' && method === 'POST') {
    const identifier = String(body.identifier || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = store.users.find(
      (u) => u.email.toLowerCase() === identifier || (u.phone && u.phone === identifier),
    );
    if (!user) {
      throwApi('INVALID_CREDENTIALS', 'Invalid email/phone or password.', 401);
    }
    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
      throwApi('ACCOUNT_LOCKED', 'Account temporarily locked after repeated failures.', 423);
    }
    if (user.password !== password) {
      user.failedLoginAttempts += 1;
      if (user.failedLoginAttempts >= 5) {
        user.lockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      }
      saveStore(store);
      throwApi('INVALID_CREDENTIALS', 'Invalid email/phone or password.', 401);
    }
    user.failedLoginAttempts = 0;
    user.lockedUntil = null;
    const newToken = `sbx_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    store.sessions[newToken] = user.id;
    saveStore(store);
    return { user: toPublicUser(user), sessionToken: newToken } as T;
  }

  if (pathname === '/api/v1/auth/register' && method === 'POST') {
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = body.phone ? String(body.phone).trim() : null;
    const password = String(body.password || '');
    const preferredLanguage: LanguageCode = body.preferredLanguage === 'bn' ? 'bn' : 'en';

    if (name.length < 2) throwApi('INVALID_INPUT', 'Please enter your full name.', 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throwApi('INVALID_EMAIL', 'Please enter a valid email address.', 400);
    }
    if (password.length < 8) {
      throwApi('WEAK_PASSWORD', 'Password must be at least 8 characters long.', 400);
    }
    if (store.users.some((u) => u.email.toLowerCase() === email)) {
      throwApi('DUPLICATE_EMAIL', 'An account with this email already exists.', 409);
    }
    if (phone && store.users.some((u) => u.phone === phone)) {
      throwApi('DUPLICATE_PHONE', 'An account with this phone number already exists.', 409);
    }

    const newUser: StoredUser = {
      id: nextId(),
      name,
      email,
      phone,
      password,
      role: 'donor',
      status: 'active',
      failedLoginAttempts: 0,
      lockedUntil: null,
      preferredLanguage,
      createdAt: new Date().toISOString(),
    };
    store.users.push(newUser);
    const newToken = `sbx_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    store.sessions[newToken] = newUser.id;
    saveStore(store);
    return { user: toPublicUser(newUser), sessionToken: newToken } as T;
  }

  if (pathname === '/api/v1/auth/otp/send' && method === 'POST') {
    const phone = String(body.phone || '').trim();
    if (phone.length < 6) throwApi('INVALID_PHONE', 'Enter a valid phone number.', 400);
    const code = String(Math.floor(100000 + Math.random() * 900000));
    store.otpCodes[phone] = { code, purpose: 'login', expiresAt: Date.now() + 5 * 60 * 1000 };
    saveStore(store);
    return { sent: true, sandbox: true, expiresAt: new Date(Date.now() + 300000).toISOString(), sandboxCodeHint: code } as T;
  }

  if (pathname === '/api/v1/auth/otp/verify' && method === 'POST') {
    const phone = String(body.phone || '').trim();
    const code = String(body.code || '').trim();
    const entry = store.otpCodes[phone];
    if (!entry || entry.code !== code || entry.expiresAt < Date.now()) {
      throwApi('INVALID_OTP', 'Invalid or expired OTP verification code.', 401);
    }
    delete store.otpCodes[phone];
    let user = store.users.find((u) => u.phone === phone);
    if (!user) {
      user = {
        id: nextId(),
        name: `Donor ${phone.slice(-4)}`,
        email: `phone-${phone.replace(/\D/g, '')}@smartzakat.local`,
        phone,
        password: `Otp_${Date.now()}`,
        role: 'donor',
        status: 'active',
        failedLoginAttempts: 0,
        lockedUntil: null,
        preferredLanguage: 'en',
        createdAt: new Date().toISOString(),
      };
      store.users.push(user);
    }
    const newToken = `sbx_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    store.sessions[newToken] = user.id;
    saveStore(store);
    return { user: toPublicUser(user), sessionToken: newToken } as T;
  }

  if (pathname === '/api/v1/auth/password/reset-request' && method === 'POST') {
    const contact = String(body.contact || '').trim();
    if (contact.length < 4) throwApi('INVALID_CONTACT', 'Enter your email or phone.', 400);
    const code = String(Math.floor(100000 + Math.random() * 900000));
    store.otpCodes[contact] = { code, purpose: 'reset', expiresAt: Date.now() + 5 * 60 * 1000 };
    saveStore(store);
    return { sent: true, sandbox: true, expiresAt: new Date(Date.now() + 300000).toISOString(), sandboxCodeHint: code } as T;
  }

  if (pathname === '/api/v1/auth/password/reset-confirm' && method === 'POST') {
    const contact = String(body.contact || '').trim();
    const code = String(body.code || '').trim();
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 8) {
      throwApi('WEAK_PASSWORD', 'New password must be at least 8 characters long.', 400);
    }
    const entry = store.otpCodes[contact];
    if (!entry || entry.code !== code || entry.expiresAt < Date.now()) {
      throwApi('INVALID_OTP', 'Invalid or expired recovery code.', 401);
    }
    const user = store.users.find(
      (u) => u.email.toLowerCase() === contact.toLowerCase() || u.phone === contact,
    );
    if (!user) throwApi('NOT_FOUND', 'No account found for this contact.', 404);
    user.password = newPassword;
    user.failedLoginAttempts = 0;
    user.lockedUntil = null;
    delete store.otpCodes[contact];
    saveStore(store);
    return { reset: true } as T;
  }

  if (pathname === '/api/v1/auth/logout' && method === 'POST') {
    if (token) delete store.sessions[token];
    saveStore(store);
    return { signedOut: true } as T;
  }

  if (pathname === '/api/v1/auth/language' && method === 'PUT') {
    const lang: LanguageCode = body.language === 'bn' ? 'bn' : 'en';
    const user = getCurrentUser(store, token);
    if (user) {
      user.preferredLanguage = lang;
      saveStore(store);
    }
    return { language: lang } as T;
  }

  if (pathname === '/api/v1/auth/profile' && method === 'PATCH') {
    const user = requireCurrentUser(store, token);
    const name = String(body.name ?? '').trim();
    const phone = body.phone !== undefined && body.phone !== null && String(body.phone).trim()
      ? String(body.phone).trim()
      : null;
    if (name.length < 2) throwApi('INVALID_INPUT', 'Full name must be at least 2 characters.', 400);
    if (phone && store.users.some((u) => u.phone === phone && u.id !== user.id)) {
      throwApi('DUPLICATE_PHONE', 'An account with this phone number already exists.', 409);
    }
    user.name = name;
    user.phone = phone;
    store.auditLogs.unshift({
      id: nextId(),
      action: 'PROFILE_UPDATED',
      entity_type: 'user',
      entity_id: String(user.id),
      created_at: new Date().toISOString(),
    });
    saveStore(store);
    return { user: toPublicUser(user) } as T;
  }

  // ---- PUBLIC ----
  if (pathname === '/api/v1/public/config' && method === 'GET') {
    return { config: store.config } as T;
  }

  if (pathname === '/api/v1/public/impact' && method === 'GET') {
    const succeeded = store.donations.filter((d) => d.status === 'succeeded');
    return {
      impact: {
        totalDonatedBdt: succeeded.reduce((s, d) => s + d.amountBdt, 0),
        patientsHelped: succeeded.reduce((s, d) => s + d.peopleHelpedEstimate, 0),
        partnerHospitals: store.recipients.filter((r) => r.type === 'hospital' && r.isActive).length,
        verifiedCasesCount: store.cases.filter((c) => c.verificationStatus === 'verified').length,
        totalVerifiedTransactions: succeeded.length,
        approvedVolunteers: 3,
        openOpportunities: 4,
        verifiedBloodDonors: 4,
        activeBloodRequests: 3,
        refreshedAt: new Date().toISOString(),
      },
    } as T;
  }

  if (pathname === '/api/v1/public/recipients' && method === 'GET') {
    const scholarOnly = url.searchParams.get('scholarApproved') === 'true';
    const recipients = store.recipients.filter(
      (r) => r.isActive && (!scholarOnly || r.scholarApproved),
    );
    return { recipients } as T;
  }

  if (pathname === '/api/v1/public/campaigns' && method === 'GET') {
    const category = url.searchParams.get('category') || 'all';
    const campaigns = store.campaigns
      .filter((c) => c.isActive && c.verifiedPartner && (category === 'all' || c.category === category))
      .map((c) => ({
        ...c,
        percentFunded: c.goalBdt > 0 ? Math.min(100, Math.round((c.raisedBdt / c.goalBdt) * 100)) : 0,
      }));
    return { campaigns, page: 1, limit: 20 } as T;
  }

  if (pathname === '/api/v1/public/cases' && method === 'GET') {
    const category = url.searchParams.get('category') || 'all';
    const cases = store.cases
      .filter(
        (c) =>
          c.hospitalVerified &&
          c.verificationStatus === 'verified' &&
          (category === 'all' || c.category === category),
      )
      .map((c) => ({
        ...c,
        percentFunded:
          c.amountNeededBdt > 0 ? Math.min(100, Math.round((c.raisedBdt / c.amountNeededBdt) * 100)) : 0,
      }));
    return { cases, page: 1, limit: 20 } as T;
  }

  // ---- DONOR ----
  if (pathname === '/api/v1/donor/calculations' && method === 'GET') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const calculations = store.calculations
      .filter((c) => c.userId === user.id)
      .sort((a, b) => b.id - a.id);
    return { calculations } as T;
  }

  if (pathname === '/api/v1/donor/calculations' && method === 'POST') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const result = calculateZakat(
      {
        cash: Number(body.cash || 0),
        goldGrams: Number(body.goldGrams || 0),
        silverGrams: Number(body.silverGrams || 0),
        investments: Number(body.investments || 0),
        debts: Number(body.debts || 0),
        heldFullLunarYear: Boolean(body.heldFullLunarYear),
      },
      store.config,
    );
    const saved: SavedZakatCalculation = {
      id: nextId(),
      userId: user.id,
      ...result,
      createdAt: new Date().toISOString(),
    };
    store.calculations.unshift(saved);
    saveStore(store);
    return { calculation: saved } as T;
  }

  if (pathname === '/api/v1/donor/dashboard' && method === 'GET') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const userDonations = store.donations.filter((d) => d.userId === user.id);
    const latestCalc = store.calculations
      .filter((c) => c.userId === user.id)
      .sort((a, b) => b.id - a.id)[0];
    const metrics = deriveDonorMetrics(
      userDonations,
      latestCalc?.zakatDue ?? 0,
      new Date().getUTCFullYear(),
    );
    const succeeded = userDonations
      .filter((d) => d.status === 'succeeded')
      .sort((a, b) => b.date.localeCompare(a.date));
    const autoPay =
      store.autoPayPlans.find(
        (p) => p.userId === user.id && (p.status === 'active' || p.status === 'paused'),
      ) ?? null;
    return {
      metrics,
      recentDonations: succeeded.slice(0, 5),
      impactDonations: succeeded,
      autoPay,
    } as T;
  }

  if (pathname === '/api/v1/donor/donations' && method === 'GET') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const userDonations = store.donations.filter((d) => d.userId === user.id);
    const latestCalc = store.calculations
      .filter((c) => c.userId === user.id)
      .sort((a, b) => b.id - a.id)[0];
    const metrics = deriveDonorMetrics(
      userDonations,
      latestCalc?.zakatDue ?? 0,
      new Date().getUTCFullYear(),
    );
    const succeeded = userDonations
      .filter((d) => d.status === 'succeeded')
      .sort((a, b) => b.date.localeCompare(a.date));
    return { donations: succeeded, metrics, total: succeeded.length, page: 1, limit: 20 } as T;
  }

  const donationDetailMatch = pathname.match(/^\/api\/v1\/donor\/donations\/(\d+)$/);
  if (donationDetailMatch && method === 'GET') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const donationId = Number(donationDetailMatch[1]);
    const donation = store.donations.find((d) => d.id === donationId);
    if (!donation) throwApi('NOT_FOUND', 'Receipt not found.', 404);
    if (donation.userId !== user.id) {
      throwApi('FORBIDDEN', 'Only the receipt owner may view this receipt.', 403);
    }
    return { donation } as T;
  }

  if (pathname === '/api/v1/donor/donations/checkout' && method === 'POST') {
    const user = requireCurrentUser(store, token);
    if (user.role !== 'donor') {
      throwApi(
        'DONOR_ROLE_REQUIRED',
        'Administrator and scholar accounts cannot donate. Please sign in with a donor account.',
        403,
      );
    }
    const idempotencyKey = String(body.idempotencyKey || '');
    const existing = store.donations.find((d) => (d as Donation & { idempotencyKey?: string }).idempotencyKey === idempotencyKey);
    if (existing) {
      const payload = JSON.stringify({
        donationId: existing.id,
        providerReference: existing.providerReference,
        outcome: 'succeeded',
      });
      return {
        donationId: existing.id,
        status: existing.status,
        providerReference: existing.providerReference,
        webhookPayload: payload,
        webhookSignature: `sbx_sig_${existing.id}`,
        isDuplicate: true,
      } as T;
    }

    const type = body.type === 'donation' ? 'donation' : 'zakat';
    const amountBdt = Math.round(Number(body.amountBdt));
    if (!Number.isFinite(amountBdt) || amountBdt < store.config.minDonationBdt) {
      throwApi('BELOW_MINIMUM', `Minimum contribution amount is BDT ${store.config.minDonationBdt}.`, 400);
    }

    const recipientsMap = new Map(store.recipients.map((r) => [r.id, r]));
    const allocInputs = Array.isArray(body.allocations) ? body.allocations : [];
    const validation = validateAllocations(allocInputs, recipientsMap, type);
    if (!validation.valid) {
      throwApi(
        validation.errorCode || 'INVALID_ALLOCATION',
        validation.errorCode === 'UNAPPROVED_RECIPIENT'
          ? 'Only scholar-approved recipients may receive Zakat.'
          : 'Allocation percentages must total exactly 100%.',
        400,
      );
    }

    const computed = computeAllocationAmounts(amountBdt, allocInputs, recipientsMap, (item, recipient) => {
      if (item.caseId) {
        const pCase = store.cases.find((c) => c.id === item.caseId && c.verificationStatus === 'verified');
        if (!pCase) throwApi('UNVERIFIED_CASE', 'Only hospital-verified cases may be funded.', 400);
        return {
          billOrCampaignRef: `${recipient.name} - ${pCase.billRef} (${pCase.title})`,
          anonymisedPatientId: pCase.anonymisedPatientId,
        };
      }
      if (item.campaignId) {
        const camp = store.campaigns.find((c) => c.id === item.campaignId && c.isActive);
        if (!camp) throwApi('INVALID_CAMPAIGN', 'Selected campaign is not active.', 400);
        return {
          billOrCampaignRef: `${camp.title} (Campaign)`,
          anonymisedPatientId: null,
        };
      }
      return {
        billOrCampaignRef: `${recipient.name} - ${recipient.category}`,
        anonymisedPatientId: null,
      };
    });

    for (const row of computed) {
      if (row.caseId) {
        const pCase = store.cases.find((c) => c.id === row.caseId);
        if (pCase) {
          const remaining = Math.max(0, pCase.amountNeededBdt - pCase.raisedBdt);
          if (row.amountBdt > remaining) {
            throwApi(
              'EXCEEDS_CASE_NEED',
              `Amount BDT ${row.amountBdt} exceeds the remaining case need of BDT ${remaining}.`,
              400,
            );
          }
        }
      }
    }

    const donationId = nextId();
    const paymentMethod = (body.paymentMethod as PaymentMethod) || 'bkash';
    const prefixMap: Record<PaymentMethod, string> = {
      bkash: 'BK',
      nagad: 'NG',
      card: 'CD',
      bank_transfer: 'BT',
    };
    const providerReference = `${prefixMap[paymentMethod] || 'BK'}-SBX-${donationId}-${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;
    const now = new Date().toISOString();
    const summaryLabel =
      computed.length === 1 ? computed[0].billOrCampaignRef.split(' (')[0] : `${computed.length} recipients`;

    const newDonation: Donation & { idempotencyKey?: string } = {
      id: donationId,
      userId: user.id,
      date: now,
      type,
      amountBdt,
      anonymous: Boolean(body.anonymous),
      recurring: Boolean(body.recurring),
      paymentMethod,
      status: 'pending',
      providerReference,
      isSandbox: true,
      isDemo: false,
      planId: body.planId ? Number(body.planId) : null,
      summaryLabel,
      peopleHelpedEstimate: Math.max(1, Math.round(amountBdt / 2500)),
      idempotencyKey,
      allocations: computed.map((c) => ({
        id: nextId(),
        donationId,
        ...c,
      })),
      receipt: null,
    };

    store.donations.unshift(newDonation);

    if (body.autoPaySchedule) {
      store.autoPayPlans.unshift({
        id: nextId(),
        userId: user.id,
        title: body.autoPaySchedule === 'monthly' ? 'Monthly Giving' : 'Ramadan 2027',
        amountBdt,
        schedule: body.autoPaySchedule as AutoPaySchedule,
        method: paymentMethod,
        nextRunAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        noticeSentAt: null,
        failedAttempts: 0,
        maxRetries: 3,
        status: 'active',
        createdAt: now,
      });
    }

    saveStore(store);
    const webhookPayload = JSON.stringify({ donationId, providerReference, outcome: 'succeeded' });
    return {
      donationId,
      status: 'pending',
      providerReference,
      webhookPayload,
      webhookSignature: `sbx_sig_${donationId}`,
      isDuplicate: false,
    } as T;
  }

  if (pathname === '/api/v1/donor/donations/sandbox-confirm' && method === 'POST') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const donationId = Number(body.donationId);
    const outcome =
      body.outcome === 'succeeded' || body.outcome === 'failed' || body.outcome === 'cancelled'
        ? body.outcome
        : 'failed';
    const donation = store.donations.find((d) => d.id === donationId && d.userId === user.id);
    if (!donation) throwApi('NOT_FOUND', 'Pending donation not found.', 404);

    if (donation.status === 'succeeded') {
      return {
        donationId: donation.id,
        status: 'succeeded',
        receiptRef: donation.receipt?.receiptRef ?? null,
      } as T;
    }

    if (outcome !== 'succeeded') {
      donation.status = outcome;
      saveStore(store);
      return { donationId: donation.id, status: outcome, receiptRef: null } as T;
    }

    donation.status = 'succeeded';
    for (const a of donation.allocations) {
      if (a.caseId) {
        const pCase = store.cases.find((c) => c.id === a.caseId);
        if (pCase) pCase.raisedBdt += a.amountBdt;
      }
      if (a.campaignId) {
        const camp = store.campaigns.find((c) => c.id === a.campaignId);
        if (camp) camp.raisedBdt += a.amountBdt;
      }
    }
    const prefix = donation.type === 'zakat' ? 'ZK' : 'DN';
    const receiptRef = `${prefix}-${10500 + donation.id}`;
    donation.receipt = {
      id: nextId(),
      donationId: donation.id,
      receiptRef,
      issuedAt: new Date().toISOString(),
      verificationToken: `verify-${donation.id}`,
      scholarEligibilityNote:
        donation.type === 'zakat'
          ? 'Scholar-reviewed distribution with payments made directly to verified providers.'
          : null,
    };
    store.auditLogs.unshift({
      id: nextId(),
      action: 'PAYMENT_SUCCEEDED_RECEIPT_ISSUED',
      entity_type: 'donation',
      entity_id: String(donation.id),
      created_at: new Date().toISOString(),
    });
    saveStore(store);
    return { donationId: donation.id, status: 'succeeded', receiptRef } as T;
  }

  // ---- AUTOPAY ----
  if (pathname === '/api/v1/autopay' && method === 'GET') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const plans = store.autoPayPlans
      .filter((p) => p.userId === user.id)
      .map((p) => ({
        ...p,
        noticeRequiredSoon: isAutoPayNoticeRequired(p),
        canCancelBeforeRun: canCancelAutoPayBeforeExecution(p),
      }));
    return { plans } as T;
  }

  const apPatchMatch = pathname.match(/^\/api\/v1\/autopay\/(\d+)$/);
  if (apPatchMatch && method === 'PATCH') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const id = Number(apPatchMatch[1]);
    const plan = store.autoPayPlans.find((p) => p.id === id && p.userId === user.id);
    if (!plan) throwApi('NOT_FOUND', 'Auto-Pay plan not found.', 404);
    if (body.amountBdt !== undefined) plan.amountBdt = Math.max(100, Math.round(Number(body.amountBdt)));
    if (body.method) plan.method = body.method as PaymentMethod;
    if (body.schedule) plan.schedule = body.schedule as AutoPaySchedule;
    if (body.status === 'active' || body.status === 'paused' || body.status === 'cancelled') {
      plan.status = body.status;
    }
    saveStore(store);
    return { plan } as T;
  }

  const apActionMatch = pathname.match(/^\/api\/v1\/autopay\/(\d+)\/(cancel|simulate-notice|simulate-failure)$/);
  if (apActionMatch && method === 'POST') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const id = Number(apActionMatch[1]);
    const action = apActionMatch[2];
    const plan = store.autoPayPlans.find((p) => p.id === id && p.userId === user.id);
    if (!plan) throwApi('NOT_FOUND', 'Auto-Pay plan not found.', 404);

    if (action === 'cancel') {
      if (!canCancelAutoPayBeforeExecution(plan)) {
        throwApi('CANNOT_CANCEL', 'Plan is already cancelled or executed.', 400);
      }
      plan.status = 'cancelled';
      saveStore(store);
      return { plan } as T;
    }
    if (action === 'simulate-notice') {
      const now = new Date().toISOString();
      plan.noticeSentAt = now;
      saveStore(store);
      return {
        plan,
        noticeMessage: `Advance 3-day notice logged at ${now}. You may cancel before execution.`,
      } as T;
    }
    if (plan.failedAttempts >= AUTOPAY_MAX_FAILED_RETRIES) {
      throwApi(
        'MAX_RETRIES_REACHED',
        'Failed Auto-Pay retries cannot exceed three attempts (SRS BR-17).',
        400,
      );
    }
    const next = applyAutoPayFailure(plan);
    plan.failedAttempts = next.failedAttempts;
    plan.status = next.status;
    saveStore(store);
    return { plan } as T;
  }

  // ---- RAMADAN PLANNER ----
  if (pathname === '/api/v1/planner/ramadan' && method === 'GET') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const year = Number(url.searchParams.get('year') || store.config.ramadanYear);
    let plan = store.ramadanPlans.find((p) => p.userId === user.id && p.year === year);
    if (!plan) {
      plan = {
        id: nextId(),
        userId: user.id,
        year,
        targetAmountBdt: 0,
        plannedAmountBdt: 0,
        savedZakatCalculationId: null,
        linkedZakatDueBdt: null,
        status: 'active',
        notes: '',
        updatedAt: new Date().toISOString(),
        reminders: [],
      };
      store.ramadanPlans.push(plan);
      saveStore(store);
    }
    const userDonations = store.donations.filter((d) => d.userId === user.id);
    const savedCalcs = store.calculations.filter((c) => c.userId === user.id).slice(0, 10);
    return {
      plan,
      progress: computeRamadanPlanProgress(plan, userDonations),
      calendar: {
        year: store.config.ramadanYear,
        startDate: store.config.ramadanStartDate,
        endDate: store.config.ramadanEndDate,
        note: 'Ramadan dates depend on local moon sighting and administrator-configured calendar settings.',
      },
      savedCalculations: savedCalcs.map((c) => ({
        id: c.id,
        zakatDue: c.zakatDue,
        netWealth: c.netWealth,
        createdAt: c.createdAt,
      })),
    } as T;
  }

  if (pathname === '/api/v1/planner/ramadan' && method === 'PUT') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const year = Number(body.year || store.config.ramadanYear);
    let plan = store.ramadanPlans.find((p) => p.userId === user.id && p.year === year);
    const savedCalcId = body.savedZakatCalculationId ? Number(body.savedZakatCalculationId) : null;
    const linkedCalc = savedCalcId
      ? store.calculations.find((c) => c.id === savedCalcId && c.userId === user.id)
      : null;

    if (!plan) {
      plan = {
        id: nextId(),
        userId: user.id,
        year,
        targetAmountBdt: Math.max(0, Math.round(Number(body.targetAmountBdt || 0))),
        plannedAmountBdt: Math.max(0, Math.round(Number(body.plannedAmountBdt || 0))),
        savedZakatCalculationId: savedCalcId,
        linkedZakatDueBdt: linkedCalc?.zakatDue ?? null,
        status: 'active',
        notes: String(body.notes || '').slice(0, 500),
        updatedAt: new Date().toISOString(),
        reminders: [],
      };
      store.ramadanPlans.push(plan);
    } else {
      plan.targetAmountBdt = Math.max(0, Math.round(Number(body.targetAmountBdt || 0)));
      plan.plannedAmountBdt = Math.max(0, Math.round(Number(body.plannedAmountBdt || 0)));
      plan.savedZakatCalculationId = savedCalcId;
      plan.linkedZakatDueBdt = linkedCalc?.zakatDue ?? null;
      plan.notes = String(body.notes || '').slice(0, 500);
      plan.updatedAt = new Date().toISOString();
    }
    saveStore(store);
    const userDonations = store.donations.filter((d) => d.userId === user.id);
    return { plan, progress: computeRamadanPlanProgress(plan, userDonations) } as T;
  }

  if (pathname === '/api/v1/planner/ramadan/reminders' && method === 'POST') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    if (!body.consent) {
      throwApi('CONSENT_REQUIRED', 'Explicit opt-in consent is required to schedule reminders.', 400);
    }
    const planId = Number(body.planId);
    const plan = store.ramadanPlans.find((p) => p.id === planId && p.userId === user.id);
    if (!plan) throwApi('NOT_FOUND', 'Ramadan plan not found.', 404);
    const reminder = {
      id: nextId(),
      userId: user.id,
      planId,
      label: String(body.label || 'Ramadan Zakat reminder').trim().slice(0, 140),
      channel: (body.channel === 'sms' || body.channel === 'in_app' ? body.channel : 'email') as 'email' | 'sms' | 'in_app',
      scheduledAt: String(body.scheduledAt || new Date(Date.now() + 7 * 86400000).toISOString()),
      status: 'active' as const,
      consent: true,
      createdAt: new Date().toISOString(),
    };
    plan.reminders.push(reminder);
    saveStore(store);
    return { reminder } as T;
  }

  const reminderMatch = pathname.match(/^\/api\/v1\/planner\/ramadan\/reminders\/(\d+)$/);
  if (reminderMatch) {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'donor');
    const remId = Number(reminderMatch[1]);
    for (const plan of store.ramadanPlans.filter((p) => p.userId === user.id)) {
      const idx = plan.reminders.findIndex((r) => r.id === remId);
      if (idx !== -1) {
        if (method === 'PATCH') {
          const rem = plan.reminders[idx];
          if (body.status === 'active' || body.status === 'paused' || body.status === 'disabled') {
            rem.status = body.status;
          }
          saveStore(store);
          return { reminder: rem } as T;
        }
        if (method === 'DELETE') {
          plan.reminders.splice(idx, 1);
          saveStore(store);
          return { deleted: true } as T;
        }
      }
    }
    throwApi('NOT_FOUND', 'Reminder not found.', 404);
  }

  // ---- AI ASSISTANT ----
  if (pathname === '/api/v1/assistant/knowledge' && method === 'GET') {
    const lang: LanguageCode = url.searchParams.get('language') === 'bn' ? 'bn' : 'en';
    return { items: APPROVED_KB.filter((k) => k.language === lang) } as T;
  }

  const sessionKey = (() => {
    const u = getCurrentUser(store, token);
    return u ? `user:${u.id}` : `guest:${guestSessionId}`;
  })();

  if (pathname === '/api/v1/assistant/conversations/latest' && method === 'GET') {
    const conv = store.aiConversations[sessionKey];
    return conv
      ? ({ conversationId: conv.id, messages: conv.messages } as T)
      : ({ conversationId: null, messages: [] } as T);
  }

  if (pathname === '/api/v1/assistant/conversations/clear' && method === 'POST') {
    delete store.aiConversations[sessionKey];
    saveStore(store);
    return { cleared: true } as T;
  }

  if (pathname === '/api/v1/assistant/ask' && method === 'POST') {
    const question = String(body.question || '').trim();
    const lang: LanguageCode = body.language === 'bn' ? 'bn' : 'en';
    if (question.length < 2) {
      throwApi('EMPTY_QUESTION', 'Please enter a question about Zakat or how to use Smart Zakat.', 400);
    }
    const topic = matchAssistantTopic(question);
    const primary =
      APPROVED_KB.find((k) => k.language === lang && k.topic === topic) ??
      APPROVED_KB.find((k) => k.language === lang)!;

    const calcSum =
      body.calculatorSummary &&
      typeof (body.calculatorSummary as { netWealth?: unknown }).netWealth === 'number'
        ? (body.calculatorSummary as { netWealth: number; zakatDue: number })
        : null;

    const answer =
      lang === 'bn'
        ? `${primary.title}\n${primary.content}${
            calcSum
              ? `\n\nআপনার সাম্প্রতিক ক্যালকুলেটর হিসাব অনুযায়ী নিট সম্পদ BDT ${calcSum.netWealth.toLocaleString('en-IN')} এবং আনুমানিক যাকাত BDT ${calcSum.zakatDue.toLocaleString('en-IN')}।`
              : ''
          }\n\nদ্রষ্টব্য: এটি সাধারণ শিক্ষামূলক তথ্য; ব্যক্তিগত বা জটিল মাসআলার জন্য অনুগ্রহ করে যোগ্য আলেমের পরামর্শ নিন।`
        : `${primary.title}\n${primary.content}${
            calcSum
              ? `\n\nBased on your latest saved calculation, your net wealth is BDT ${calcSum.netWealth.toLocaleString('en-IN')} with an estimated Zakat due of BDT ${calcSum.zakatDue.toLocaleString('en-IN')}.`
              : ''
          }\n\nNote: This is general educational guidance from Smart Zakat's scholar-approved knowledge base. Consult a qualified scholar for personal rulings.`;

    let conv = store.aiConversations[sessionKey];
    if (!conv) {
      conv = { id: nextId(), messages: [] };
      store.aiConversations[sessionKey] = conv;
    }
    const now = new Date().toISOString();
    const userMessage: AIMessage = {
      id: nextId(),
      conversationId: conv.id,
      role: 'user',
      messageText: question.slice(0, 800),
      safetyFlag: null,
      citations: [],
      escalateToScholar: false,
      createdAt: now,
    };
    const assistantMessage: AIMessage = {
      id: nextId(),
      conversationId: conv.id,
      role: 'assistant',
      messageText: answer,
      safetyFlag: 'ok',
      citations: [{ title: primary.title, source: primary.source }],
      escalateToScholar: /\b(fatwa|divorce|inheritance|dispute|personal ruling)\b/i.test(question),
      createdAt: now,
    };
    conv.messages.push(userMessage, assistantMessage);
    saveStore(store);
    return {
      conversationId: conv.id,
      userMessage,
      assistantMessage,
      usedFallback: false,
    } as T;
  }

  // ---- ADMIN ----
  if (pathname === '/api/v1/admin/overview' && method === 'GET') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'admin', 'scholar');
    const pendingCases = store.cases.filter((c) => c.verificationStatus === 'pending_review');
    const succeeded = store.donations.filter((d) => d.status === 'succeeded');
    const dayLabels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
    const dayBuckets = [0, 0, 0, 0, 0, 0, 0];
    for (const r of succeeded.slice(0, 14)) {
      const idx = (new Date(r.date).getUTCDay() + 6) % 7;
      dayBuckets[idx] += r.amountBdt;
    }
    const uniqueDonors = new Set(succeeded.map((d) => d.userId));
    const mappedCampaigns = store.campaigns.map((c) => ({
      id: c.id,
      title: c.title,
      category: c.category,
      goalBdt: c.goalBdt,
      raisedBdt: c.raisedBdt,
      isActive: c.isActive,
      percentFunded: c.goalBdt > 0 ? Math.min(100, Math.round((c.raisedBdt / c.goalBdt) * 100)) : 0,
    }));

    const donorsMap = new Map<
      number,
      {
        id: number;
        name: string;
        email: string;
        phone: string | null;
        donationCount: number;
        zakatBdt: number;
        sadaqahBdt: number;
        totalBdt: number;
        lastDonationAt: string;
      }
    >();
    for (const d of succeeded) {
      const u = store.users.find((x) => x.id === d.userId);
      if (!u) continue;
      const prev = donorsMap.get(u.id) ?? {
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone ?? null,
        donationCount: 0,
        zakatBdt: 0,
        sadaqahBdt: 0,
        totalBdt: 0,
        lastDonationAt: d.date,
      };
      prev.donationCount += 1;
      if (d.type === 'zakat') prev.zakatBdt += d.amountBdt;
      else prev.sadaqahBdt += d.amountBdt;
      prev.totalBdt += d.amountBdt;
      if (d.date > prev.lastDonationAt) prev.lastDonationAt = d.date;
      donorsMap.set(u.id, prev);
    }

    return {
      metrics: {
        pendingVerification: pendingCases.length,
        readyToDisburseBdt: succeeded.reduce((s, d) => s + d.amountBdt, 0),
        activeCampaigns: store.campaigns.filter((c) => c.isActive).length,
        activeDonorsCount: uniqueDonors.size,
      },
      platformSummary: {
        volunteers: {
          total: 2,
          approved: 1,
          pendingVerification: 1,
          openOpportunities: 3,
          pendingApplications: 1,
          pendingHourReviews: 1,
        },
        blood: {
          totalDonors: 4,
          verifiedDonors: 3,
          pendingDonors: 1,
          activeRequests: 1,
          pendingReviewRequests: 0,
          emergencyRequests: 1,
        },
      },
      verificationQueue: pendingCases.map((p) => ({
        id: p.id,
        caseRef: p.caseRef,
        title: p.title,
        submittedBy: p.recipientName,
        receivedLabel: p.submittedDateLabel,
        amountNeededBdt: p.amountNeededBdt,
        anonymisedPatientId: p.anonymisedPatientId,
      })),
      donationActivity: {
        totalBdt: dayBuckets.reduce((s, v) => s + v, 0),
        bars: dayLabels.map((label, i) => ({ label, amountBdt: dayBuckets[i] })),
      },
      campaignWatch: mappedCampaigns.filter((c) => c.isActive).slice(0, 3),
      allCampaigns: mappedCampaigns,
      disbursements: succeeded.map((d) => {
        const u = store.users.find((x) => x.id === d.userId);
        return {
          id: d.id,
          date: d.date,
          type: d.type,
          amountBdt: d.amountBdt,
          paymentMethod: d.paymentMethod,
          summaryLabel: d.summaryLabel,
          donorName: d.anonymous ? 'Anonymous donor' : u?.name || 'Member',
          receiptRef: d.receipt?.receiptRef || `TX-${d.id}`,
        };
      }),
      donorsList: Array.from(donorsMap.values()),
      recentAuditLogs: store.auditLogs.slice(0, 15),
      config: store.config,
    } as T;
  }

  const caseReviewMatch = pathname.match(/^\/api\/v1\/admin\/cases\/(\d+)\/review$/);
  if (caseReviewMatch && method === 'POST') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'admin', 'scholar');
    const id = Number(caseReviewMatch[1]);
    const decision = body.decision === 'approve' ? 'verified' : 'rejected';
    const pCase = store.cases.find((c) => c.id === id);
    if (!pCase) throwApi('NOT_FOUND', 'Patient case not found.', 404);
    pCase.verificationStatus = decision;
    pCase.hospitalVerified = decision === 'verified';
    store.auditLogs.unshift({
      id: nextId(),
      action: decision === 'verified' ? 'CASE_APPROVED' : 'CASE_REJECTED',
      entity_type: 'patient_case',
      entity_id: String(id),
      created_at: new Date().toISOString(),
    });
    saveStore(store);
    return { id, verificationStatus: decision } as T;
  }

  if (pathname === '/api/v1/admin/config' && method === 'PATCH') {
    const user = requireCurrentUser(store, token);
    requireRole(user, 'admin', 'scholar');
    store.config = {
      ...store.config,
      goldPricePerGramBdt: body.goldPricePerGramBdt
        ? Math.max(100, Number(body.goldPricePerGramBdt))
        : store.config.goldPricePerGramBdt,
      silverPricePerGramBdt: body.silverPricePerGramBdt
        ? Math.max(10, Number(body.silverPricePerGramBdt))
        : store.config.silverPricePerGramBdt,
      nisabBasis:
        body.nisabBasis === 'gold' || body.nisabBasis === 'silver'
          ? (body.nisabBasis as NisabBasis)
          : store.config.nisabBasis,
    };
    store.auditLogs.unshift({
      id: nextId(),
      action: 'ZAKAT_CONFIG_UPDATED',
      entity_type: 'system_config',
      entity_id: 'zakat_config',
      created_at: new Date().toISOString(),
    });
    saveStore(store);
    return { config: store.config } as T;
  }

  throwApi('NOT_FOUND', `Endpoint ${pathname} not found.`, 404);
}

export function generateStaticPdfBlob(rawPath: string, token: string | null): Blob {
  const store = loadStore();
  const user = requireCurrentUser(store, token);
  requireRole(user, 'donor');

  const url = new URL(rawPath, 'https://smartzakat.local');
  const receiptMatch = url.pathname.match(/^\/api\/v1\/donor\/donations\/(\d+)\/pdf$/);
  if (receiptMatch) {
    const donationId = Number(receiptMatch[1]);
    const donation = store.donations.find((d) => d.id === donationId);
    if (!donation || donation.status !== 'succeeded' || !donation.receipt) {
      throwApi('NOT_FOUND', 'Verified receipt not found.', 404);
    }
    if (donation.userId !== user.id) {
      throwApi('FORBIDDEN', 'Only the receipt owner may download this PDF.', 403);
    }
    return buildClientReceiptPdfBlob(donation, user.name, { phone: user.phone, email: user.email });
  }

  const stmtMatch = url.pathname.match(/^\/api\/v1\/donor\/statements\/yearly\/(\d+)\/pdf$/);
  if (stmtMatch) {
    const year = Number(stmtMatch[1]) || new Date().getUTCFullYear();
    const userDonations = store.donations.filter((d) => d.userId === user.id);
    const zakatOnly = filterYearlyZakatStatement(userDonations, year);
    return buildClientYearlyStatementPdfBlob(zakatOnly, year, user.name, {
      phone: user.phone,
      email: user.email,
    });
  }

  throwApi('NOT_FOUND', 'PDF resource not found.', 404);
}
