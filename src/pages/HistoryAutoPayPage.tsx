import { useCallback, useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError, downloadAuthenticatedPdf } from '../services/api';
import { AutoPayPlan, AutoPaySchedule, Donation, PaymentMethod, SavedZakatCalculation } from '../domain/types';
import { DonorDashboardMetrics } from '../domain/transactions';
import { formatBdt, formatDate, formatNumber } from '../i18n/formatters';
import { DonorAccountNotice } from '../components/DonorAccountNotice';
import { ZakatHistoryPdfExportCard } from '../components/ZakatHistoryPdfExportCard';

export function HistoryAutoPayPage() {
  const { user, authLoaded, language, t, navigate } = useApp();
  const [donations, setDonations] = useState<Donation[]>([]);
  const [calculations, setCalculations] = useState<SavedZakatCalculation[]>([]);
  const [metrics, setMetrics] = useState<DonorDashboardMetrics | null>(null);
  const [plans, setPlans] = useState<AutoPayPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [manageOpen, setManageOpen] = useState(false);
  const [editAmount, setEditAmount] = useState('12500');
  const [editMethod, setEditMethod] = useState<PaymentMethod>('bkash');
  const [editSchedule, setEditSchedule] = useState<AutoPaySchedule>('ramadan_yearly');
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [histRes, apRes, calcRes] = await Promise.all([
        apiRequest<{ donations: Donation[]; metrics: DonorDashboardMetrics }>('/api/v1/donor/donations'),
        apiRequest<{ plans: AutoPayPlan[] }>('/api/v1/autopay'),
        apiRequest<{ calculations: SavedZakatCalculation[] }>('/api/v1/donor/calculations').catch(() => ({
          calculations: [],
        })),
      ]);
      setDonations(histRes.donations);
      setMetrics(histRes.metrics);
      setPlans(apRes.plans);
      setCalculations(calcRes.calculations ?? []);
      if (apRes.plans[0]) {
        setEditAmount(String(apRes.plans[0].amountBdt));
        setEditMethod(apRes.plans[0].method);
        setEditSchedule(apRes.plans[0].schedule);
      }
    } catch {
      // handled cleanly
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoaded) return;
    if (!user) {
      navigate('/login?redirect=/history');
      return;
    }
    if (user.role !== 'donor') {
      setLoading(false);
      return;
    }
    loadData();
  }, [user, authLoaded, navigate, loadData]);

  const activePlan = plans.find((p) => p.status !== 'cancelled') ?? plans[0] ?? null;

  const handleSavePlan = async () => {
    if (!activePlan) return;
    setError(null);
    try {
      await apiRequest(`/api/v1/autopay/${activePlan.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          amountBdt: Number(editAmount) || activePlan.amountBdt,
          method: editMethod,
          schedule: editSchedule,
        }),
      });
      await loadData();
      setManageOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update plan.');
    }
  };

  const handleTogglePause = async () => {
    if (!activePlan) return;
    const nextStatus = activePlan.status === 'active' ? 'paused' : 'active';
    await apiRequest(`/api/v1/autopay/${activePlan.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadData();
  };

  const handleCancelPlan = async () => {
    if (!activePlan) return;
    await apiRequest(`/api/v1/autopay/${activePlan.id}/cancel`, { method: 'POST' });
    await loadData();
    setManageOpen(false);
  };

  const handleSimulateNotice = async () => {
    if (!activePlan) return;
    const res = await apiRequest<{ noticeMessage: string }>(
      `/api/v1/autopay/${activePlan.id}/simulate-notice`,
      { method: 'POST' },
    );
    setNoticeText(res.noticeMessage);
    await loadData();
  };

  const handleSimulateFailure = async () => {
    if (!activePlan) return;
    setError(null);
    try {
      await apiRequest(`/api/v1/autopay/${activePlan.id}/simulate-failure`, { method: 'POST' });
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Max retries reached.');
    }
  };

  if (!user) return null;
  if (user.role !== 'donor') return <DonorAccountNotice redirectPath="/history" />;

  const currentYear = new Date().getUTCFullYear();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-[#1D2B24]">{t.history.title}</h1>
        <p className="text-sm text-[#5C6B62] mt-1">{t.history.subtitle}</p>
      </div>

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
          <p className="text-xs text-[#5C6B62]">{t.history.lifetimeGiving}</p>
          <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
            {formatBdt(metrics?.lifetimeGivingBdt ?? 0, language)}
          </p>
        </div>
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
          <p className="text-xs text-[#5C6B62]">{t.history.thisYear}</p>
          <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
            {formatBdt(metrics?.thisYearGivingBdt ?? 0, language)}
          </p>
        </div>
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
          <p className="text-xs text-[#5C6B62]">{t.history.peopleHelped}</p>
          <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
            {formatNumber(metrics?.peopleHelped ?? 0, language)}
          </p>
        </div>
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
          <p className="text-xs text-[#5C6B62]">{t.history.autoPay}</p>
          <p className="text-xl font-bold text-[#1D2B24] mt-1">
            {activePlan ? activePlan.title : 'None'}
          </p>
        </div>
      </div>

      {/* Auto-Pay Banner */}
      <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <span className="w-10 h-10 rounded-full bg-white border border-[#D4DFD7] flex items-center justify-center text-sm font-bold text-[#2F5241] shrink-0">
            A
          </span>
          <div>
            <p className="text-sm font-bold text-[#1D2B24]">
              {activePlan ? `${activePlan.title} Auto-Pay (${activePlan.status})` : t.history.autoPayOn}
            </p>
            {activePlan && (
              <p className="text-xs text-[#55645C] mt-0.5 tabular-nums">
                {formatBdt(activePlan.amountBdt, language)} / {activePlan.method.toUpperCase()} / Next run:{' '}
                {formatDate(activePlan.nextRunAt, language)} · Retries: {activePlan.failedAttempts}/{activePlan.maxRetries}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {activePlan && activePlan.status !== 'cancelled' && (
            <button
              type="button"
              onClick={handleTogglePause}
              className="px-3.5 py-2 rounded-xl bg-white border border-[#D8D1C2] text-xs font-semibold text-[#1D2B24] cursor-pointer"
            >
              {activePlan.status === 'active' ? 'Pause' : 'Resume'}
            </button>
          )}
          <button
            type="button"
            disabled={!activePlan}
            onClick={() => setManageOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-white border border-[#D8D1C2] text-xs font-semibold text-[#1D2B24] hover:bg-[#FAF8F4] disabled:opacity-50 cursor-pointer"
          >
            {t.history.managePlan}
          </button>
        </div>
      </div>

      {/* Personal Financial Tracking Zakat History PDF Export */}
      <ZakatHistoryPdfExportCard
        donations={donations}
        latestCalculation={calculations[0] ?? null}
        language={language}
      />

      {/* Past Donations Table */}
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#1D2B24]">{t.history.pastDonations}</h2>
            <p className="text-xs text-[#5C6B62] mt-0.5">{t.history.statementNote}</p>
          </div>
          <button
            type="button"
            onClick={() =>
              downloadAuthenticatedPdf(
                `/api/v1/donor/statements/yearly/${currentYear}/pdf`,
                `SmartZakat-Statement-${currentYear}.pdf`,
              ).catch(() => setError('Unable to download yearly statement PDF.'))
            }
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#EAF0EC] text-[#1D2B24] text-xs font-semibold hover:bg-[#DCE5DE] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t.history.downloadStatement}</span>
          </button>
        </div>

        {loading ? (
          <p className="text-sm text-[#5C6B62] py-4">{t.common.loading}</p>
        ) : donations.length === 0 ? (
          <p className="text-sm text-[#5C6B62] py-4">No completed donations yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-[#EEF2EE] text-[#43524A] text-xs uppercase tracking-wider">
                  <th className="py-3 px-4 rounded-l-lg font-semibold">{t.history.colDate}</th>
                  <th className="py-3 px-4 font-semibold">{t.history.colRecipient}</th>
                  <th className="py-3 px-4 font-semibold">{t.history.colType}</th>
                  <th className="py-3 px-4 font-semibold text-right">{t.history.colAmount}</th>
                  <th className="py-3 px-4 rounded-r-lg font-semibold text-right">{t.history.colProof}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE4]">
                {donations.map((d) => (
                  <tr key={d.id} className="hover:bg-[#FAF8F4]">
                    <td className="py-3.5 px-4 text-xs text-[#5C6B62] tabular-nums whitespace-nowrap">
                      {formatDate(d.date, language)}
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-[#1D2B24]">
                      {d.summaryLabel}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="text-xs font-medium px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241]">
                        {d.type === 'zakat' ? t.common.zakat : t.common.donation}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right font-bold text-[#1D2B24] tabular-nums whitespace-nowrap">
                      {formatBdt(d.amountBdt, language)}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => navigate(`/receipt/${d.id}`)}
                        className="text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
                      >
                        {t.history.viewProof}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Manage Auto-Pay Modal */}
      {manageOpen && activePlan && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="autopay-modal-title"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-md w-full p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 id="autopay-modal-title" className="text-lg font-bold text-[#1D2B24]">
                {t.history.managePlan} — {activePlan.title}
              </h2>
              <button
                type="button"
                onClick={() => setManageOpen(false)}
                aria-label="Close Auto-Pay modal"
                className="p-2 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                {error}
              </div>
            )}
            {noticeText && (
              <div role="status" className="p-3 rounded-xl bg-[#EAF0EC] border border-[#C6D8CC] text-xs text-[#1D2B24]">
                {noticeText}
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label htmlFor="ap-amount" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  {t.pay.amountLabel}
                </label>
                <div className="relative">
                  <input
                    id="ap-amount"
                    type="number"
                    min={100}
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full pl-3.5 pr-14 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm tabular-nums"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                    BDT
                  </span>
                </div>
              </div>

              <div>
                <label htmlFor="ap-method" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  Payment method
                </label>
                <select
                  id="ap-method"
                  value={editMethod}
                  onChange={(e) => setEditMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                >
                  <option value="bkash">bKash</option>
                  <option value="nagad">Nagad</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank transfer</option>
                </select>
              </div>

              <div>
                <label htmlFor="ap-schedule" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  Schedule
                </label>
                <select
                  id="ap-schedule"
                  value={editSchedule}
                  onChange={(e) => setEditSchedule(e.target.value as AutoPaySchedule)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                >
                  <option value="ramadan_yearly">Ramadan (yearly)</option>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={handleSimulateNotice}
                className="text-xs px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-[#FAF8F4] text-[#43524A] cursor-pointer"
              >
                Send 3-day advance notice
              </button>
              <button
                type="button"
                onClick={handleSimulateFailure}
                className="text-xs px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-[#FAF8F4] text-[#43524A] cursor-pointer"
              >
                Test retry limit ({activePlan.failedAttempts}/{activePlan.maxRetries})
              </button>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={handleCancelPlan}
                className="px-4 py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-semibold cursor-pointer"
              >
                Cancel plan
              </button>
              <button
                type="button"
                onClick={handleSavePlan}
                className="flex-1 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
              >
                {t.common.save}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
