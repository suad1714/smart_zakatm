import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Download,
  Droplets,
  FileCheck2,
  FileText,
  HeartHandshake,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  apiRequest,
  ApiError,
  downloadAuthenticatedCsv,
  downloadAuthenticatedPdf,
} from '../services/api';
import { NisabBasis, ZakatConfig } from '../domain/types';
import {
  formatBdShortScale,
  formatBdt,
  formatCompactBdt,
  formatDate,
  formatNumber,
} from '../i18n/formatters';
import { getGoldNisabThresholdBdt, getSilverNisabThresholdBdt, gramsToVori } from '../domain/zakat';
import { AdminVolunteerPanel } from '../components/AdminVolunteerPanel';
import { AdminBloodPanel } from '../components/AdminBloodPanel';
import { AdminOperationsHub } from '../components/AdminOperationsHub';
import { AdminReconciliationPanel } from '../components/AdminReconciliationPanel';

interface OperationsAnalyticsData {
  summary: {
    totalDisbursedBdt: number;
    zakatBdt: number;
    sadaqahBdt: number;
    receiptCount: number;
    totalVolunteers: number;
    approvedVolunteers: number;
    totalVerifiedHours: number;
    certificatesIssued: number;
    totalBloodDonors: number;
    verifiedBloodDonors: number;
    verifiedBloodUnits: number;
    totalBloodRequests: number;
    fulfilledBloodRequests: number;
    fulfillmentRatePercent: number;
  };
  volunteersByDistrict: { district: string; count: number; approved: number }[];
  donorsByBloodGroup: { bloodGroup: string; total: number; available: number }[];
  opportunitiesByCategory: { category: string; count: number }[];
}

interface AdminOverviewData {
  metrics: {
    pendingVerification: number;
    readyToDisburseBdt: number;
    activeCampaigns: number;
    activeDonorsCount: number;
  };
  platformSummary?: {
    volunteers: {
      total: number;
      approved: number;
      pendingVerification: number;
      openOpportunities: number;
      pendingApplications: number;
      pendingHourReviews: number;
    };
    blood: {
      totalDonors: number;
      verifiedDonors: number;
      pendingDonors: number;
      activeRequests: number;
      pendingReviewRequests: number;
      emergencyRequests: number;
    };
  };
  verificationQueue: {
    id: number;
    caseRef: string;
    title: string;
    submittedBy: string;
    receivedLabel: string;
    amountNeededBdt: number;
    anonymisedPatientId: string;
  }[];
  donationActivity: {
    totalBdt: number;
    bars: { label: string; amountBdt: number }[];
  };
  campaignWatch: {
    id: number;
    title: string;
    category?: string;
    goalBdt: number;
    raisedBdt: number;
    isActive?: boolean;
    percentFunded: number;
  }[];
  allCampaigns?: {
    id: number;
    title: string;
    category: string;
    goalBdt: number;
    raisedBdt: number;
    isActive: boolean;
    percentFunded: number;
  }[];
  disbursements?: {
    id: number;
    date: string;
    type: 'zakat' | 'donation';
    amountBdt: number;
    paymentMethod: string;
    summaryLabel: string;
    donorName: string;
    receiptRef: string;
  }[];
  donorsList?: {
    id: number;
    name: string;
    email: string;
    phone: string | null;
    donationCount: number;
    zakatBdt: number;
    sadaqahBdt: number;
    totalBdt: number;
    lastDonationAt: string;
  }[];
  recentAuditLogs: {
    id: number;
    action: string;
    entity_type: string;
    entity_id: string | null;
    created_at: string;
  }[];
  config: ZakatConfig;
}

type AdminSection =
  | 'overview'
  | 'patient_review'
  | 'campaigns'
  | 'disbursements'
  | 'reconciliation'
  | 'donors'
  | 'reports'
  | 'volunteers'
  | 'blood'
  | 'operations'
  | 'access';

const VALID_SECTIONS: AdminSection[] = [
  'overview',
  'patient_review',
  'campaigns',
  'disbursements',
  'reconciliation',
  'donors',
  'reports',
  'volunteers',
  'blood',
  'operations',
  'access',
];

function getInitialSection(): AdminSection {
  const param = new URLSearchParams(window.location.search).get('section');
  if (param && (VALID_SECTIONS as string[]).includes(param)) {
    return param as AdminSection;
  }
  return 'overview';
}

