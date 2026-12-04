import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Download,
  Droplets,
  ExternalLink,
  FileText,
  HeartHandshake,
  KeyRound,
  LogOut,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError, downloadAuthenticatedPdf } from '../services/api';
import {
  AutoPayPlan,
  AutoPaySchedule,
  Donation,
  PaymentMethod,
  SavedZakatCalculation,
} from '../domain/types';
import {
  VolunteerApplication,
  VolunteerAssignment,
  VolunteerProfile,
} from '../domain/volunteer';
import {
  BloodDonationRecord,
  BloodDonorProfile,
  BloodRequest,
  DonorContactRequest,
} from '../domain/blood';
import { DonorDashboardMetrics } from '../domain/transactions';
import { formatBdShortScale, formatBdt, formatDate, formatNumber } from '../i18n/formatters';
import { DonorAccountNotice } from '../components/DonorAccountNotice';
import { DonationImpactChart } from '../components/DonationImpactChart';
import { ZakatHistoryPdfExportCard } from '../components/ZakatHistoryPdfExportCard';

interface DashboardPayload {
  metrics: DonorDashboardMetrics;
  recentDonations: Donation[];
  impactDonations?: Donation[];
  allDonations?: Donation[];
  totalZakatAllTimeBdt?: number;
  totalSadaqahAllTimeBdt?: number;
  statusCounts?: {
    verified: number;
    pending: number;
    failed: number;
    refunded: number;
  };
  autoPay: AutoPayPlan | null;
}

interface VolunteerDashSummary {
  profile: VolunteerProfile | null;
  stats: {
    totalApplications: number;
    pendingApplications: number;
    upcomingAssignments: number;
    completedActivities: number;
    approvedHours: number;
  };
  applications: VolunteerApplication[];
  assignments: VolunteerAssignment[];
}

interface BloodDashSummary {
  profile: BloodDonorProfile | null;
  stats: {
    totalVerifiedDonations: number;
    pendingRequests: number;
    acceptedRequests: number;
  };
  incomingRequests: DonorContactRequest[];
  donationHistory: BloodDonationRecord[];
}

type SidebarTab =
  | 'overview'
  | 'zakat'
  | 'donations'
  | 'volunteers'
  | 'blood'
  | 'autopay'
  | 'receipts'
  | 'settings';

const VALID_TABS: SidebarTab[] = [
  'overview',
  'zakat',
  'donations',
  'volunteers',
  'blood',
  'autopay',
  'receipts',
  'settings',
];

function getInitialTab(): SidebarTab {
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param && (VALID_TABS as string[]).includes(param)) {
    return param as SidebarTab;
  }
  return 'overview';
}

