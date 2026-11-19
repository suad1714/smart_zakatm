import { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Download, ExternalLink, FileText, MessageSquare, Pause, Play, RefreshCw } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError, downloadAuthenticatedPdf } from '../services/api';
import {
  AutoPayPlan,
  AutoPaySchedule,
  Donation,
  PaymentMethod,
  SavedZakatCalculation,
} from '../domain/types';
import { DonorDashboardMetrics } from '../domain/transactions';
import { formatBdShortScale, formatBdt, formatDate, formatNumber } from '../i18n/formatters';
import { DonorAccountNotice } from '../components/DonorAccountNotice';
import { DonationImpactChart } from '../components/DonationImpactChart';

interface DashboardPayload {
  metrics: DonorDashboardMetrics;
  recentDonations: Donation[];
  impactDonations?: Donation[];
  autoPay: AutoPayPlan | null;
}

type SidebarTab = 'overview' | 'zakat' | 'donations' | 'autopay' | 'receipts' | 'settings';

const VALID_TABS: SidebarTab[] = ['overview', 'zakat', 'donations', 'autopay', 'receipts', 'settings'];

function getInitialTab(): SidebarTab {
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param && (VALID_TABS as string[]).includes(param)) {
    return param as SidebarTab;
  }
  return 'overview';
}

export function DashboardPage() {
  const { user, authLoaded, language, setLanguage, setUser, t, navigate, setGivingDraft } = useApp();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [calculations, setCalculations] = useState<SavedZakatCalculation[]>([]);
  const [autoPayPlans, setAutoPayPlans] = useState<AutoPayPlan[]>([]);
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
      const [dashRes, calcRes, apRes] = await Promise.all([
        apiRequest<DashboardPayload>('/api/v1/donor/dashboard'),
        apiRequest<{ calculations: SavedZakatCalculation[] }>('/api/v1/donor/calculations').catch(() => ({
          calculations: [],
        })),
        apiRequest<{ plans: AutoPayPlan[] }>('/api/v1/autopay').catch(() => ({
          plans: [],
        })),
      ]);
      setData(dashRes);
      setCalculations(calcRes.calculations ?? []);
      setAutoPayPlans(apRes.plans ?? []);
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

  const sidebarLinks: { id: SidebarTab; label: string; count?: number }[] = [
    { id: 'overview', label: t.dashboard.overview },
    { id: 'zakat', label: t.dashboard.zakat, count: zakatDonations.length || undefined },
    { id: 'donations', label: t.dashboard.donations, count: generalDonations.length || undefined },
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
            {language === 'bn' ? 'অন্যান্য সেবা' : 'Community Services'}
          </p>
          <button
            type="button"
            onClick={() => navigate('/volunteers')}
            className="w-full text-left px-3.5 py-2 rounded-xl text-sm font-medium text-[#4D5D54] hover:bg-[#F7F5F0] transition-colors cursor-pointer"
          >
            {language === 'bn' ? 'স্বেচ্ছাসেবক ড্যাশবোর্ড' : 'Volunteer Hub'}
          </button>
          <button
            type="button"
            onClick={() => navigate('/blood')}
            className="w-full text-left px-3.5 py-2 rounded-xl text-sm font-medium text-[#4D5D54] hover:bg-[#F7F5F0] transition-colors cursor-pointer"
          >
            {language === 'bn' ? 'রক্তদান নেটওয়ার্ক' : 'Blood Donation Network'}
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
            {/* Yearly Zakat Statement Card */}
            <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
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
          </div>
        ) : (
          <>
            {/* 3 KPI Cards */}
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
                <p className="text-xs text-[#5C6B62]">{t.dashboard.totalGivenLabel}</p>
                <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {formatBdt(metrics?.lifetimeGivingBdt ?? 0, language)}
                </p>
                {formatBdShortScale(metrics?.lifetimeGivingBdt ?? 0, language) && (
                  <p className="text-[11px] text-[#5C6B62] mt-0.5 tabular-nums">
                    {formatBdShortScale(metrics?.lifetimeGivingBdt ?? 0, language)}
                  </p>
                )}
              </div>
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                <p className="text-xs text-[#5C6B62]">{t.dashboard.peopleHelpedLabel}</p>
                <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {formatNumber(metrics?.peopleHelped ?? 0, language)}
                </p>
              </div>
            </div>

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

                <div>
                  <p className="text-xs text-[#6B7971] mb-2">{t.dashboard.nextContribution}</p>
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

            {/* Recent Donations */}
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[#1D2B24]">
                  {t.dashboard.recentDonations}
                </h2>
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => selectTab('receipts')}
                    className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                  >
                    {t.dashboard.receipts}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/history')}
                    className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                  >
                    {t.dashboard.viewHistory}
                  </button>
                </div>
              </div>

              {(data?.recentDonations ?? []).length === 0 ? (
                <p className="text-sm text-[#5C6B62] py-4">
                  {language === 'bn' ? 'এখনো কোনো যাচাইকৃত লেনদেন নেই।' : 'No verified transactions recorded yet.'}
                </p>
              ) : (
                <div className="divide-y divide-[#EFECE4]">
                  {(data?.recentDonations ?? []).map((row) => (
                    <div
                      key={row.id}
                      className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                    >
                      <span className="text-xs text-[#5C6B62] w-28 tabular-nums">
                        {formatDate(row.date, language)}
                      </span>
                      <span className="font-semibold text-[#1D2B24] flex-1 min-w-[140px]">
                        {row.summaryLabel}
                      </span>
                      <span className="text-xs font-medium px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241]">
                        {row.type === 'zakat' ? t.common.zakat : t.common.donation}
                      </span>
                      <span className="font-bold text-[#1D2B24] tabular-nums w-28 text-right">
                        {formatBdt(row.amountBdt, language)}
                      </span>
                      <button
                        type="button"
                        onClick={() => navigate(`/receipt/${row.id}`)}
                        className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                      >
                        {t.history.viewProof}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