export function AdminOverviewPage() {
  const { user, authLoaded, language, t, navigate, refreshConfig } = useApp();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [section, setSection] = useState<AdminSection>(getInitialSection);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewingCase, setReviewingCase] = useState<AdminOverviewData['verificationQueue'][0] | null>(
    null,
  );
  const [goldPrice, setGoldPrice] = useState('11200');
  const [silverPrice, setSilverPrice] = useState('145');
  const [nisabBasis, setNisabBasis] = useState<NisabBasis>('silver');
  const [configMsg, setConfigMsg] = useState<string | null>(null);
  const [donorQuery, setDonorQuery] = useState('');
  const [disbursementFilter, setDisbursementFilter] = useState<'all' | 'zakat' | 'donation'>('all');
  const [exportMsg, setExportMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [analytics, setAnalytics] = useState<OperationsAnalyticsData | null>(null);

  const caps = user?.capabilities ?? [];
  const isSuperAdmin = Boolean(user && (user.role === 'admin' || caps.includes('super_admin')));
  const canZakatAdmin = Boolean(
    user &&
      (user.role === 'admin' ||
        user.role === 'scholar' ||
        caps.includes('super_admin')),
  );
  const canVolunteerCoord = Boolean(
    user &&
      (canZakatAdmin ||
        user.role === 'volunteer_coordinator' ||
        caps.includes('volunteer_coordinator')),
  );
  const canBloodCoord = Boolean(
    user &&
      (canZakatAdmin ||
        user.role === 'blood_coordinator' ||
        caps.includes('blood_coordinator')),
  );
  const hasAnyAdminAccess = canZakatAdmin || canVolunteerCoord || canBloodCoord;

  const selectSection = useCallback((next: AdminSection) => {
    setSection(next);
    setExportMsg(null);
    const nextUrl = next === 'overview' ? '/admin' : `/admin?section=${next}`;
    if (window.location.pathname + window.location.search !== nextUrl) {
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, analyticsRes] = await Promise.all([
        apiRequest<AdminOverviewData>('/api/v1/admin/overview'),
        apiRequest<OperationsAnalyticsData>('/api/v1/admin/analytics').catch(() => null),
      ]);
      setData(res);
      if (analyticsRes) setAnalytics(analyticsRes);
      setGoldPrice(String(res.config.goldPricePerGramBdt));
      setSilverPrice(String(res.config.silverPricePerGramBdt));
      setNisabBasis(res.config.nisabBasis);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Admin access required.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoaded) return;
    if (!user) {
      navigate('/login?redirect=/admin');
      return;
    }
    if (canZakatAdmin) {
      loadOverview();
    } else {
      setLoading(false);
      if (canVolunteerCoord) {
        setSection((prev) => (prev === 'volunteers' || (prev === 'blood' && canBloodCoord) ? prev : 'volunteers'));
      } else if (canBloodCoord) {
        setSection('blood');
      }
    }
  }, [user, authLoaded, navigate, loadOverview, canZakatAdmin, canVolunteerCoord, canBloodCoord]);

  const handleDecision = async (caseId: number, decision: 'approve' | 'reject') => {
    setError(null);
    try {
      await apiRequest(`/api/v1/admin/cases/${caseId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setReviewingCase(null);
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save case review decision.');
      setReviewingCase(null);
    }
  };

  const handleSaveConfig = async () => {
    setConfigMsg(null);
    const parsedGold = Number(goldPrice);
    const parsedSilver = Number(silverPrice);
    if (!Number.isFinite(parsedGold) || parsedGold <= 0 || !Number.isFinite(parsedSilver) || parsedSilver <= 0) {
      setConfigMsg('Please enter valid positive BDT/g prices for gold and silver.');
      return;
    }
    try {
      await apiRequest('/api/v1/admin/config', {
        method: 'PATCH',
        body: JSON.stringify({
          goldPricePerGramBdt: parsedGold,
          silverPricePerGramBdt: parsedSilver,
          nisabBasis,
        }),
      });
      await refreshConfig();
      await loadOverview();
      setConfigMsg('Zakat Nisab configuration updated.');
    } catch (err) {
      setConfigMsg(err instanceof ApiError ? err.message : 'Unable to save Zakat Nisab configuration.');
    }
  };

  const handleExportDisbursementsCsv = async () => {
    setExportMsg(null);
    const dateTag = new Date().toISOString().slice(0, 10);
    try {
      await downloadAuthenticatedCsv(
        '/api/v1/admin/reports/disbursements.csv',
        `Manobshetu-Disbursements-Report-${dateTag}.csv`,
      );
      setExportMsg({
        type: 'ok',
        text:
          language === 'bn'
            ? 'স্ট্যান্ডার্ড এক্সেল CSV বিতরণ রিপোর্ট ডাউনলোড হয়েছে।'
            : 'Structured Zakat & Disbursements Excel CSV report downloaded.',
      });
    } catch (err) {
      setExportMsg({
        type: 'err',
        text:
          err instanceof ApiError
            ? err.message
            : 'Unable to export Zakat & Disbursements CSV right now.',
      });
    }
  };

  const handleExportServerCsv = async (path: string, filename: string, label: string) => {
    setExportMsg(null);
    try {
      await downloadAuthenticatedCsv(path, filename);
      setExportMsg({ type: 'ok', text: `${label} downloaded successfully.` });
    } catch (err) {
      setExportMsg({
        type: 'err',
        text: err instanceof ApiError ? err.message : `Unable to export ${label} right now.`,
      });
    }
  };

  const handleExportServerPdf = async (path: string, filename: string, label: string) => {
    setExportMsg(null);
    try {
      await downloadAuthenticatedPdf(path, filename);
      setExportMsg({ type: 'ok', text: `${label} PDF downloaded successfully.` });
    } catch (err) {
      setExportMsg({
        type: 'err',
        text: err instanceof ApiError ? err.message : `Unable to generate ${label} PDF right now.`,
      });
    }
  };

  const filteredDisbursements = useMemo(() => {
    const rows = data?.disbursements ?? [];
    if (disbursementFilter === 'all') return rows;
    return rows.filter((r) => r.type === disbursementFilter);
  }, [data, disbursementFilter]);

  const filteredDonors = useMemo(() => {
    const rows = data?.donorsList ?? [];
    const q = donorQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.email.toLowerCase().includes(q) ||
        (d.phone ?? '').toLowerCase().includes(q),
    );
  }, [data, donorQuery]);

  if (!user) return null;

  if (!hasAnyAdminAccess) {
    return (
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 space-y-4">
        <h1 className="text-xl font-bold text-[#1D2B24]">{t.admin.title}</h1>
        <p className="text-sm text-red-800">
          Authorised administrator, scholar-board, volunteer coordinator, or blood coordinator role required.
        </p>
        <button
          type="button"
          onClick={() => navigate('/login?redirect=/admin')}
          className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-sm font-semibold cursor-pointer"
        >
          {t.nav.signIn}
        </button>
      </div>
    );
  }

  const volSummary = data?.platformSummary?.volunteers;
  const bloodSummary = data?.platformSummary?.blood;
  const pendingVolCount =
    (volSummary?.pendingVerification ?? 0) +
    (volSummary?.pendingApplications ?? 0) +
    (volSummary?.pendingHourReviews ?? 0);
  const pendingBloodCount =
    (bloodSummary?.pendingDonors ?? 0) + (bloodSummary?.activeRequests ?? 0);

  const sidebarItems: { id: AdminSection; label: string; count?: number; group: 'core' | 'zakat' | 'community' }[] = [
    ...(canZakatAdmin
      ? [
          { id: 'overview' as const, label: t.admin.overview, group: 'core' as const },
          {
            id: 'patient_review' as const,
            label: t.admin.patientReview,
            count: data?.metrics.pendingVerification,
            group: 'zakat' as const,
          },
          { id: 'campaigns' as const, label: t.admin.campaigns, group: 'zakat' as const },
          {
            id: 'disbursements' as const,
            label: t.admin.disbursements,
            count: data?.disbursements?.length,
            group: 'zakat' as const,
          },
          {
            id: 'donors' as const,
            label: t.admin.donors,
            count: data?.donorsList?.length,
            group: 'zakat' as const,
          },
          {
            id: 'reconciliation' as const,
            label: language === 'bn' ? 'রিফান্ড ও সিস্টেম হেলথ' : 'Reconciliation & Health',
            group: 'core' as const,
          },
          { id: 'reports' as const, label: t.admin.reports, group: 'core' as const },
        ]
      : []),
    ...(canVolunteerCoord
      ? [
          {
            id: 'volunteers' as const,
            label: language === 'bn' ? 'স্বেচ্ছাসেবক ব্যবস্থাপনা' : 'Volunteer Management',
            count: pendingVolCount || undefined,
            group: 'community' as const,
          },
        ]
      : []),
    ...(canBloodCoord
      ? [
          {
            id: 'blood' as const,
            label: language === 'bn' ? 'রক্তদান ব্যবস্থাপনা' : 'Blood Donation Network',
            count: pendingBloodCount || undefined,
            group: 'community' as const,
          },
        ]
      : []),
    ...(canVolunteerCoord || canBloodCoord
      ? [
          {
            id: 'operations' as const,
            label: language === 'bn' ? 'অপারেশন হাব (টিম ও ক্যাম্প)' : 'Operations Hub',
            group: 'community' as const,
          },
        ]
      : []),
    ...(isSuperAdmin
      ? [
          {
            id: 'access' as const,
            label: language === 'bn' ? 'অ্যাক্সেস ও রোল (RBAC)' : 'Access & Roles',
            group: 'core' as const,
          },
        ]
      : []),
  ];

  const maxBar = Math.max(1, ...(data?.donationActivity.bars.map((b) => b.amountBdt) ?? [1]));
  const totalZakatDisbursed = (data?.disbursements ?? [])
    .filter((d) => d.type === 'zakat')
    .reduce((sum, d) => sum + d.amountBdt, 0);
  const totalSadaqahDisbursed = (data?.disbursements ?? [])
    .filter((d) => d.type === 'donation')
    .reduce((sum, d) => sum + d.amountBdt, 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <aside className="lg:col-span-3 bg-white border border-[#E6E2D8] rounded-2xl p-3 sm:p-4 space-y-2">
        <p className="hidden lg:block px-3 py-2 text-xs font-semibold uppercase tracking-wider text-[#6B7971]">
          {t.admin.workspace}
        </p>
        <nav
          aria-label="Admin sections"
          className="flex lg:flex-col gap-1.5 lg:gap-1 overflow-x-auto pb-1 lg:pb-0"
        >
          {sidebarItems.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={section === item.id ? 'page' : undefined}
              onClick={() => selectSection(item.id)}
              className={`shrink-0 lg:w-full flex items-center justify-between gap-2 px-3.5 py-2 lg:py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                section === item.id
                  ? 'bg-[#B9CEBE] text-[#1D2B24] font-semibold'
                  : 'text-[#4D5D54] hover:bg-[#F7F5F0]'
              }`}
            >
              <span>{item.label}</span>
              {typeof item.count === 'number' && item.count > 0 && (
                <span className="text-xs font-bold tabular-nums px-2 py-0.5 rounded-md bg-white text-[#1D2B24]">
                  {formatNumber(item.count, language)}
                </span>
              )}
            </button>
          ))}
        </nav>
      </aside>

      <div className="lg:col-span-9 space-y-6">
        {section !== 'volunteers' && section !== 'blood' && (
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#1D2B24]">{t.admin.title}</h1>
            <p className="text-sm text-[#5C6B62] mt-1">{t.admin.subtitle}</p>
          </div>
        )}

        {section === 'volunteers' && canVolunteerCoord ? (
          <AdminVolunteerPanel />
        ) : section === 'blood' && canBloodCoord ? (
          <AdminBloodPanel />
        ) : section === 'operations' && (canVolunteerCoord || canBloodCoord) ? (
          <AdminOperationsHub
            mode="operations"
            canVolunteer={canVolunteerCoord}
            canBlood={canBloodCoord}
            isSuperAdmin={isSuperAdmin}
            language={language}
          />
        ) : section === 'reconciliation' && canZakatAdmin ? (
          <AdminReconciliationPanel language={language} onMutated={loadOverview} />
        ) : section === 'access' && isSuperAdmin ? (
          <AdminOperationsHub
            mode="access"
            canVolunteer={canVolunteerCoord}
            canBlood={canBloodCoord}
            isSuperAdmin={isSuperAdmin}
            language={language}
          />
        ) : loading || !data ? (
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
            {error || t.common.loading}
          </div>
        ) : (
          <>
            {/* OVERVIEW: Unified 3-Pillar Command Center */}
            {section === 'overview' && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Pillar 1: Zakat & Patient Aid */}
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#2F5241]">
                          {language === 'bn' ? '০১ · যাকাত ও রোগী সহায়তা' : '01 · Zakat & Patient Aid'}
                        </span>
                        <HeartHandshake className="w-4 h-4 text-[#2F5241]" aria-hidden="true" />
                      </div>
                      <p className="text-2xl font-bold text-[#1D2B24] tabular-nums">
                        {formatCompactBdt(data.metrics.readyToDisburseBdt, language)}
                      </p>
                      <p className="text-xs text-[#5C6B62] tabular-nums">
                        {data.metrics.pendingVerification} pending cases · {data.metrics.activeCampaigns} campaigns · {data.metrics.activeDonorsCount} donors
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => selectSection('patient_review')}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                    >
                      <span>{language === 'bn' ? 'রোগীর কেস যাচাই করুন' : 'Review patient queue'}</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Pillar 2: Volunteer Management */}
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#2F5241]">
                          {language === 'bn' ? '০২ · স্বেচ্ছাসেবক কার্যক্রম' : '02 · Volunteer Operations'}
                        </span>
                        <Users className="w-4 h-4 text-[#2F5241]" aria-hidden="true" />
                      </div>
                      <p className="text-2xl font-bold text-[#1D2B24] tabular-nums">
                        {formatNumber(volSummary?.approved ?? 0, language)}{' '}
                        <span className="text-sm font-medium text-[#5C6B62]">
                          {language === 'bn' ? 'অনুমোদিত' : 'approved'}
                        </span>
                      </p>
                      <p className="text-xs text-[#5C6B62] tabular-nums">
                        {volSummary?.pendingVerification ?? 0} pending profile · {volSummary?.pendingApplications ?? 0} apps · {volSummary?.pendingHourReviews ?? 0} hour reviews
                      </p>
                    </div>
                    {canVolunteerCoord && (
                      <button
                        type="button"
                        onClick={() => selectSection('volunteers')}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                      >
                        <span>{language === 'bn' ? 'স্বেচ্ছাসেবক ব্যবস্থাপনা খুলুন' : 'Manage Volunteers'}</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {/* Pillar 3: Blood Donation Network */}
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9E2A2B]">
                          {language === 'bn' ? '০৩ · রক্তদান নেটওয়ার্ক' : '03 · Blood Network'}
                        </span>
                        <Droplets className="w-4 h-4 text-[#9E2A2B]" aria-hidden="true" />
                      </div>
                      <p className="text-2xl font-bold text-[#1D2B24] tabular-nums">
                        {formatNumber(bloodSummary?.verifiedDonors ?? 0, language)}{' '}
                        <span className="text-sm font-medium text-[#5C6B62]">
                          {language === 'bn' ? 'যাচাইকৃত দাতা' : 'verified donors'}
                        </span>
                      </p>
                      <p className="text-xs text-[#5C6B62] tabular-nums">
                        {bloodSummary?.activeRequests ?? 0} active requests · {bloodSummary?.emergencyRequests ?? 0} emergency · {bloodSummary?.pendingDonors ?? 0} pending donors
                      </p>
                    </div>
                    {canBloodCoord && (
                      <button
                        type="button"
                        onClick={() => selectSection('blood')}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9E2A2B] hover:underline cursor-pointer"
                      >
                        <span>{language === 'bn' ? 'রক্তদান নেটওয়ার্ক পরিচালনা করুন' : 'Manage Blood Network'}</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Patient Verification Queue + Activity/Campaign Watch */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <div className="lg:col-span-7 bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-semibold text-[#1D2B24]">{t.admin.queueTitle}</h2>
                      <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241] tabular-nums">
                        {data.verificationQueue.length} to review
                      </span>
                    </div>

                    {data.verificationQueue.length === 0 ? (
                      <p className="text-sm text-[#5C6B62] py-4">
                        All submitted patient cases have been reviewed.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-sm">
                          <thead>
                            <tr className="bg-[#EEF2EE] text-[#43524A] text-xs uppercase">
                              <th className="py-2.5 px-3 rounded-l-lg">{t.admin.colCase}</th>
                              <th className="py-2.5 px-3">{t.admin.colSubmittedBy}</th>
                              <th className="py-2.5 px-3">{t.admin.colReceived}</th>
                              <th className="py-2.5 px-3 rounded-r-lg text-right">{t.admin.colAction}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EFECE4]">
                            {data.verificationQueue.map((c) => (
                              <tr key={c.id}>
                                <td className="py-3 px-3 font-semibold text-[#1D2B24]">
                                  {c.title} {c.caseRef}
                                </td>
                                <td className="py-3 px-3 text-xs text-[#5C6B62]">{c.submittedBy}</td>
                                <td className="py-3 px-3 text-xs text-[#5C6B62]">{c.receivedLabel}</td>
                                <td className="py-3 px-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() => setReviewingCase(c)}
                                    className="px-3 py-1.5 rounded-lg bg-[#EAF0EC] text-[#1D2B24] text-xs font-semibold hover:bg-[#DCE5DE] cursor-pointer"
                                  >
                                    {t.admin.review}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <p className="text-xs text-[#6B7971]">{t.admin.identityNotice}</p>
                  </div>

                  <div className="lg:col-span-5 space-y-5">
                    <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 space-y-4">
                      <div>
                        <h2 className="text-base font-semibold text-[#1D2B24]">
                          {t.admin.donationActivity}
                        </h2>
                        <p className="text-xs text-[#5C6B62] mt-0.5">{t.admin.last7Days}</p>
                        <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                          {formatCompactBdt(data.donationActivity.totalBdt, language)}
                        </p>
                      </div>

                      <div className="flex items-end justify-between gap-2 h-28 pt-2">
                        {data.donationActivity.bars.map((b, i) => {
                          const heightPct = Math.max(18, Math.round((b.amountBdt / maxBar) * 100));
                          return (
                            <div key={`${b.label}-${i}`} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                              <div
                                className={`w-full max-w-[20px] rounded-md ${
                                  b.amountBdt > 0 ? 'bg-[#5F7E6D]' : 'bg-[#BDD0C3]'
                                }`}
                                style={{ height: `${heightPct}%` }}
                                title={`${b.label}: ${formatBdt(b.amountBdt, language)}`}
                              />
                              <span className="text-[11px] font-semibold text-[#55645C]">{b.label}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <h2 className="text-base font-semibold text-[#1D2B24]">{t.admin.campaignWatch}</h2>
                        <button
                          type="button"
                          onClick={() => selectSection('campaigns')}
                          className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                        >
                          View all
                        </button>
                      </div>
                      {data.campaignWatch.length === 0 ? (
                        <p className="text-xs text-[#5C6B62] py-2">No active campaigns configured yet.</p>
                      ) : (
                        data.campaignWatch.slice(0, 3).map((c) => (
                          <div key={c.id} className="space-y-1.5">
                            <div className="flex justify-between text-xs font-semibold text-[#1D2B24]">
                              <span>{c.title}</span>
                              <span className="tabular-nums">{c.percentFunded}% funded</span>
                            </div>
                            <div className="h-2 rounded-full bg-[#EFECE4] overflow-hidden">
                              <div
                                className="h-full bg-[#5F7E6D] rounded-full"
                                style={{ width: `${c.percentFunded}%` }}
                              />
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {/* Configurable Nisab & Audit Log */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                    <div>
                      <h2 className="text-base font-semibold text-[#1D2B24]">
                        Configurable Nisab &amp; Metal Prices
                      </h2>
                      <p className="text-xs text-[#5C6B62] mt-0.5">
                        Active gold and silver rates applied across the Zakat calculator.
                      </p>
                    </div>
                    {configMsg && (
                      <p className="text-xs font-medium text-[#2F5241] bg-[#EAF0EC] p-2.5 rounded-lg">
                        {configMsg}
                      </p>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div>
                        <label htmlFor="adm-gold" className="block font-semibold text-[#3C4B42] mb-1">
                          Gold (BDT/g)
                        </label>
                        <input
                          id="adm-gold"
                          type="number"
                          value={goldPrice}
                          onChange={(e) => setGoldPrice(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="adm-silver" className="block font-semibold text-[#3C4B42] mb-1">
                          Silver (BDT/g)
                        </label>
                        <input
                          id="adm-silver"
                          type="number"
                          value={silverPrice}
                          onChange={(e) => setSilverPrice(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="adm-basis" className="block font-semibold text-[#3C4B42] mb-1">
                          Nisab basis (BD)
                        </label>
                        <select
                          id="adm-basis"
                          value={nisabBasis}
                          onChange={(e) => setNisabBasis(e.target.value as NisabBasis)}
                          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                        >
                          <option value="silver">Silver (52.5 Vori / 612.36g)</option>
                          <option value="gold">Gold (7.5 Vori / 87.48g)</option>
                        </select>
                      </div>
                    </div>
                    {(() => {
                      const previewCfg = {
                        ...data.config,
                        goldPricePerGramBdt: Number(goldPrice) || data.config.goldPricePerGramBdt,
                        silverPricePerGramBdt: Number(silverPrice) || data.config.silverPricePerGramBdt,
                        nisabBasis,
                      };
                      const goldTh = getGoldNisabThresholdBdt(previewCfg);
                      const silverTh = getSilverNisabThresholdBdt(previewCfg);
                      const goldScale = formatBdShortScale(goldTh, language);
                      const silverScale = formatBdShortScale(silverTh, language);
                      return (
                        <p className="text-[11px] text-[#5C6B62] tabular-nums">
                          BD Nisab Thresholds — Silver ({gramsToVori(previewCfg.silverNisabGrams)} Vori):{' '}
                          <strong className="text-[#1D2B24]">{formatBdt(silverTh, language)}</strong>
                          {silverScale ? ` (${silverScale})` : ''} · Gold ({gramsToVori(previewCfg.goldNisabGrams)} Vori):{' '}
                          <strong className="text-[#1D2B24]">{formatBdt(goldTh, language)}</strong>
                          {goldScale ? ` (${goldScale})` : ''}
                        </p>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={handleSaveConfig}
                      className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold cursor-pointer"
                    >
                      Save Nisab config
                    </button>
                  </div>

                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-3">
                    <h2 className="text-base font-semibold text-[#1D2B24]">Recent audit log</h2>
                    {data.recentAuditLogs.length === 0 ? (
                      <p className="text-xs text-[#5C6B62] py-3">
                        No administrative actions have been logged yet. Approvals, Nisab updates, and verifications will appear here automatically.
                      </p>
                    ) : (
                      <div className="space-y-2 text-xs max-h-56 overflow-y-auto">
                        {data.recentAuditLogs.map((log) => (
                          <div
                            key={log.id}
                            className="flex items-center justify-between py-1.5 border-b border-[#EFECE4] last:border-b-0"
                          >
                            <span className="font-mono font-semibold text-[#1D2B24]">{log.action}</span>
                            <span className="text-[#5C6B62]">
                              {log.entity_type} #{log.entity_id ?? '—'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* PATIENT REVIEW TAB */}
            {section === 'patient_review' && (
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-semibold text-[#1D2B24]">{t.admin.queueTitle}</h2>
                    <p className="text-xs text-[#5C6B62] mt-0.5">{t.admin.identityNotice}</p>
                  </div>
                  <span className="text-xs font-semibold px-3 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241] tabular-nums">
                    {data.verificationQueue.length} pending
                  </span>
                </div>
                {data.verificationQueue.length === 0 ? (
                  <p className="text-sm text-[#5C6B62] py-6 text-center">
                    All submitted patient cases have been reviewed.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-[#EEF2EE] text-[#43524A] text-xs uppercase">
                          <th className="py-2.5 px-3 rounded-l-lg">{t.admin.colCase}</th>
                          <th className="py-2.5 px-3">{t.admin.colSubmittedBy}</th>
                          <th className="py-2.5 px-3">Patient Ref</th>
                          <th className="py-2.5 px-3 text-right">Amount Needed</th>
                          <th className="py-2.5 px-3 rounded-r-lg text-right">{t.admin.colAction}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFECE4]">
                        {data.verificationQueue.map((c) => (
                          <tr key={c.id}>
                            <td className="py-3 px-3 font-semibold text-[#1D2B24]">
                              {c.title} ({c.caseRef})
                            </td>
                            <td className="py-3 px-3 text-xs text-[#5C6B62]">{c.submittedBy}</td>
                            <td className="py-3 px-3 font-mono text-xs text-[#5C6B62]">
                              {c.anonymisedPatientId}
                            </td>
                            <td className="py-3 px-3 text-right font-semibold tabular-nums">
                              {formatBdt(c.amountNeededBdt, language)}
                            </td>
                            <td className="py-3 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => setReviewingCase(c)}
                                className="px-3.5 py-1.5 rounded-lg bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                              >
                                {t.admin.review}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* CAMPAIGNS & NISAB TAB */}
            {section === 'campaigns' && (
              <div className="space-y-6">
                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold text-[#1D2B24]">
                      {language === 'bn' ? 'সকল যাচাইকৃত ক্যাম্পেইন' : 'All Verified Campaigns'}
                    </h2>
                    <span className="text-xs font-semibold text-[#2F5241] bg-[#EAF0EC] px-2.5 py-1 rounded-md tabular-nums">
                      {(data.allCampaigns ?? data.campaignWatch).length} campaigns
                    </span>
                  </div>
                  {(data.allCampaigns ?? data.campaignWatch).length === 0 ? (
                    <p className="text-sm text-[#5C6B62] py-4">No verified campaigns available yet.</p>
                  ) : (
                    <div className="divide-y divide-[#EFECE4]">
                      {(data.allCampaigns ?? data.campaignWatch).map((c) => (
                        <div key={c.id} className="py-4 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-semibold text-[#1D2B24]">{c.title}</p>
                              <p className="text-xs text-[#5C6B62] capitalize">
                                {c.category || 'medical'} ·{' '}
                                <span className="tabular-nums">
                                  {formatBdt(c.raisedBdt, language)} raised of {formatBdt(c.goalBdt, language)}
                                </span>
                              </p>
                            </div>
                            <span className="text-xs font-bold tabular-nums px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241]">
                              {c.percentFunded}% funded
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-[#EFECE4] overflow-hidden">
                            <div
                              className="h-full bg-[#2F5241] rounded-full"
                              style={{ width: `${c.percentFunded}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#1D2B24]">
                      Configurable Nisab &amp; Metal Prices
                    </h2>
                    <p className="text-xs text-[#5C6B62] mt-0.5">
                      Update gold and silver benchmarks for the Bangladesh Zakat calculator.
                    </p>
                  </div>
                  {configMsg && (
                    <p className="text-xs font-medium text-[#2F5241] bg-[#EAF0EC] p-2.5 rounded-lg">
                      {configMsg}
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <label htmlFor="adm-gold-2" className="block font-semibold text-[#3C4B42] mb-1">
                        Gold (BDT/g)
                      </label>
                      <input
                        id="adm-gold-2"
                        type="number"
                        value={goldPrice}
                        onChange={(e) => setGoldPrice(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-silver-2" className="block font-semibold text-[#3C4B42] mb-1">
                        Silver (BDT/g)
                      </label>
                      <input
                        id="adm-silver-2"
                        type="number"
                        value={silverPrice}
                        onChange={(e) => setSilverPrice(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-basis-2" className="block font-semibold text-[#3C4B42] mb-1">
                        Nisab basis (BD)
                      </label>
                      <select
                        id="adm-basis-2"
                        value={nisabBasis}
                        onChange={(e) => setNisabBasis(e.target.value as NisabBasis)}
                        className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                      >
                        <option value="silver">Silver (52.5 Vori / 612.36g)</option>
                        <option value="gold">Gold (7.5 Vori / 87.48g)</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveConfig}
                    className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold cursor-pointer"
                  >
                    Save Nisab config
                  </button>
                </div>
              </div>
            )}

            {/* DISBURSEMENTS TAB */}
            {section === 'disbursements' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                    <p className="text-xs text-[#5C6B62]">Total verified disbursed</p>
                    <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                      {formatBdt(data.metrics.readyToDisburseBdt, language)}
                    </p>
                  </div>
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                    <p className="text-xs text-[#5C6B62]">Zakat pool</p>
                    <p className="text-2xl font-bold text-[#2F5241] mt-1 tabular-nums">
                      {formatBdt(totalZakatDisbursed, language)}
                    </p>
                  </div>
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                    <p className="text-xs text-[#5C6B62]">General donations (Sadaqah)</p>
                    <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                      {formatBdt(totalSadaqahDisbursed, language)}
                    </p>
                  </div>
                </div>

                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-semibold text-[#1D2B24]">
                      Verified Disbursement Ledger
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex p-1 rounded-xl bg-[#F3F0E8] border border-[#E6E2D8]">
                        {(['all', 'zakat', 'donation'] as const).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setDisbursementFilter(f)}
                            className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                              disbursementFilter === f
                                ? 'bg-white text-[#1D2B24] shadow-xs'
                                : 'text-[#55645C]'
                            }`}
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={handleExportDisbursementsCsv}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Export CSV</span>
                      </button>
                    </div>
                  </div>

                  {filteredDisbursements.length === 0 ? (
                    <p className="text-sm text-[#5C6B62] py-4">No verified disbursements found.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-sm">
                        <thead>
                          <tr className="bg-[#EEF2EE] text-[#43524A] text-xs uppercase">
                            <th className="py-2.5 px-3 rounded-l-lg">Receipt</th>
                            <th className="py-2.5 px-3">Date</th>
                            <th className="py-2.5 px-3">Donor</th>
                            <th className="py-2.5 px-3">Allocation</th>
                            <th className="py-2.5 px-3">Type</th>
                            <th className="py-2.5 px-3 rounded-r-lg text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFECE4]">
                          {filteredDisbursements.map((d) => (
                            <tr key={d.id}>
                              <td className="py-3 px-3 font-mono text-xs text-[#2F5241] font-semibold">
                                {d.receiptRef}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#5C6B62] tabular-nums">
                                {formatDate(d.date, language)}
                              </td>
                              <td className="py-3 px-3 font-medium text-[#1D2B24]">{d.donorName}</td>
                              <td className="py-3 px-3 text-xs text-[#5C6B62]">
                                {d.summaryLabel} · {d.paymentMethod.toUpperCase()}
                              </td>
                              <td className="py-3 px-3">
                                <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-[#EAF0EC] text-[#2F5241] capitalize">
                                  {d.type}
                                </span>
                              </td>
                              <td className="py-3 px-3 text-right font-bold tabular-nums text-[#1D2B24]">
                                {formatBdt(d.amountBdt, language)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* DONORS DIRECTORY TAB */}
            {section === 'donors' && (
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-[#1D2B24]">Verified Donor Directory</h2>
                    <p className="text-xs text-[#5C6B62] mt-0.5">
                      Members with completed Zakat or Sadaqah disbursements.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-[#6B7971] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      type="text"
                      value={donorQuery}
                      onChange={(e) => setDonorQuery(e.target.value)}
                      placeholder="Search donor name or email..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                    />
                  </div>
                </div>

                {filteredDonors.length === 0 ? (
                  <p className="text-sm text-[#5C6B62] py-4">No matching donors found.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-[#EEF2EE] text-[#43524A] text-xs uppercase">
                          <th className="py-2.5 px-3 rounded-l-lg">Donor</th>
                          <th className="py-2.5 px-3">Contact</th>
                          <th className="py-2.5 px-3 text-right">Gifts</th>
                          <th className="py-2.5 px-3 text-right">Zakat</th>
                          <th className="py-2.5 px-3 text-right">Sadaqah</th>
                          <th className="py-2.5 px-3 rounded-r-lg text-right">Lifetime Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFECE4]">
                        {filteredDonors.map((u) => (
                          <tr key={u.id}>
                            <td className="py-3 px-3 font-semibold text-[#1D2B24]">{u.name}</td>
                            <td className="py-3 px-3 text-xs text-[#5C6B62]">
                              <div>{u.email}</div>
                              {u.phone && <div className="tabular-nums">{u.phone}</div>}
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums text-xs text-[#43524A]">
                              {u.donationCount}
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums text-xs text-[#2F5241] font-semibold">
                              {formatBdt(u.zakatBdt, language)}
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums text-xs text-[#43524A]">
                              {formatBdt(u.sadaqahBdt, language)}
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums font-bold text-[#1D2B24]">
                              {formatBdt(u.totalBdt, language)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* REPORTS & ANALYTICS TAB */}
            {section === 'reports' && (
              <div className="space-y-6">
                {exportMsg && (
                  <div
                    role={exportMsg.type === 'err' ? 'alert' : 'status'}
                    className={`p-3.5 rounded-xl border text-xs font-semibold ${
                      exportMsg.type === 'ok'
                        ? 'bg-[#EAF0EC] border-[#C6D8CC] text-[#2F5241]'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {exportMsg.text}
                  </div>
                )}

                {/* Executive Reports Suite (PDF + Structured Excel CSV) */}
                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 sm:p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-[#1D2B24]">
                        Executive Operations Reports (PDF &amp; Structured CSV)
                      </h2>
                      <p className="text-xs text-[#5C6B62] mt-0.5">
                        Every download is generated live from verified database records with organization headers, KPI summaries, grand totals, and privacy-safe redaction.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#EAF0EC] text-[#2F5241] text-[11px] font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      Excel-ready UTF-8 · Privacy-Safe
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Report 1: Zakat & Disbursements */}
                    <div className="border border-[#E6E2D8] bg-[#FAF8F4]/70 rounded-2xl p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[#2F5241]">
                            <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                            <h3 className="text-sm font-bold text-[#1D2B24]">
                              Zakat &amp; Disbursements Report
                            </h3>
                          </div>
                          <span className="text-[11px] font-semibold text-[#2F5241] tabular-nums">
                            {analytics ? `${analytics.summary.receiptCount} receipts` : `${data.disbursements?.length ?? 0} receipts`}
                          </span>
                        </div>
                        <p className="text-xs text-[#5C6B62]">
                          Verified Zakat and Sadaqah ledger with fund segregation, payment methods, receipt codes, and totals summary.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleExportServerPdf(
                              '/api/v1/admin/reports/disbursements.pdf',
                              `Manobshetu-Disbursements-Report-${new Date().toISOString().slice(0, 10)}.pdf`,
                              'Zakat & Disbursements Report',
                            )
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Download PDF Report</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleExportDisbursementsCsv}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#2F5241]/30 bg-white text-[#2F5241] text-xs font-semibold hover:bg-[#EAF0EC] cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Excel CSV</span>
                        </button>
                      </div>
                    </div>

                    {/* Report 2: Volunteer Operations & Service Hours */}
                    <div className="border border-[#E6E2D8] bg-[#FAF8F4]/70 rounded-2xl p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[#2F5241]">
                            <Users className="w-4 h-4" aria-hidden="true" />
                            <h3 className="text-sm font-bold text-[#1D2B24]">
                              Volunteer Operations &amp; Hours Report
                            </h3>
                          </div>
                          <span className="text-[11px] font-semibold text-[#2F5241] tabular-nums">
                            {analytics ? `${analytics.summary.totalVerifiedHours} verified hrs` : 'Coordinator-reviewed'}
                          </span>
                        </div>
                        <p className="text-xs text-[#5C6B62]">
                          Approved volunteer roster, event attendance logs, coordinator-verified service hours, and issued certificates.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleExportServerPdf(
                              '/api/v1/volunteers/admin/export-report.pdf',
                              `Manobshetu-Volunteer-Operations-Report-${new Date().toISOString().slice(0, 10)}.pdf`,
                              'Volunteer Operations Report',
                            )
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Download PDF Report</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleExportServerCsv(
                              '/api/v1/volunteers/admin/export-hours',
                              `Manobshetu-Volunteer-Hours-Report-${new Date().toISOString().slice(0, 10)}.csv`,
                              'Volunteer Hours CSV Report',
                            )
                          }
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#2F5241]/30 bg-white text-[#2F5241] text-xs font-semibold hover:bg-[#EAF0EC] cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Excel CSV</span>
                        </button>
                      </div>
                    </div>

                    {/* Report 3: Blood Network & Donations */}
                    <div className="border border-[#E6E2D8] bg-[#FAF8F4]/70 rounded-2xl p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[#9E2A2B]">
                            <Droplets className="w-4 h-4" aria-hidden="true" />
                            <h3 className="text-sm font-bold text-[#1D2B24]">
                              Blood Network &amp; Donations Report
                            </h3>
                          </div>
                          <span className="text-[11px] font-semibold text-[#9E2A2B] tabular-nums">
                            {analytics ? `${analytics.summary.verifiedBloodUnits} units · ${analytics.summary.fulfillmentRatePercent}% fulfilled` : 'Privacy-protected'}
                          </span>
                        </div>
                        <p className="text-xs text-[#5C6B62]">
                          Verified whole-blood donation records, hospital request tracking, and donor registry totals with phone numbers redacted.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleExportServerPdf(
                              '/api/v1/blood/admin/export-report.pdf',
                              `Manobshetu-Blood-Network-Report-${new Date().toISOString().slice(0, 10)}.pdf`,
                              'Blood Network Report',
                            )
                          }
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#9E2A2B] text-white text-xs font-semibold hover:bg-[#822021] whitespace-nowrap cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Download PDF Report</span>
                        </button>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              handleExportServerCsv(
                                '/api/v1/blood/admin/export-donations',
                                `Manobshetu-Blood-Donations-Report-${new Date().toISOString().slice(0, 10)}.csv`,
                                'Blood Donations CSV Report',
                              )
                            }
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#9E2A2B]/30 bg-white text-[#9E2A2B] text-xs font-semibold hover:bg-red-50 whitespace-nowrap cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Donations CSV</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleExportServerCsv(
                                '/api/v1/blood/admin/export?kind=requests',
                                `Manobshetu-Blood-Requests-Report-${new Date().toISOString().slice(0, 10)}.csv`,
                                'Blood Requests CSV Report',
                              )
                            }
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-[#DDD8CC] bg-white text-[#43524A] text-xs font-semibold hover:bg-[#F4EBDD] whitespace-nowrap cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Requests CSV</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Report 4: Unified Humanitarian Impact Executive Summary */}
                    <div className="border border-[#2F5241]/25 bg-[#EAF0EC]/60 rounded-2xl p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[#2F5241]">
                            <BarChart3 className="w-4 h-4" aria-hidden="true" />
                            <h3 className="text-sm font-bold text-[#1D2B24]">
                              Unified Humanitarian Impact Summary
                            </h3>
                          </div>
                          <span className="text-[11px] font-semibold text-[#2F5241]">All 3 Pillars</span>
                        </div>
                        <p className="text-xs text-[#43524A]">
                          Board-ready combined A4 executive PDF summarizing Zakat &amp; patient relief, volunteer operations, blood donor network, and partner hospitals.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleExportServerPdf(
                            '/api/v1/admin/reports/humanitarian-impact.pdf',
                            `Manobshetu-Humanitarian-Impact-Report-${new Date().toISOString().slice(0, 10)}.pdf`,
                            'Unified Humanitarian Impact Report',
                          )
                        }
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D2B24] text-white text-xs font-semibold hover:bg-[#2F5241] cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Download Executive Impact PDF</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Live Database Analytics & Distributions */}
                {analytics && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-[#1D2B24]">Volunteers by District</h3>
                        <span className="text-xs font-semibold text-[#2F5241] tabular-nums">
                          {analytics.summary.approvedVolunteers}/{analytics.summary.totalVolunteers} approved
                        </span>
                      </div>
                      {analytics.volunteersByDistrict.length === 0 ? (
                        <p className="text-xs text-[#5C6B62]">No volunteer registrations yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {analytics.volunteersByDistrict.map((d) => {
                            const max = Math.max(1, ...analytics.volunteersByDistrict.map((x) => x.count));
                            return (
                              <div key={d.district} className="space-y-1">
                                <div className="flex justify-between text-xs">
                                  <span className="font-medium text-[#1D2B24]">{d.district}</span>
                                  <span className="text-[#5C6B62] tabular-nums">
                                    {d.count} ({d.approved} approved)
                                  </span>
                                </div>
                                <div className="h-2 rounded-full bg-[#EFECE4] overflow-hidden">
                                  <div
                                    className="h-full bg-[#2F5241] rounded-full"
                                    style={{ width: `${Math.round((d.count / max) * 100)}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-[#1D2B24]">Donors by Blood Group</h3>
                        <span className="text-xs font-semibold text-[#9E2A2B] tabular-nums">
                          {analytics.summary.verifiedBloodDonors} verified
                        </span>
                      </div>
                      {analytics.donorsByBloodGroup.length === 0 ? (
                        <p className="text-xs text-[#5C6B62]">No blood donors registered yet.</p>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          {analytics.donorsByBloodGroup.map((g) => (
                            <div
                              key={g.bloodGroup}
                              className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#FAF8F4] border border-[#E6E2D8]"
                            >
                              <span className="text-xs font-bold text-[#9E2A2B]">{g.bloodGroup}</span>
                              <span className="text-xs text-[#43524A] tabular-nums">
                                {g.available}/{g.total} ready
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-[#1D2B24]">Operations KPIs</h3>
                        <span className="text-xs font-semibold text-[#2F5241] tabular-nums">Live DB</span>
                      </div>
                      <dl className="space-y-2.5 text-xs">
                        <div className="flex justify-between py-1 border-b border-[#EFECE4]">
                          <dt className="text-[#5C6B62]">Blood Request Fulfillment</dt>
                          <dd className="font-bold text-[#1D2B24] tabular-nums">
                            {analytics.summary.fulfilledBloodRequests}/{analytics.summary.totalBloodRequests} (
                            {analytics.summary.fulfillmentRatePercent}%)
                          </dd>
                        </div>
                        <div className="flex justify-between py-1 border-b border-[#EFECE4]">
                          <dt className="text-[#5C6B62]">Verified Volunteer Hours</dt>
                          <dd className="font-bold text-[#2F5241] tabular-nums">
                            {analytics.summary.totalVerifiedHours} hrs
                          </dd>
                        </div>
                        <div className="flex justify-between py-1 border-b border-[#EFECE4]">
                          <dt className="text-[#5C6B62]">Verified Certificates Issued</dt>
                          <dd className="font-bold text-[#1D2B24] tabular-nums">
                            {analytics.summary.certificatesIssued}
                          </dd>
                        </div>
                        <div className="flex justify-between py-1">
                          <dt className="text-[#5C6B62]">Verified Zakat / Sadaqah</dt>
                          <dd className="font-bold text-[#1D2B24] tabular-nums">
                            {formatCompactBdt(analytics.summary.totalDisbursedBdt, language)}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                )}

                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-3">
                  <h2 className="text-base font-semibold text-[#1D2B24]">Recent Platform Audit Log</h2>
                  {data.recentAuditLogs.length === 0 ? (
                    <p className="text-xs text-[#5C6B62] py-3">
                      No administrative actions recorded yet. Patient verifications, Nisab updates, volunteer approvals, and blood coordinator reviews will be logged here with timestamps.
                    </p>
                  ) : (
                    <div className="space-y-2 text-xs max-h-72 overflow-y-auto">
                      {data.recentAuditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-[#EFECE4] last:border-b-0"
                        >
                          <span className="font-mono font-semibold text-[#1D2B24]">{log.action}</span>
                          <span className="text-[#5C6B62]">
                            {log.entity_type} #{log.entity_id ?? '—'} · {formatDate(log.created_at, language)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {reviewingCase && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-case-title"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="review-case-title" className="text-lg font-bold text-[#1D2B24]">
                Review {reviewingCase.caseRef}
              </h2>
              <button
                type="button"
                onClick={() => setReviewingCase(null)}
                aria-label="Close review modal"
                className="p-2 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-sm space-y-1.5 text-[#43524A]">
              <p className="font-semibold text-[#1D2B24]">{reviewingCase.title}</p>
              <p>Hospital: {reviewingCase.submittedBy}</p>
              <p>Anonymised Patient Ref: {reviewingCase.anonymisedPatientId}</p>
              <p className="tabular-nums">
                Requested Amount: {formatBdt(reviewingCase.amountNeededBdt, language)}
              </p>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => handleDecision(reviewingCase.id, 'reject')}
                className="flex-1 py-2.5 rounded-xl border border-red-300 bg-red-50 text-red-800 text-xs font-semibold cursor-pointer"
              >
                {t.admin.reject}
              </button>
              <button
                type="button"
                onClick={() => handleDecision(reviewingCase.id, 'approve')}
                className="flex-1 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold cursor-pointer"
              >
                {t.admin.approve}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