function formatStatusLabel(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function DashboardPage() {
  const { user, authLoaded, language, setLanguage, setUser, t, navigate, setGivingDraft } = useApp();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [calculations, setCalculations] = useState<SavedZakatCalculation[]>([]);
  const [autoPayPlans, setAutoPayPlans] = useState<AutoPayPlan[]>([]);
  const [volData, setVolData] = useState<VolunteerDashSummary | null>(null);
  const [bloodData, setBloodData] = useState<BloodDashSummary | null>(null);
  const [myBloodRequests, setMyBloodRequests] = useState<BloodRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<SidebarTab>(getInitialTab);

  // Receipts & PDF download state
  const [receiptFilter, setReceiptFilter] = useState<'all' | 'zakat' | 'donation'>('all');
  const [statementYear, setStatementYear] = useState<number>(new Date().getUTCFullYear());
  const [downloadingPdfId, setDownloadingPdfId] = useState<number | 'statement' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Auto-Pay inline management state
  const [editingAutoPay, setEditingAutoPay] = useState(false);
  const [apAmount, setApAmount] = useState('12500');
  const [apMethod, setApMethod] = useState<PaymentMethod>('bkash');
  const [apSchedule, setApSchedule] = useState<AutoPaySchedule>('ramadan_yearly');
  const [apNotice, setApNotice] = useState<string | null>(null);
  const [apError, setApError] = useState<string | null>(null);
  const [apBusy, setApBusy] = useState(false);

  // Settings profile form state
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Account security state (password change & session revocation)
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [securityBusy, setSecurityBusy] = useState(false);
  const [securityMessage, setSecurityMessage] = useState<string | null>(null);
  const [securityError, setSecurityError] = useState<string | null>(null);

  // Overview transaction status filter
  const [overviewTxFilter, setOverviewTxFilter] = useState<'all' | 'succeeded' | 'pending' | 'failed' | 'refunded'>('all');

  useEffect(() => {
    if (user) {
      setProfileName(user.name);
      setProfilePhone(user.phone ?? '');
    }
  }, [user]);

  const selectTab = (tab: SidebarTab) => {
    setActiveTab(tab);
    setActionError(null);
    const nextUrl = tab === 'overview' ? '/dashboard' : `/dashboard?tab=${tab}`;
    if (window.location.pathname + window.location.search !== nextUrl) {
      window.history.replaceState({}, '', nextUrl);
    }
  };

  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    try {
      const [dashRes, calcRes, apRes, volRes, bloodRes, myReqRes] = await Promise.all([
        apiRequest<DashboardPayload>('/api/v1/donor/dashboard'),
        apiRequest<{ calculations: SavedZakatCalculation[] }>('/api/v1/donor/calculations').catch(() => ({
          calculations: [],
        })),
        apiRequest<{ plans: AutoPayPlan[] }>('/api/v1/autopay').catch(() => ({
          plans: [],
        })),
        apiRequest<VolunteerDashSummary>('/api/v1/volunteers/dashboard').catch(() => null),
        apiRequest<BloodDashSummary>('/api/v1/blood/donor/dashboard').catch(() => null),
        apiRequest<{ requests: BloodRequest[] }>('/api/v1/blood/requests/mine').catch(() => ({
          requests: [],
        })),
      ]);
      setData(dashRes);
      setCalculations(calcRes.calculations ?? []);
      setAutoPayPlans(apRes.plans ?? []);
      setVolData(volRes);
      setBloodData(bloodRes);
      setMyBloodRequests(myReqRes.requests ?? []);
      const activePlan = (apRes.plans ?? []).find((p) => p.status !== 'cancelled') ?? apRes.plans?.[0];
      if (activePlan) {
        setApAmount(String(activePlan.amountBdt));
        setApMethod(activePlan.method);
        setApSchedule(activePlan.schedule);
      }
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoaded) return;
    if (!user) {
      navigate('/login?redirect=/dashboard');
      return;
    }
    if (user.role !== 'donor') {
      setLoading(false);
      return;
    }
    loadDashboardData();
  }, [user, authLoaded, navigate, loadDashboardData]);

  const allDonations = useMemo(
    () => data?.impactDonations ?? data?.recentDonations ?? [],
    [data],
  );
  const zakatDonations = useMemo(
    () => allDonations.filter((d) => d.type === 'zakat'),
    [allDonations],
  );
  const generalDonations = useMemo(
    () => allDonations.filter((d) => d.type === 'donation'),
    [allDonations],
  );
  const receiptRows = useMemo(() => {
    const withReceipts = allDonations.filter((d) => d.status === 'succeeded');
    if (receiptFilter === 'zakat') return withReceipts.filter((d) => d.type === 'zakat');
    if (receiptFilter === 'donation') return withReceipts.filter((d) => d.type === 'donation');
    return withReceipts;
  }, [allDonations, receiptFilter]);

  if (!user) return null;
  if (user.role !== 'donor') return <DonorAccountNotice redirectPath="/dashboard" />;

  const pendingBloodIncoming = (bloodData?.incomingRequests ?? []).filter((r) => r.status === 'pending').length;
  const volBadgeCount =
    (volData?.stats.upcomingAssignments ?? 0) + (volData?.stats.pendingApplications ?? 0);

  const sidebarLinks: { id: SidebarTab; label: string; count?: number }[] = [
    { id: 'overview', label: t.dashboard.overview },
    { id: 'zakat', label: t.dashboard.zakat, count: zakatDonations.length || undefined },
    { id: 'donations', label: t.dashboard.donations, count: generalDonations.length || undefined },
    {
      id: 'volunteers',
      label: language === 'bn' ? 'স্বেচ্ছাসেবা' : 'Volunteers',
      count: volBadgeCount || undefined,
    },
    {
      id: 'blood',
      label: language === 'bn' ? 'রক্তদান নেটওয়ার্ক' : 'Blood Network',
      count: pendingBloodIncoming || undefined,
    },
    { id: 'autopay', label: t.dashboard.autoPay },
    { id: 'receipts', label: t.dashboard.receipts, count: allDonations.length || undefined },
    { id: 'settings', label: t.dashboard.settings },
  ];

  const metrics = data?.metrics;
  const zakatDue = metrics?.latestZakatDueBdt ?? 0;
  const zakatPaid = metrics?.zakatThisYearBdt ?? 0;
  const remainingZakat = metrics?.remainingZakatDueBdt ?? Math.max(0, zakatDue - zakatPaid);
  const zakatProgress = zakatDue > 0 ? Math.min(100, Math.round((zakatPaid / zakatDue) * 100)) : 0;
  const activeAutoPayPlan =
    autoPayPlans.find((p) => p.status !== 'cancelled') ?? autoPayPlans[0] ?? data?.autoPay ?? null;
  const currentYear = new Date().getUTCFullYear();
  const totalSadaqahBdt = generalDonations.reduce((sum, d) => sum + d.amountBdt, 0);

  const handlePayRemainingZakat = (overrideAmount?: number) => {
    const amount = Math.max(100, overrideAmount ?? (remainingZakat || zakatDue || 12500));
    setGivingDraft({ type: 'zakat', amountBdt: amount, label: 'Zakat payment' });
    navigate('/pay');
  };

  const handleRetryDonation = (donation: Donation) => {
    setGivingDraft({
      type: donation.type,
      amountBdt: Math.max(100, donation.amountBdt),
      label: donation.summaryLabel || (donation.type === 'zakat' ? 'Zakat payment' : 'General donation'),
    });
    navigate('/pay');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityMessage(null);
    setSecurityError(null);
    if (newPassword.length < 8) {
      setSecurityError(
        language === 'bn'
          ? 'নতুন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।'
          : 'New password must be at least 8 characters long.',
      );
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setSecurityError(
        language === 'bn' ? 'নতুন পাসওয়ার্ড দুটি মেলেনি।' : 'New password confirmation does not match.',
      );
      return;
    }
    setSecurityBusy(true);
    try {
      await apiRequest('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setSecurityMessage(
        language === 'bn'
          ? 'পাসওয়ার্ড সফলভাবে পরিবর্তিত হয়েছে এবং অন্যান্য ডিভাইসের সেশন বন্ধ করা হয়েছে।'
          : 'Password updated successfully. All other signed-in devices were signed out.',
      );
    } catch (err) {
      setSecurityError(err instanceof ApiError ? err.message : 'Unable to update password.');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleRevokeOtherSessions = async () => {
    setSecurityMessage(null);
    setSecurityError(null);
    setSecurityBusy(true);
    try {
      const res = await apiRequest<{ revokedCount: number }>('/api/v1/auth/sessions/revoke-others', {
        method: 'POST',
      });
      setSecurityMessage(
        language === 'bn'
          ? `অন্যান্য ${res.revokedCount}টি সেশন সফলভাবে বন্ধ করা হয়েছে।`
          : `Signed out ${res.revokedCount} other active session(s). Your current session remains active.`,
      );
    } catch (err) {
      setSecurityError(err instanceof ApiError ? err.message : 'Unable to revoke other sessions.');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleDownloadReceiptPdf = async (donation: Donation) => {
    setActionError(null);
    setDownloadingPdfId(donation.id);
    const receiptRef = donation.receipt?.receiptRef ?? `TX-${donation.id}`;
    try {
      await downloadAuthenticatedPdf(
        `/api/v1/donor/donations/${donation.id}/pdf`,
        `Manobshetu-Receipt-${receiptRef}.pdf`,
      );
    } catch {
      setActionError(
        language === 'bn'
          ? 'PDF রসিদ ডাউনলোড করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'
          : 'Unable to download PDF receipt right now. Please try again.',
      );
    } finally {
      setDownloadingPdfId(null);
    }
  };

  const handleDownloadYearlyStatement = async () => {
    setActionError(null);
    setDownloadingPdfId('statement');
    try {
      await downloadAuthenticatedPdf(
        `/api/v1/donor/statements/yearly/${statementYear}/pdf`,
        `Manobshetu-Statement-${statementYear}.pdf`,
      );
    } catch {
      setActionError(
        language === 'bn'
          ? 'বাৎসরিক যাকাত বিবরণী ডাউনলোড করা যায়নি।'
          : 'Unable to download yearly Zakat statement PDF.',
      );
    } finally {
      setDownloadingPdfId(null);
    }
  };

  const handleToggleAutoPayPause = async (plan: AutoPayPlan) => {
    setApError(null);
    setApNotice(null);
    setApBusy(true);
    try {
      const nextStatus = plan.status === 'active' ? 'paused' : 'active';
      await apiRequest(`/api/v1/autopay/${plan.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadDashboardData();
      setApNotice(
        nextStatus === 'paused'
          ? language === 'bn'
            ? 'অটো-পে সাময়িকভাবে বিরতি দেওয়া হয়েছে।'
            : 'Auto-Pay schedule paused.'
          : language === 'bn'
            ? 'অটো-পে পুনরায় চালু হয়েছে।'
            : 'Auto-Pay schedule resumed.',
      );
    } catch (err) {
      setApError(err instanceof ApiError ? err.message : 'Unable to update Auto-Pay status.');
    } finally {
      setApBusy(false);
    }
  };

  const handleSaveAutoPayPlan = async (plan: AutoPayPlan) => {
    setApError(null);
    setApNotice(null);
    const parsedAmount = Number(apAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 100) {
      setApError(
        language === 'bn'
          ? 'ন্যূনতম পরিমাণ BDT ১০০ হতে হবে।'
          : 'Minimum Auto-Pay amount is BDT 100.',
      );
      return;
    }
    setApBusy(true);
    try {
      await apiRequest(`/api/v1/autopay/${plan.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          amountBdt: Math.round(parsedAmount),
          method: apMethod,
          schedule: apSchedule,
        }),
      });
      await loadDashboardData();
      setEditingAutoPay(false);
      setApNotice(
        language === 'bn'
          ? 'অটো-পে পরিকল্পনা হালনাগাদ হয়েছে।'
          : 'Auto-Pay schedule updated.',
      );
    } catch (err) {
      setApError(err instanceof ApiError ? err.message : 'Unable to update Auto-Pay plan.');
    } finally {
      setApBusy(false);
    }
  };

  const handleCancelAutoPayPlan = async (plan: AutoPayPlan) => {
    setApError(null);
    setApNotice(null);
    setApBusy(true);
    try {
      await apiRequest(`/api/v1/autopay/${plan.id}/cancel`, { method: 'POST' });
      await loadDashboardData();
      setEditingAutoPay(false);
      setApNotice(
        language === 'bn'
          ? 'অটো-পে পরিকল্পনা বাতিল করা হয়েছে।'
          : 'Auto-Pay plan cancelled before next scheduled execution.',
      );
    } catch (err) {
      setApError(err instanceof ApiError ? err.message : 'Unable to cancel Auto-Pay plan.');
    } finally {
      setApBusy(false);
    }
  };

  const handleSimulateAutoPayNotice = async (plan: AutoPayPlan) => {
    setApError(null);
    setApBusy(true);
    try {
      const res = await apiRequest<{ noticeMessage: string }>(
        `/api/v1/autopay/${plan.id}/simulate-notice`,
        { method: 'POST' },
      );
      setApNotice(res.noticeMessage);
      await loadDashboardData();
    } catch (err) {
      setApError(err instanceof ApiError ? err.message : 'Unable to send advance notice.');
    } finally {
      setApBusy(false);
    }
  };

  const handleSimulateAutoPayFailure = async (plan: AutoPayPlan) => {
    setApError(null);
    setApBusy(true);
    try {
      await apiRequest(`/api/v1/autopay/${plan.id}/simulate-failure`, { method: 'POST' });
      await loadDashboardData();
    } catch (err) {
      setApError(err instanceof ApiError ? err.message : 'Max retries reached.');
    } finally {
      setApBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMessage(null);
    setProfileError(null);
    if (profileName.trim().length < 2) {
      setProfileError(
        language === 'bn'
          ? 'পূর্ণ নাম কমপক্ষে ২ অক্ষরের হতে হবে।'
          : 'Full name must be at least 2 characters.',
      );
      return;
    }
    setProfileSaving(true);
    try {
      const res = await apiRequest<{ user: NonNullable<typeof user> }>('/api/v1/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name: profileName.trim(),
          phone: profilePhone.trim() || null,
        }),
      });
      setUser(res.user);
      setProfileMessage(
        language === 'bn'
          ? 'আপনার প্রোফাইল তথ্য সংরক্ষিত হয়েছে।'
          : 'Your account profile has been updated.',
      );
    } catch (err) {
      setProfileError(err instanceof ApiError ? err.message : 'Unable to update profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const renderTransactionsTable = (rows: Donation[], emptyLabel: string) => {
    if (rows.length === 0) {
      return (
        <div className="py-8 text-center space-y-3">
          <p className="text-sm text-[#5C6B62]">{emptyLabel}</p>
          <button
            type="button"
            onClick={() => navigate('/calculator')}
            className="inline-flex items-center px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
          >
            {t.landing.ctaCalculate}
          </button>
        </div>
      );
    }

    return (
      <div className="divide-y divide-[#EFECE4]">
        {rows.map((row) => {
          const receiptRef = row.receipt?.receiptRef ?? `TX-${row.id}`;
          const isDownloading = downloadingPdfId === row.id;
          return (
            <div
              key={row.id}
              className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
            >
              <div className="min-w-[110px]">
                <p className="text-xs text-[#5C6B62] tabular-nums">{formatDate(row.date, language)}</p>
                <p className="text-[11px] font-mono text-[#6B7971] mt-0.5">{receiptRef}</p>
              </div>
              <div className="flex-1 min-w-[160px]">
                <p className="font-semibold text-[#1D2B24]">{row.summaryLabel}</p>
                <p className="text-xs text-[#5C6B62] mt-0.5">
                  {row.paymentMethod.replace('_', ' ').toUpperCase()} · {row.allocations.length}{' '}
                  {language === 'bn' ? 'টি বণ্টন' : row.allocations.length === 1 ? 'allocation' : 'allocations'}
                  {row.isSandbox ? ' · Sandbox' : ''}
                </p>
              </div>
              <span className="text-xs font-medium px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241]">
                {row.type === 'zakat' ? t.common.zakat : t.common.donation}
              </span>
              <span className="font-bold text-[#1D2B24] tabular-nums w-32 text-right">
                {formatBdt(row.amountBdt, language)}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => navigate(`/receipt/${row.id}`)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAF8F4] border border-[#DDD8CC] text-xs font-semibold text-[#1D2B24] hover:bg-[#EFECE4] cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  <span>{t.history.viewProof}</span>
                </button>
                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={() => handleDownloadReceiptPdf(row)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EAF0EC] text-xs font-semibold text-[#2F5241] hover:bg-[#DCE5DE] disabled:opacity-60 cursor-pointer"
                >
                  <Download className="w-3 h-3" aria-hidden="true" />
                  <span>{isDownloading ? '...' : 'PDF'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Left Sidebar */}
      <aside className="lg:col-span-3 bg-white border border-[#E6E2D8] rounded-2xl p-3 sm:p-4 space-y-2">
        <p className="hidden lg:block px-3 py-2 text-xs font-semibold uppercase tracking-wider text-[#6B7971]">
          {t.dashboard.sidebarTitle}
        </p>
        <nav
          aria-label="Account sections"
          className="flex lg:flex-col gap-1.5 lg:gap-1 overflow-x-auto pb-1 lg:pb-0"
        >
          {sidebarLinks.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => selectTab(item.id)}
                className={`shrink-0 lg:w-full flex items-center justify-between gap-2 text-left px-3.5 py-2 lg:py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-[#B9CEBE] text-[#1D2B24] font-semibold'
                    : 'text-[#4D5D54] hover:bg-[#F7F5F0]'
                }`}
              >
                <span>{item.label}</span>
                {typeof item.count === 'number' && (
                  <span
                    className={`text-[11px] font-bold tabular-nums px-2 py-0.5 rounded-md ${
                      isActive ? 'bg-white text-[#1D2B24]' : 'bg-[#F3F0E8] text-[#55645C]'
                    }`}
                  >
                    {formatNumber(item.count, language)}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block pt-3 mt-2 border-t border-[#EFECE4] space-y-1">
          <p className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#6B7971]">
            {language === 'bn' ? 'দ্রুত লিংক' : 'Quick Workspaces'}
          </p>
          <button
            type="button"
            onClick={() => navigate('/calculator')}
            className="w-full text-left px-3.5 py-2 rounded-xl text-sm font-medium text-[#4D5D54] hover:bg-[#F7F5F0] transition-colors cursor-pointer"
          >
            {language === 'bn' ? 'যাকাত ক্যালকুলেটর' : 'Zakat Calculator'}
          </button>
          <button
            type="button"
            onClick={() => navigate('/volunteers')}
            className="w-full text-left px-3.5 py-2 rounded-xl text-sm font-medium text-[#4D5D54] hover:bg-[#F7F5F0] transition-colors cursor-pointer"
          >
            {language === 'bn' ? 'স্বেচ্ছাসেবক কার্যক্রম' : 'Volunteer Opportunities'}
          </button>
          <button
            type="button"
            onClick={() => navigate('/blood')}
            className="w-full text-left px-3.5 py-2 rounded-xl text-sm font-medium text-[#4D5D54] hover:bg-[#F7F5F0] transition-colors cursor-pointer"
          >
            {language === 'bn' ? 'রক্তদাতা অনুসন্ধান' : 'Find Blood Donors'}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="lg:col-span-9 space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1D2B24]">
            {t.dashboard.greeting}, {user.name.split(' ')[0]}
          </h1>
          <p className="text-sm text-[#5C6B62] mt-1">{t.dashboard.subtitle}</p>
        </div>

        {actionError && (
          <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
            {actionError}
          </div>
        )}

        {loading ? (
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
            {t.common.loading}
          </div>
        ) : activeTab === 'zakat' ? (
          <div className="space-y-6">
            {/* Zakat Obligation Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                <p className="text-xs text-[#5C6B62]">{t.dashboard.zakatDueLabel}</p>
                <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {formatBdt(zakatDue, language)}
                </p>
                {formatBdShortScale(zakatDue, language) && (
                  <p className="text-[11px] text-[#5C6B62] mt-0.5 tabular-nums">
                    {formatBdShortScale(zakatDue, language)}
                  </p>
                )}
              </div>
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                <p className="text-xs text-[#5C6B62]">{t.dashboard.zakatBannerTitle}</p>
                <p className="text-2xl font-bold text-[#2F5241] mt-1 tabular-nums">
                  {formatBdt(zakatPaid, language)}
                </p>
                {formatBdShortScale(zakatPaid, language) && (
                  <p className="text-[11px] text-[#5C6B62] mt-0.5 tabular-nums">
                    {formatBdShortScale(zakatPaid, language)}
                  </p>
                )}
              </div>
              <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-5 flex flex-col justify-between gap-3">
                <div>
                  <p className="text-xs text-[#43524A]">
                    {language === 'bn' ? 'অবশিষ্ট প্রদেয় যাকাত' : 'Remaining Zakat balance'}
                  </p>
                  <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                    {formatBdt(remainingZakat, language)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handlePayRemainingZakat()}
                    className="px-3.5 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                  >
                    {t.dashboard.payNow}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/calculator')}
                    className="px-3.5 py-2 rounded-xl bg-white border border-[#D8D1C2] text-[#1D2B24] text-xs font-semibold hover:bg-[#FAF8F4] cursor-pointer"
                  >
                    {t.nav.calculate}
                  </button>
                </div>
              </div>
            </div>

            {/* Personal Financial Tracking PDF Export */}
            <ZakatHistoryPdfExportCard
              donations={allDonations}
              latestCalculation={calculations[0] ?? null}
              language={language}
            />

            {/* Verified Zakat Contributions */}
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#1D2B24]">
                    {language === 'bn' ? 'যাচাইকৃত যাকাত লেনদেন' : 'Verified Zakat contributions'}
                  </h2>
                  <p className="text-xs text-[#5C6B62] mt-0.5">
                    {language === 'bn'
                      ? 'সাধারণ দান থেকে আলাদাভাবে সংরক্ষিত শুধুমাত্র যাকাত-ধরনের অনুদান।'
                      : 'Obligatory Zakat gifts routed exclusively to scholar-approved eligible recipients.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadYearlyStatement}
                  disabled={downloadingPdfId === 'statement'}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EAF0EC] text-[#1D2B24] text-xs font-semibold hover:bg-[#DCE5DE] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t.history.downloadStatement}</span>
                </button>
              </div>
              {renderTransactionsTable(
                zakatDonations,
                language === 'bn'
                  ? 'এখনো কোনো যাচাইকৃত যাকাত লেনদেন নেই।'
                  : 'No verified Zakat payments recorded yet.',
              )}
            </div>

            {/* Saved Zakat Calculations */}
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#1D2B24]">
                    {language === 'bn' ? 'সংরক্ষিত যাকাত হিসাবসমূহ' : 'Saved Zakat calculations'}
                  </h2>
                  <p className="text-xs text-[#5C6B62] mt-0.5">
                    {language === 'bn'
                      ? 'আপনার অ্যাকাউন্টে সংরক্ষিত সর্বশেষ সম্পদ ও নিসাব হিসাব।'
                      : 'Historical wealth assessments saved from the Zakat calculator.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/calculator')}
                  className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                >
                  {language === 'bn' ? 'নতুন হিসাব করুন' : 'New calculation'}
                </button>
              </div>

              {calculations.length === 0 ? (
                <p className="text-sm text-[#5C6B62] py-3">
                  {language === 'bn'
                    ? 'এখনো কোনো হিসাব সংরক্ষিত নেই।'
                    : 'No saved calculations yet. Save one from the Zakat calculator.'}
                </p>
              ) : (
                <div className="divide-y divide-[#EFECE4]">
                  {calculations.map((calc) => {
                    const netScale = formatBdShortScale(calc.netWealth, language);
                    return (
                      <div
                        key={calc.id}
                        className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                      >
                        <div>
                          <p className="font-semibold text-[#1D2B24] tabular-nums">
                            {language === 'bn' ? 'নিট সম্পদ:' : 'Net wealth:'}{' '}
                            {formatBdt(calc.netWealth, language)}
                            {netScale ? ` (${netScale})` : ''}
                          </p>
                          <p className="text-xs text-[#5C6B62] mt-0.5 tabular-nums">
                            {formatDate(calc.createdAt, language)} ·{' '}
                            {calc.nisabBasis.toUpperCase()} Nisab ({formatBdt(calc.nisabThresholdBdt, language)})
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="text-right tabular-nums">
                            <p className="text-[11px] text-[#6B7971]">
                              {language === 'bn' ? 'প্রদেয় যাকাত' : 'Zakat due'}
                            </p>
                            <p className="font-bold text-[#2F5241]">
                              {formatBdt(calc.zakatDue, language)}
                            </p>
                          </div>
                          {calc.zakatDue > 0 && (
                            <button
                              type="button"
                              onClick={() => handlePayRemainingZakat(calc.zakatDue)}
                              className="px-3 py-1.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                            >
                              {t.dashboard.payNow}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : activeTab === 'donations' ? (
          <div className="space-y-6">
            <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[#1D2B24]">
                  {language === 'bn' ? 'সাধারণ দান (সদকা)' : 'General donations (Sadaqah)'}
                </h2>
                <p className="text-xs text-[#43524A]">
                  {t.campaigns.disclaimer}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/donate/campaigns')}
                  className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                >
                  {t.chooseGive.card2Btn}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/cases')}
                  className="px-4 py-2 rounded-xl bg-white border border-[#D8D1C2] text-[#1D2B24] text-xs font-semibold hover:bg-[#FAF8F4] cursor-pointer"
                >
                  {t.chooseGive.card3Btn}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                <p className="text-xs text-[#5C6B62]">
                  {language === 'bn' ? 'মোট সাধারণ দান (সদকা)' : 'Total Sadaqah given'}
                </p>
                <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {formatBdt(totalSadaqahBdt, language)}
                </p>
                {formatBdShortScale(totalSadaqahBdt, language) && (
                  <p className="text-[11px] text-[#5C6B62] mt-0.5 tabular-nums">
                    {formatBdShortScale(totalSadaqahBdt, language)}
                  </p>
                )}
              </div>
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                <p className="text-xs text-[#5C6B62]">
                  {language === 'bn' ? 'যাচাইকৃত সদকা লেনদেন' : 'Verified Sadaqah gifts'}
                </p>
                <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {formatNumber(generalDonations.length, language)}
                </p>
              </div>
            </div>

            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
              <h2 className="text-base font-semibold text-[#1D2B24]">
                {language === 'bn' ? 'সাধারণ দানের তালিকা' : 'Your general donation history'}
              </h2>
              {generalDonations.length === 0 ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-sm text-[#5C6B62]">
                    {language === 'bn'
                      ? 'এখনো কোনো সাধারণ দান (সদকা) সম্পন্ন হয়নি।'
                      : 'No general donations (Sadaqah) recorded yet.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('/donate/campaigns')}
                    className="inline-flex items-center px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                  >
                    {t.chooseGive.card2Btn}
                  </button>
                </div>
              ) : (
                renderTransactionsTable(
                  generalDonations,
                  language === 'bn' ? 'কোনো সাধারণ দান পাওয়া যায়নি।' : 'No general donations found.',
                )
              )}
            </div>
          </div>
        ) : activeTab === 'volunteers' ? (
          <div className="space-y-6">
            <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[#2F5241]">
                  <Users className="w-4 h-4" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[#1D2B24]">
                    {language === 'bn' ? 'স্বেচ্ছাসেবক প্রোফাইল ও কার্যক্রম' : 'Volunteer Profile & Missions'}
                  </h2>
                </div>
                <p className="text-xs text-[#43524A]">
                  {volData?.profile
                    ? `${volData.profile.volunteerCode} · ${volData.profile.district} (${formatStatusLabel(volData.profile.status)})`
                    : language === 'bn'
                      ? 'আপনি এখনো স্বেচ্ছাসেবক হিসেবে নিবন্ধন করেননি।'
                      : 'You have not registered a volunteer profile yet.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/volunteers')}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
              >
                <span>
                  {volData?.profile
                    ? language === 'bn'
                      ? 'পূর্ণ স্বেচ্ছাসেবক পোর্টাল খুলুন'
                      : 'Open Full Volunteer Hub'
                    : language === 'bn'
                      ? 'স্বেচ্ছাসেবক হিসেবে নিবন্ধন করুন'
                      : 'Register as Volunteer'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {volData?.profile ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                    <p className="text-xs text-[#5C6B62]">
                      {language === 'bn' ? 'আসন্ন দায়িত্ব' : 'Upcoming assignments'}
                    </p>
                    <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                      {formatNumber(volData.stats.upcomingAssignments, language)}
                    </p>
                  </div>
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                    <p className="text-xs text-[#5C6B62]">
                      {language === 'bn' ? 'অনুমোদিত কর্মঘণ্টা' : 'Approved hours'}
                    </p>
                    <p className="text-2xl font-bold text-[#2F5241] mt-1 tabular-nums">
                      {volData.stats.approvedHours.toFixed(1)}h
                    </p>
                  </div>
                  <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                    <p className="text-xs text-[#5C6B62]">
                      {language === 'bn' ? 'মোট আবেদন' : 'Total applications'}
                    </p>
                    <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                      {formatNumber(volData.stats.totalApplications, language)}
                    </p>
                  </div>
                </div>

                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold text-[#1D2B24]">
                      {language === 'bn' ? 'নির্ধারিত স্বেচ্ছাসেবক দায়িত্ব' : 'Assigned volunteer tasks'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => navigate('/volunteers')}
                      className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                    >
                      {language === 'bn' ? 'চেক-ইন ও উপস্থিতি পরিচালনা' : 'Check-in & attendance'}
                    </button>
                  </div>
                  {volData.assignments.length === 0 ? (
                    <p className="text-sm text-[#5C6B62] py-3">
                      {language === 'bn'
                        ? 'বর্তমানে কোনো নির্ধারিত দায়িত্ব নেই। নতুন কার্যক্রমে আবেদন করুন।'
                        : 'No active task assignments yet. Browse published opportunities to apply.'}
                    </p>
                  ) : (
                    <div className="divide-y divide-[#EFECE4]">
                      {volData.assignments.map((a) => (
                        <div key={a.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                          <div>
                            <p className="font-semibold text-[#1D2B24]">{a.opportunityTitle || `Event #${a.opportunityId}`}</p>
                            <p className="text-xs text-[#5C6B62] mt-0.5">
                              {a.teamName} · {a.eventDate || ''} {a.startTime ? `(${a.startTime}–${a.endTime})` : ''} · {a.location || ''}
                            </p>
                          </div>
                          <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241]">
                            {a.teamName}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-center space-y-3">
                <p className="text-sm text-[#5C6B62]">
                  {language === 'bn'
                    ? 'ত্রাণ বিতরণ, মেডিকেল ক্যাম্প এবং কমিউনিটি সেবায় যুক্ত হতে স্বেচ্ছাসেবক প্রোফাইল তৈরি করুন।'
                    : 'Create your volunteer profile to join food relief, medical camps, and community drives across Bangladesh.'}
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/volunteers')}
                  className="px-5 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                >
                  {language === 'bn' ? 'স্বেচ্ছাসেবক পোর্টালে যান' : 'Go to Volunteer Portal'}
                </button>
              </div>
            )}
          </div>
        ) : activeTab === 'blood' ? (
          <div className="space-y-6">
            <div className="bg-[#FBECEB]/70 border border-[#F2D3D0] rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[#9E2A2B]">
                  <Droplets className="w-4 h-4" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[#1D2B24]">
                    {language === 'bn' ? 'রক্তদাতা প্রোফাইল ও অনুরোধ' : 'Blood Donor Profile & Requests'}
                  </h2>
                </div>
                <p className="text-xs text-[#554140]">
                  {bloodData?.profile
                    ? `${bloodData.profile.bloodGroup} · ${bloodData.profile.donorCode} · ${bloodData.profile.district} (${formatStatusLabel(bloodData.profile.verificationStatus)})`
                    : language === 'bn'
                      ? 'আপনি এখনো রক্তদাতা হিসেবে নিবন্ধন করেননি।'
                      : 'You have not registered as a blood donor yet.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/blood')}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#9E2A2B] text-white text-xs font-semibold hover:bg-[#822021] cursor-pointer"
              >
                <span>
                  {language === 'bn' ? 'রক্তদান নেটওয়ার্ক খুলুন' : 'Open Blood Donation Network'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {bloodData?.profile && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                  <p className="text-xs text-[#5C6B62]">
                    {language === 'bn' ? 'রক্তের গ্রুপ ও যোগ্যতা' : 'Blood group & eligibility'}
                  </p>
                  <p className="text-2xl font-bold text-[#9E2A2B] mt-1">
                    {bloodData.profile.bloodGroup}
                  </p>
                  <p className="text-xs text-[#5C6B62] mt-1">
                    {(bloodData.profile.intervalGuidance?.eligibleByInterval ?? true)
                      ? language === 'bn'
                        ? 'বর্তমানে রক্তদানের উপযুক্ত'
                        : 'Eligible to donate now'
                      : language === 'bn'
                        ? `নিরাপদ বিরতি: ${bloodData.profile.intervalGuidance?.daysRemaining ?? 0} দিন বাকি`
                        : `90-day cooldown (${bloodData.profile.intervalGuidance?.daysRemaining ?? 0}d left)`}
                  </p>
                </div>
                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                  <p className="text-xs text-[#5C6B62]">
                    {language === 'bn' ? 'অপেক্ষমাণ রক্তের অনুরোধ' : 'Pending incoming requests'}
                  </p>
                  <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                    {formatNumber(pendingBloodIncoming, language)}
                  </p>
                </div>
                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                  <p className="text-xs text-[#5C6B62]">
                    {language === 'bn' ? 'যাচাইকৃত মোট রক্তদান' : 'Verified blood donations'}
                  </p>
                  <p className="text-2xl font-bold text-[#2F5241] mt-1 tabular-nums">
                    {formatNumber(bloodData.stats.totalVerifiedDonations, language)}
                  </p>
                </div>
              </div>
            )}

            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#1D2B24]">
                  {language === 'bn' ? 'আগত রক্তদানের অনুরোধ (সম্মতি-সুরক্ষিত)' : 'Incoming donor requests (consent-protected)'}
                </h3>
                <button
                  type="button"
                  onClick={() => navigate('/blood')}
                  className="text-xs font-semibold text-[#9E2A2B] hover:underline cursor-pointer"
                >
                  {language === 'bn' ? 'অনুরোধে সাড়া দিন' : 'Respond in Blood Hub'}
                </button>
              </div>
              {(bloodData?.incomingRequests ?? []).length === 0 ? (
                <p className="text-sm text-[#5C6B62] py-2">
                  {language === 'bn'
                    ? 'বর্তমানে কোনো আগত রক্তদানের অনুরোধ নেই।'
                    : 'No incoming blood contact requests at this time.'}
                </p>
              ) : (
                <div className="divide-y divide-[#EFECE4]">
                  {(bloodData?.incomingRequests ?? []).map((req) => (
                    <div key={req.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div>
                        <p className="font-semibold text-[#1D2B24]">
                          {req.requestCode || `REQ #${req.bloodRequestId}`} · {req.hospitalName || 'Hospital'} ({req.bloodGroup || ''})
                        </p>
                        <p className="text-xs text-[#5C6B62] mt-0.5">
                          {req.requesterNote || 'Urgent blood assistance requested'}
                        </p>
                      </div>
                      <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-[#F4EBDD] text-[#6B4E21]">
                        {formatStatusLabel(req.status)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {myBloodRequests.length > 0 && (
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-3">
                <h3 className="text-base font-semibold text-[#1D2B24]">
                  {language === 'bn' ? 'আমার রক্তের অনুরোধসমূহ' : 'My submitted blood requests'}
                </h3>
                <div className="divide-y divide-[#EFECE4]">
                  {myBloodRequests.map((r) => (
                    <div key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div>
                        <p className="font-semibold text-[#1D2B24]">
                          {r.requestCode} · {r.bloodGroup} ({r.unitsConfirmed}/{r.unitsNeeded} units)
                        </p>
                        <p className="text-xs text-[#5C6B62]">
                          {r.hospitalName}, {r.district}
                        </p>
                      </div>
                      <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241]">
                        {formatStatusLabel(r.status)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : activeTab === 'autopay' ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-[#1D2B24]">{t.dashboard.autoPayTitle}</h2>
                <p className="text-xs text-[#5C6B62] mt-0.5">
                  {language === 'bn'
                    ? 'নির্ধারিত পেমেন্ট পরিচালনা করুন, বিরতি দিন অথবা ৩ দিনের আগাম নোটিশ পরীক্ষা করুন।'
                    : 'Review, pause, edit, or cancel scheduled contributions with 3-day advance notice.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/history')}
                className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
              >
                {t.dashboard.viewHistory}
              </button>
            </div>

            {apError && (
              <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                {apError}
              </div>
            )}
            {apNotice && (
              <div role="status" className="p-3.5 rounded-xl bg-[#EAF0EC] border border-[#C6D8CC] text-xs text-[#1D2B24]">
                {apNotice}
              </div>
            )}

            {activeAutoPayPlan ? (
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h3 className="text-lg font-bold text-[#1D2B24]">{activeAutoPayPlan.title}</h3>
                      <span
                        className={`text-xs font-semibold px-2.5 py-0.5 rounded-md ${
                          activeAutoPayPlan.status === 'active'
                            ? 'bg-[#EAF0EC] text-[#2F5241]'
                            : activeAutoPayPlan.status === 'paused'
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-[#F3F0E8] text-[#55645C]'
                        }`}
                      >
                        {activeAutoPayPlan.status}
                      </span>
                    </div>
                    <p className="text-2xl font-bold text-[#1D2B24] mt-2 tabular-nums">
                      {formatBdt(activeAutoPayPlan.amountBdt, language)}
                    </p>
                    <p className="text-xs text-[#5C6B62] mt-1 tabular-nums">
                      {activeAutoPayPlan.schedule.replace('_', ' ')} ·{' '}
                      {activeAutoPayPlan.method.replace('_', ' ').toUpperCase()} · Next run:{' '}
                      {formatDate(activeAutoPayPlan.nextRunAt, language)} · Retries:{' '}
                      {activeAutoPayPlan.failedAttempts}/{activeAutoPayPlan.maxRetries}
                    </p>
                  </div>

                  {activeAutoPayPlan.status !== 'cancelled' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={apBusy}
                        onClick={() => handleToggleAutoPayPause(activeAutoPayPlan)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#D8D1C2] bg-white text-xs font-semibold text-[#1D2B24] hover:bg-[#FAF8F4] cursor-pointer"
                      >
                        {activeAutoPayPlan.status === 'active' ? (
                          <>
                            <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{language === 'bn' ? 'বিরতি দিন' : 'Pause'}</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{language === 'bn' ? 'চালু করুন' : 'Resume'}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={apBusy}
                        onClick={() => setEditingAutoPay((v) => !v)}
                        className="px-3.5 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                      >
                        {editingAutoPay ? t.common.close : t.dashboard.managePlan}
                      </button>
                    </div>
                  )}
                </div>

                {editingAutoPay && activeAutoPayPlan.status !== 'cancelled' && (
                  <div className="pt-4 border-t border-[#EFECE4] space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="dash-ap-amount" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                          {t.pay.amountLabel}
                        </label>
                        <div className="relative">
                          <input
                            id="dash-ap-amount"
                            type="number"
                            min={100}
                            value={apAmount}
                            onChange={(e) => setApAmount(e.target.value)}
                            className="w-full pl-3.5 pr-14 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm tabular-nums"
                          />
                          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                            BDT
                          </span>
                        </div>
                        {Number(apAmount) >= 100000 && (
                          <p className="mt-1 text-[11px] text-[#5C6B62] tabular-nums">
                            {formatBdt(Number(apAmount), language)} ({formatBdShortScale(Number(apAmount), language)})
                          </p>
                        )}
                      </div>

                      <div>
                        <label htmlFor="dash-ap-method" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                          {language === 'bn' ? 'পেমেন্ট মাধ্যম' : 'Payment method'}
                        </label>
                        <select
                          id="dash-ap-method"
                          value={apMethod}
                          onChange={(e) => setApMethod(e.target.value as PaymentMethod)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                        >
                          <option value="bkash">bKash</option>
                          <option value="nagad">Nagad</option>
                          <option value="card">Card</option>
                          <option value="bank_transfer">Bank transfer</option>
                        </select>
                      </div>

                      <div>
                        <label htmlFor="dash-ap-schedule" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                          {language === 'bn' ? 'সময়সূচি' : 'Schedule'}
                        </label>
                        <select
                          id="dash-ap-schedule"
                          value={apSchedule}
                          onChange={(e) => setApSchedule(e.target.value as AutoPaySchedule)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                        >
                          <option value="ramadan_yearly">Ramadan (yearly)</option>
                          <option value="monthly">Monthly</option>
                          <option value="annual">Annual</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={apBusy}
                          onClick={() => handleSimulateAutoPayNotice(activeAutoPayPlan)}
                          className="text-xs px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-[#FAF8F4] text-[#43524A] cursor-pointer"
                        >
                          Send 3-day advance notice
                        </button>
                        <button
                          type="button"
                          disabled={apBusy}
                          onClick={() => handleSimulateAutoPayFailure(activeAutoPayPlan)}
                          className="text-xs px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-[#FAF8F4] text-[#43524A] cursor-pointer"
                        >
                          Test retry limit ({activeAutoPayPlan.failedAttempts}/{activeAutoPayPlan.maxRetries})
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={apBusy}
                          onClick={() => handleCancelAutoPayPlan(activeAutoPayPlan)}
                          className="px-4 py-2 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-semibold cursor-pointer"
                        >
                          Cancel plan
                        </button>
                        <button
                          type="button"
                          disabled={apBusy}
                          onClick={() => handleSaveAutoPayPlan(activeAutoPayPlan)}
                          className="px-5 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                        >
                          {t.common.save}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-center space-y-3">
                <p className="text-sm text-[#5C6B62]">
                  {language === 'bn'
                    ? 'আপনার এখনো কোনো সক্রিয় অটো-পে পরিকল্পনা নেই।'
                    : 'No Auto-Pay schedule configured yet.'}
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/pay')}
                  className="inline-flex items-center px-4 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                >
                  {language === 'bn' ? 'অটো-পে সেট আপ করুন' : 'Set up Auto-Pay during checkout'}
                </button>
              </div>
            )}
          </div>
        ) : activeTab === 'receipts' ? (
          <div className="space-y-6">
            {/* Comprehensive Zakat Payment History PDF Summary */}
            <ZakatHistoryPdfExportCard
              donations={allDonations}
              latestCalculation={calculations[0] ?? null}
              language={language}
            />

            {/* Yearly Zakat Statement Card */}
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[#2F5241]">
                  <FileText className="w-4 h-4" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[#1D2B24]">
                    {t.history.downloadStatement}
                  </h2>
                </div>
                <p className="text-xs text-[#43524A]">{t.history.statementNote}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <label htmlFor="receipt-statement-year" className="sr-only">
                  Statement year
                </label>
                <select
                  id="receipt-statement-year"
                  value={statementYear}
                  onChange={(e) => setStatementYear(Number(e.target.value))}
                  className="px-3 py-2 rounded-xl border border-[#C6D8CC] bg-white text-xs font-semibold text-[#1D2B24]"
                >
                  <option value={currentYear}>{currentYear}</option>
                  <option value={currentYear - 1}>{currentYear - 1}</option>
                </select>
                <button
                  type="button"
                  disabled={downloadingPdfId === 'statement'}
                  onClick={handleDownloadYearlyStatement}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {downloadingPdfId === 'statement'
                      ? t.common.loading
                      : language === 'bn'
                        ? 'বিবরণী ডাউনলোড'
                        : 'Download statement'}
                  </span>
                </button>
              </div>
            </div>

            {/* Individual Verified Receipts */}
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#1D2B24]">
                    {language === 'bn' ? 'যাচাইকৃত রসিদসমূহ' : 'Verified donation receipts'}
                  </h2>
                  <p className="text-xs text-[#5C6B62] mt-0.5">
                    {language === 'bn'
                      ? 'প্রতিটি সম্পন্ন লেনদেনের অফিশিয়াল PDF রসিদ এবং বণ্টন বিবরণ।'
                      : 'Private owner-only payment proofs and downloadable PDF receipts.'}
                  </p>
                </div>

                <div
                  role="group"
                  aria-label="Filter receipts by gift type"
                  className="inline-flex items-center p-1 rounded-xl bg-[#F3F0E8] border border-[#E6E2D8]"
                >
                  {(
                    [
                      { id: 'all', label: language === 'bn' ? 'সকল' : 'All' },
                      { id: 'zakat', label: t.common.zakat },
                      { id: 'donation', label: t.common.donation },
                    ] as const
                  ).map((filterOption) => (
                    <button
                      key={filterOption.id}
                      type="button"
                      onClick={() => setReceiptFilter(filterOption.id)}
                      aria-pressed={receiptFilter === filterOption.id}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        receiptFilter === filterOption.id
                          ? 'bg-white text-[#1D2B24] shadow-xs'
                          : 'text-[#55645C] hover:text-[#1D2B24]'
                      }`}
                    >
                      {filterOption.label}
                    </button>
                  ))}
                </div>
              </div>

              {renderTransactionsTable(
                receiptRows,
                language === 'bn'
                  ? 'এই ফিল্টারে কোনো যাচাইকৃত রসিদ পাওয়া যায়নি।'
                  : 'No verified receipts found for this filter.',
              )}
            </div>
          </div>
        ) : activeTab === 'settings' ? (
          <div className="space-y-6">
            <form
              onSubmit={handleSaveProfile}
              className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-5"
            >
              <div>
                <h2 className="text-lg font-semibold text-[#1D2B24]">{t.dashboard.settings}</h2>
                <p className="text-xs text-[#5C6B62] mt-0.5">
                  {language === 'bn'
                    ? 'আপনার নাম ও যোগাযোগের তথ্য রসিদ ও বিবরণীতে প্রদর্শিত হয়।'
                    : 'Your name and contact details appear on downloadable PDF receipts and yearly statements.'}
                </p>
              </div>

              {profileMessage && (
                <div role="status" className="flex items-center gap-2 p-3 rounded-xl bg-[#EAF0EC] border border-[#C6D8CC] text-xs font-medium text-[#2F5241]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{profileMessage}</span>
                </div>
              )}
              {profileError && (
                <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                  {profileError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <label htmlFor="settings-name" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                    {t.auth.nameLabel}
                  </label>
                  <input
                    id="settings-name"
                    type="text"
                    required
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                  />
                </div>
                <div>
                  <label htmlFor="settings-phone" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                    {t.auth.phoneLabel}
                  </label>
                  <input
                    id="settings-phone"
                    type="tel"
                    placeholder="+8801..."
                    value={profilePhone}
                    onChange={(e) => setProfilePhone(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                  />
                </div>
                <div>
                  <p className="text-xs text-[#6B7971]">{t.auth.emailLabel}</p>
                  <p className="font-semibold text-[#1D2B24] mt-1">{user.email}</p>
                </div>
                <div>
                  <p className="text-xs text-[#6B7971]">
                    {language === 'bn' ? 'অ্যাকাউন্টের ধরন' : 'Account role'}
                  </p>
                  <p className="font-semibold text-[#2F5241] mt-1 capitalize">{user.role}</p>
                </div>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-4 border-t border-[#EFECE4]">
                <div>
                  <p className="text-xs font-semibold text-[#3C4B42] mb-2">
                    {language === 'bn' ? 'পছন্দের ভাষা' : 'Preferred interface language'}
                  </p>
                  <div className="inline-flex gap-2">
                    <button
                      type="button"
                      onClick={() => setLanguage('en')}
                      className={`px-4 py-2 rounded-xl text-sm font-semibold border cursor-pointer ${
                        language === 'en'
                          ? 'bg-[#2F5241] text-white border-[#2F5241]'
                          : 'bg-white text-[#1D2B24] border-[#DDD8CC]'
                      }`}
                    >
                      English
                    </button>
                    <button
                      type="button"
                      onClick={() => setLanguage('bn')}
                      className={`px-4 py-2 rounded-xl text-sm font-semibold border cursor-pointer ${
                        language === 'bn'
                          ? 'bg-[#2F5241] text-white border-[#2F5241]'
                          : 'bg-white text-[#1D2B24] border-[#DDD8CC]'
                      }`}
                    >
                      বাংলা
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={profileSaving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
                >
                  {profileSaving && <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />}
                  <span>{t.common.save}</span>
                </button>
              </div>
            </form>

            {/* Account Security: Password Change & Session Controls */}
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-[#2F5241]">
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    <h2 className="text-lg font-semibold text-[#1D2B24]">
                      {language === 'bn' ? 'অ্যাকাউন্ট নিরাপত্তা' : 'Account Security'}
                    </h2>
                  </div>
                  <p className="text-xs text-[#5C6B62] mt-0.5">
                    {language === 'bn'
                      ? 'নিয়মিত পাসওয়ার্ড পরিবর্তন করুন এবং অপরিচিত ডিভাইস থেকে লগ আউট করুন।'
                      : 'Update your password or sign out all other active devices.'}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={securityBusy}
                  onClick={handleRevokeOtherSessions}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs font-semibold text-[#1D2B24] hover:bg-[#EFECE4] disabled:opacity-60 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {language === 'bn' ? 'অন্য সব ডিভাইস সাইন আউট' : 'Sign out other devices'}
                  </span>
                </button>
              </div>

              {securityMessage && (
                <div role="status" className="flex items-center gap-2 p-3 rounded-xl bg-[#EAF0EC] border border-[#C6D8CC] text-xs font-medium text-[#2F5241]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{securityMessage}</span>
                </div>
              )}
              {securityError && (
                <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                  {securityError}
                </div>
              )}

              <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                <div>
                  <label htmlFor="sec-current-pw" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                    {language === 'bn' ? 'বর্তমান পাসওয়ার্ড' : 'Current password'}
                  </label>
                  <input
                    id="sec-current-pw"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                  />
                </div>
                <div>
                  <label htmlFor="sec-new-pw" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                    {language === 'bn' ? 'নতুন পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)' : 'New password (min 8 chars)'}
                  </label>
                  <input
                    id="sec-new-pw"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                  />
                </div>
                <div>
                  <label htmlFor="sec-confirm-pw" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                    {language === 'bn' ? 'নতুন পাসওয়ার্ড নিশ্চিত করুন' : 'Confirm new password'}
                  </label>
                  <input
                    id="sec-confirm-pw"
                    type="password"
                    required
                    minLength={8}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    autoComplete="new-password"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                  />
                </div>
                <div className="sm:col-span-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={securityBusy}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{language === 'bn' ? 'পাসওয়ার্ড হালনাগাদ করুন' : 'Update Password'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : (
          <>
            {/* Unified 3-Pillar Member Summary Cards (Zakat, Volunteers, Blood Network) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <button
                type="button"
                onClick={() => selectTab('zakat')}
                className="text-left bg-white border border-[#E6E2D8] hover:border-[#2F5241]/50 rounded-2xl p-5 transition-colors cursor-pointer space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#2F5241]">
                    {language === 'bn' ? 'যাকাত ও দান' : 'Zakat & Donations'}
                  </span>
                  <HeartHandshake className="w-4 h-4 text-[#2F5241]" aria-hidden="true" />
                </div>
                <p className="text-2xl font-bold text-[#1D2B24] tabular-nums">
                  {formatBdt(metrics?.lifetimeGivingBdt ?? 0, language)}
                </p>
                <p className="text-xs text-[#5C6B62] tabular-nums">
                  {language === 'bn'
                    ? `প্রদেয় যাকাত: ${formatBdt(zakatDue, language)} · ${formatNumber(metrics?.peopleHelped ?? 0, language)} জন সহায়তাপ্রাপ্ত`
                    : `Zakat due: ${formatBdt(zakatDue, language)} · ${formatNumber(metrics?.peopleHelped ?? 0, language)} helped`}
                </p>
              </button>

              <button
                type="button"
                onClick={() => selectTab('volunteers')}
                className="text-left bg-white border border-[#E6E2D8] hover:border-[#2F5241]/50 rounded-2xl p-5 transition-colors cursor-pointer space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#2F5241]">
                    {language === 'bn' ? 'স্বেচ্ছাসেবক কার্যক্রম' : 'Volunteer Status'}
                  </span>
                  <Users className="w-4 h-4 text-[#2F5241]" aria-hidden="true" />
                </div>
                <p className="text-2xl font-bold text-[#1D2B24] tabular-nums">
                  {volData?.profile
                    ? `${volData.stats.approvedHours.toFixed(1)}h`
                    : language === 'bn'
                      ? 'নিবন্ধিত নয়'
                      : 'Not joined'}
                </p>
                <p className="text-xs text-[#5C6B62]">
                  {volData?.profile
                    ? language === 'bn'
                      ? `${volData.profile.volunteerCode} · ${formatNumber(volData.stats.upcomingAssignments, language)}টি আসন্ন দায়িত্ব`
                      : `${volData.profile.volunteerCode} · ${formatNumber(volData.stats.upcomingAssignments, language)} upcoming · ${formatStatusLabel(volData.profile.status)}`
                    : language === 'bn'
                      ? 'ত্রাণ ও সামাজিক কাজে যোগ দিতে নিবন্ধন করুন'
                      : 'Join verified community relief drives'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => selectTab('blood')}
                className="text-left bg-white border border-[#E6E2D8] hover:border-[#9E2A2B]/50 rounded-2xl p-5 transition-colors cursor-pointer space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9E2A2B]">
                    {language === 'bn' ? 'রক্তদান নেটওয়ার্ক' : 'Blood Donor Status'}
                  </span>
                  <Droplets className="w-4 h-4 text-[#9E2A2B]" aria-hidden="true" />
                </div>
                <p className="text-2xl font-bold text-[#1D2B24]">
                  {bloodData?.profile
                    ? bloodData.profile.bloodGroup
                    : language === 'bn'
                      ? 'নিবন্ধিত নয়'
                      : 'Not joined'}
                </p>
                <p className="text-xs text-[#5C6B62]">
                  {bloodData?.profile
                    ? pendingBloodIncoming > 0
                      ? language === 'bn'
                        ? `${formatNumber(pendingBloodIncoming, language)}টি নতুন রক্তের অনুরোধ অপেক্ষমাণ`
                        : `${formatNumber(pendingBloodIncoming, language)} pending request${pendingBloodIncoming === 1 ? '' : 's'} awaiting response`
                      : (bloodData.profile.intervalGuidance?.eligibleByInterval ?? true)
                        ? language === 'bn'
                          ? `${bloodData.profile.donorCode} · রক্তদানের উপযুক্ত`
                          : `${bloodData.profile.donorCode} · Eligible to donate`
                        : language === 'bn'
                          ? `${bloodData.profile.donorCode} · বিরতিতে আছেন`
                          : `${bloodData.profile.donorCode} · Cooldown active`
                    : language === 'bn'
                      ? 'নিরাপদ রক্তদাতা হিসেবে নিবন্ধন করুন'
                      : 'Register as a consent-safe blood donor'}
                </p>
              </button>
            </div>

            {/* Actionable Volunteer & Blood Highlights when present */}
            {(pendingBloodIncoming > 0 || (volData?.assignments?.length ?? 0) > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {pendingBloodIncoming > 0 && (
                  <div className="bg-[#FBECEB]/75 border border-[#F0CDCA] rounded-2xl p-5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#9E2A2B]">
                        {language === 'bn' ? 'জরুরি রক্তের অনুরোধ' : 'Action needed · Blood Network'}
                      </p>
                      <p className="text-sm font-semibold text-[#1D2B24] mt-1">
                        {language === 'bn'
                          ? `আপনার কাছে ${formatNumber(pendingBloodIncoming, language)}টি রক্তদানের অনুরোধ এসেছে`
                          : `${formatNumber(pendingBloodIncoming, language)} incoming blood request${pendingBloodIncoming === 1 ? '' : 's'} waiting for your consent`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('/blood')}
                      className="px-3.5 py-2 rounded-xl bg-[#9E2A2B] text-white text-xs font-semibold hover:bg-[#822021] shrink-0 cursor-pointer"
                    >
                      {language === 'bn' ? 'সাড়া দিন' : 'Respond'}
                    </button>
                  </div>
                )}
                {(volData?.assignments?.length ?? 0) > 0 && (
                  <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#2F5241]">
                        {language === 'bn' ? 'নির্ধারিত স্বেচ্ছাসেবক দায়িত্ব' : 'Active Volunteer Assignment'}
                      </p>
                      <p className="text-sm font-semibold text-[#1D2B24] mt-1">
                        {volData!.assignments[0].opportunityTitle || volData!.assignments[0].teamName}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('/volunteers')}
                      className="px-3.5 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] shrink-0 cursor-pointer"
                    >
                      {language === 'bn' ? 'বিস্তারিত' : 'Open'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Zakat Progress + Auto-Pay Row */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              <div className="lg:col-span-7 bg-[#2F5241] text-white rounded-2xl p-6 flex flex-col justify-between space-y-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-white/80">
                    {t.dashboard.zakatBannerTitle}
                  </p>
                  <p className="text-3xl font-bold mt-2 tabular-nums">
                    {formatBdt(zakatPaid, language)}
                  </p>
                  <p className="text-sm text-white/85 mt-1">{t.dashboard.onTrack}</p>
                </div>

                <div className="flex items-center gap-4">
                  <div className="flex-1 h-2.5 rounded-full bg-white/20 overflow-hidden">
                    <div
                      className="h-full bg-[#B9CEBE] rounded-full transition-all"
                      style={{ width: `${Math.max(12, zakatProgress)}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handlePayRemainingZakat()}
                    className="px-5 py-2.5 rounded-xl bg-white text-[#1D2B24] text-sm font-semibold hover:bg-[#F3EFE6] transition-colors shrink-0 cursor-pointer"
                  >
                    {t.dashboard.payNow}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 bg-white border border-[#E6E2D8] rounded-2xl p-6 flex flex-col justify-between space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#1D2B24]">
                      {t.dashboard.autoPayTitle}
                    </h2>
                    {activeAutoPayPlan ? (
                      <>
                        <p className="text-sm font-bold text-[#1D2B24] mt-2">
                          {activeAutoPayPlan.title}
                        </p>
                        <p className="text-xs text-[#5C6B62] mt-1 tabular-nums">
                          {formatBdt(activeAutoPayPlan.amountBdt, language)} via{' '}
                          {activeAutoPayPlan.method.toUpperCase()}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-[#5C6B62] mt-2">
                        {language === 'bn' ? 'কোনো সক্রিয় অটো-পে নেই' : 'No active Auto-Pay schedule'}
                      </p>
                    )}
                  </div>
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241]">
                    {activeAutoPayPlan ? activeAutoPayPlan.status : 'off'}
                  </span>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#6B7971]">{t.dashboard.nextContribution}</span>
                    <span className="font-semibold text-[#1D2B24] tabular-nums">
                      {activeAutoPayPlan
                        ? activeAutoPayPlan.status === 'paused'
                          ? language === 'bn'
                            ? 'বিরতি (Paused)'
                            : 'Paused'
                          : formatDate(activeAutoPayPlan.nextRunAt, language)
                        : '—'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => selectTab('autopay')}
                    className="w-full py-2.5 rounded-xl border border-[#D8D1C2] bg-white text-sm font-semibold text-[#1D2B24] hover:bg-[#FAF8F4] transition-colors cursor-pointer"
                  >
                    {t.dashboard.managePlan}
                  </button>
                </div>
              </div>
            </div>

            {/* Donation Impact Visualization (Recharts) */}
            <DonationImpactChart
              donations={allDonations}
              language={language}
              t={t}
              onActionNavigate={navigate}
            />

            {/* Ramadan Planner + AI Assistant Shortcuts (SRS 3.1) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-[#2F5241]">
                    <Calendar className="w-4 h-4" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-[#1D2B24]">
                      {t.dashboard.ramadanCardTitle}
                    </h2>
                  </div>
                  <p className="text-xs text-[#5C6B62] leading-relaxed">
                    {t.dashboard.ramadanCardDesc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/planner/ramadan')}
                  className="px-3.5 py-2 rounded-xl bg-[#EAF0EC] text-[#1D2B24] text-xs font-semibold hover:bg-[#DCE5DE] shrink-0 cursor-pointer"
                >
                  {t.dashboard.openPlanner}
                </button>
              </div>

              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-[#2F5241]">
                    <MessageSquare className="w-4 h-4" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-[#1D2B24]">
                      {t.dashboard.assistantCardTitle}
                    </h2>
                  </div>
                  <p className="text-xs text-[#5C6B62] leading-relaxed">
                    {t.dashboard.assistantCardDesc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/assistant')}
                  className="px-3.5 py-2 rounded-xl bg-[#EAF0EC] text-[#1D2B24] text-xs font-semibold hover:bg-[#DCE5DE] shrink-0 cursor-pointer"
                >
                  {t.dashboard.openAssistant}
                </button>
              </div>
            </div>

            {/* Recent & Status-Filterable Transactions */}
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#1D2B24]">
                    {t.dashboard.recentDonations}
                  </h2>
                  <p className="text-xs text-[#5C6B62] mt-0.5 tabular-nums">
                    {language === 'bn'
                      ? `যাকাত: ${formatBdt(data?.totalZakatAllTimeBdt ?? 0, language)} · সদকা: ${formatBdt(data?.totalSadaqahAllTimeBdt ?? totalSadaqahBdt, language)}`
                      : `All-time Zakat: ${formatBdt(data?.totalZakatAllTimeBdt ?? 0, language)} · Sadaqah: ${formatBdt(data?.totalSadaqahAllTimeBdt ?? totalSadaqahBdt, language)}`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div
                    role="group"
                    aria-label="Filter recent transactions by status"
                    className="inline-flex items-center p-1 rounded-xl bg-[#F3F0E8] border border-[#E6E2D8]"
                  >
                    {(
                      [
                        { id: 'all', label: language === 'bn' ? 'সকল' : 'All' },
                        { id: 'succeeded', label: language === 'bn' ? 'যাচাইকৃত' : 'Verified' },
                        { id: 'pending', label: language === 'bn' ? 'অপেক্ষমাণ' : 'Pending' },
                        { id: 'failed', label: language === 'bn' ? 'ব্যর্থ' : 'Failed' },
                        { id: 'refunded', label: language === 'bn' ? 'রিফান্ড' : 'Refunded' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setOverviewTxFilter(opt.id)}
                        aria-pressed={overviewTxFilter === opt.id}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                          overviewTxFilter === opt.id
                            ? 'bg-white text-[#1D2B24] shadow-xs'
                            : 'text-[#55645C] hover:text-[#1D2B24]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/history')}
                    className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                  >
                    {t.dashboard.viewHistory}
                  </button>
                </div>
              </div>

              {(() => {
                const sourceRows = data?.allDonations ?? data?.recentDonations ?? [];
                const filteredRows = sourceRows
                  .filter((row) =>
                    overviewTxFilter === 'all'
                      ? true
                      : overviewTxFilter === 'failed'
                        ? row.status === 'failed' || row.status === 'cancelled'
                        : row.status === overviewTxFilter,
                  )
                  .slice(0, 8);

                if (filteredRows.length === 0) {
                  return (
                    <p className="text-sm text-[#5C6B62] py-4">
                      {language === 'bn'
                        ? 'এই অবস্থায় কোনো লেনদেন পাওয়া যায়নি।'
                        : 'No transactions recorded for this status filter.'}
                    </p>
                  );
                }

                return (
                  <div className="divide-y divide-[#EFECE4]">
                    {filteredRows.map((row) => (
                      <div
                        key={row.id}
                        className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                      >
                        <span className="text-xs text-[#5C6B62] w-28 tabular-nums">
                          {formatDate(row.date, language)}
                        </span>
                        <div className="flex-1 min-w-[140px]">
                          <span className="font-semibold text-[#1D2B24] block">
                            {row.summaryLabel}
                          </span>
                          {row.receipt?.receiptRef && (
                            <span className="text-[11px] font-mono text-[#5C6B62]">
                              {row.receipt.receiptRef}
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-medium px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241]">
                          {row.type === 'zakat' ? t.common.zakat : t.common.donation}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded capitalize ${
                            row.status === 'succeeded'
                              ? 'bg-[#EAF0EC] text-[#2F5241]'
                              : row.status === 'pending'
                                ? 'bg-amber-50 text-amber-800'
                                : row.status === 'refunded'
                                  ? 'bg-[#F3F0E8] text-[#43524A]'
                                  : 'bg-red-50 text-red-800'
                          }`}
                        >
                          {row.status}
                        </span>
                        <span className="font-bold text-[#1D2B24] tabular-nums w-28 text-right">
                          {formatBdt(row.amountBdt, language)}
                        </span>
                        {row.status === 'succeeded' ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/receipt/${row.id}`)}
                            className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                          >
                            {t.history.viewProof}
                          </button>
                        ) : row.status === 'failed' || row.status === 'cancelled' ? (
                          <button
                            type="button"
                            onClick={() => handleRetryDonation(row)}
                            className="text-xs font-semibold text-[#9E2A2B] hover:underline cursor-pointer"
                          >
                            {language === 'bn' ? 'পুনরায় চেষ্টা' : 'Retry Payment'}
                          </button>
                        ) : (
                          <span className="text-xs text-[#6B7971]">—</span>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
