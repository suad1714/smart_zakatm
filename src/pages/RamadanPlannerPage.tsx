import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Calendar, Pause, Play, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError } from '../services/api';
import { RamadanPlan, ReminderChannel } from '../domain/types';
import { RamadanPlanProgress } from '../domain/transactions';
import { formatBdt, formatDate, formatNumber } from '../i18n/formatters';
import { DonorAccountNotice } from '../components/DonorAccountNotice';

interface PlannerResponse {
  plan: RamadanPlan;
  progress: RamadanPlanProgress;
  calendar: { year: number; startDate: string; endDate: string; note: string };
  savedCalculations: { id: number; zakatDue: number; netWealth: number; createdAt: string }[];
}

export function RamadanPlannerPage() {
  const { user, authLoaded, language, t, navigate, setGivingDraft } = useApp();
  const [data, setData] = useState<PlannerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [targetStr, setTargetStr] = useState('50000');
  const [plannedStr, setPlannedStr] = useState('22500');
  const [linkedCalcId, setLinkedCalcId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [savingPlan, setSavingPlan] = useState(false);

  const [remLabel, setRemLabel] = useState('Final 10 nights Zakat reminder');
  const [remChannel, setRemChannel] = useState<ReminderChannel>('email');
  const [remDate, setRemDate] = useState('2027-02-28');
  const [remConsent, setRemConsent] = useState(false);

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPlanner = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<PlannerResponse>('/api/v1/planner/ramadan?year=2027');
      setData(res);
      setTargetStr(String(res.plan.targetAmountBdt));
      setPlannedStr(String(res.plan.plannedAmountBdt));
      setLinkedCalcId(res.plan.savedZakatCalculationId ? String(res.plan.savedZakatCalculationId) : '');
      setNotes(res.plan.notes || '');
    } catch {
      setError('Unable to load Ramadan Zakat Planner.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoaded) return;
    if (!user) {
      navigate('/login?redirect=/planner/ramadan');
      return;
    }
    if (user.role !== 'donor') {
      setLoading(false);
      return;
    }
    loadPlanner();
  }, [user, authLoaded, navigate, loadPlanner]);

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    setSavingPlan(true);
    try {
      await apiRequest('/api/v1/planner/ramadan', {
        method: 'PUT',
        body: JSON.stringify({
          year: 2027,
          targetAmountBdt: Number(targetStr) || 0,
          plannedAmountBdt: Number(plannedStr) || 0,
          savedZakatCalculationId: linkedCalcId ? Number(linkedCalcId) : null,
          notes,
        }),
      });
      await loadPlanner();
      setMessage('Ramadan giving plan updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save plan.');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleAddReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data?.plan) return;
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/api/v1/planner/ramadan/reminders', {
        method: 'POST',
        body: JSON.stringify({
          planId: data.plan.id,
          label: remLabel,
          channel: remChannel,
          scheduledAt: new Date(remDate).toISOString(),
          consent: remConsent,
        }),
      });
      setRemConsent(false);
      await loadPlanner();
      setMessage('Reminder scheduled.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not add reminder.');
    }
  };

  const handleToggleReminder = async (id: number, currentStatus: string) => {
    const nextStatus = currentStatus === 'active' ? 'paused' : 'active';
    await apiRequest(`/api/v1/planner/ramadan/reminders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadPlanner();
  };

  const handleDeleteReminder = async (id: number) => {
    await apiRequest(`/api/v1/planner/ramadan/reminders/${id}`, { method: 'DELETE' });
    await loadPlanner();
  };

  const handleFulfilNow = () => {
    if (!data) return;
    const suggestedAmount = Math.max(
      100,
      data.progress.remainingToTargetBdt || data.plan.linkedZakatDueBdt || data.plan.plannedAmountBdt || 12500,
    );
    setGivingDraft({
      type: 'zakat',
      amountBdt: suggestedAmount,
      planId: data.plan.id,
      label: `Ramadan ${data.plan.year} Zakat Plan`,
    });
    navigate('/pay');
  };

  if (!user) return null;
  if (user.role !== 'donor') return <DonorAccountNotice redirectPath="/planner/ramadan" />;

  const plan = data?.plan;
  const progress = data?.progress;

  const rhythm = [
    { num: '1', wk: t.planner.week1, task: t.planner.week1Task },
    { num: '2', wk: t.planner.week2, task: t.planner.week2Task },
    { num: '3', wk: t.planner.week3, task: t.planner.week3Task },
    { num: '4', wk: t.planner.final10, task: t.planner.final10Task },
  ];

  const targetVal = plan?.targetAmountBdt ?? 0;
  const splitBefore = Math.round(targetVal * 0.2);
  const splitMid = Math.round(targetVal * 0.3);
  const splitFinal = Math.max(0, targetVal - splitBefore - splitMid);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-[#1D2B24]">{t.planner.title}</h1>
        <p className="text-sm text-[#5C6B62] mt-1">{t.planner.subtitle}</p>
      </div>

      {loading || !plan || !progress ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
          {t.common.loading}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Plan & Reminders */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 space-y-6">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-lg font-semibold text-[#1D2B24]">
                  Ramadan {plan.year} plan
                </h2>
                <span className="text-xs font-semibold px-3 py-1 rounded-lg bg-[#EAF0EC] text-[#2F5241]">
                  {t.planner.annualPlan}
                </span>
              </div>

              <div>
                <p className="text-xs text-[#5C6B62]">{t.planner.yourTarget}</p>
                <p className="text-3xl sm:text-4xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {formatBdt(plan.targetAmountBdt, language)}
                </p>
                <p className="text-xs text-[#55645C] mt-1 tabular-nums">
                  {formatBdt(progress.completedZakatBdt, language)} {t.planner.completedSoFar} ·{' '}
                  {formatBdt(plan.plannedAmountBdt, language)} {t.planner.plannedLabel}
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="h-2.5 rounded-full bg-[#EFECE4] overflow-hidden">
                  <div
                    className="h-full bg-[#5F7E6D] rounded-full transition-all"
                    style={{ width: `${progress.progressPercent}%` }}
                  />
                </div>
                <p className="text-xs text-[#5C6B62] tabular-nums">
                  {formatNumber(progress.progressPercent, language)}% verified Zakat completed
                </p>
              </div>

              <p className="text-xs text-[#5C6B62] bg-[#FAF8F4] border border-[#E6E2D8] rounded-xl p-3">
                {t.planner.distinctionNote}
              </p>

              {/* Edit Plan Form */}
              <form onSubmit={handleSavePlan} className="pt-2 border-t border-[#EFECE4] space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="plan-target" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      Target amount (BDT)
                    </label>
                    <div className="relative">
                      <input
                        id="plan-target"
                        type="number"
                        min={0}
                        value={targetStr}
                        onChange={(e) => setTargetStr(e.target.value)}
                        className="w-full pl-3.5 pr-14 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm tabular-nums"
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                        BDT
                      </span>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="plan-planned" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      Planned schedule amount (BDT)
                    </label>
                    <div className="relative">
                      <input
                        id="plan-planned"
                        type="number"
                        min={0}
                        value={plannedStr}
                        onChange={(e) => setPlannedStr(e.target.value)}
                        className="w-full pl-3.5 pr-14 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm tabular-nums"
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                        BDT
                      </span>
                    </div>
                  </div>
                </div>

                <div>
                  <label htmlFor="plan-calc" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                    Link saved Zakat calculation
                  </label>
                  <select
                    id="plan-calc"
                    value={linkedCalcId}
                    onChange={(e) => setLinkedCalcId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                  >
                    <option value="">None</option>
                    {data.savedCalculations.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {formatDate(c.createdAt, language)} — Zakat due {formatBdt(c.zakatDue, language)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingPlan}
                    className="px-5 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                  >
                    {savingPlan ? t.common.loading : t.common.save}
                  </button>
                </div>
              </form>

              {/* Monthly Rhythm */}
              <div className="pt-4 border-t border-[#EFECE4] space-y-4">
                <h3 className="text-sm font-semibold text-[#1D2B24]">{t.planner.rhythmTitle}</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {rhythm.map((step, i) => (
                    <div key={step.num} className="space-y-1.5">
                      <span
                        className={`w-8 h-8 rounded-full text-xs font-bold flex items-center justify-center tabular-nums ${
                          i < 2
                            ? 'bg-[#8FA999] text-white'
                            : 'bg-[#EAF0EC] text-[#5C6B62]'
                        }`}
                      >
                        {step.num}
                      </span>
                      <p className="text-[11px] font-bold uppercase text-[#1D2B24]">{step.wk}</p>
                      <p className="text-xs text-[#5C6B62]">{step.task}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Suggested Contributions */}
              <div className="pt-4 border-t border-[#EFECE4] space-y-2.5 text-sm">
                <h3 className="text-sm font-semibold text-[#1D2B24]">{t.planner.suggestedTitle}</h3>
                <div className="flex justify-between text-xs text-[#43524A]">
                  <span>{t.planner.beforeRamadan} (20%)</span>
                  <span className="font-bold text-[#1D2B24] tabular-nums">{formatBdt(splitBefore, language)}</span>
                </div>
                <div className="flex justify-between text-xs text-[#43524A]">
                  <span>{t.planner.midMonth} (30%)</span>
                  <span className="font-bold text-[#1D2B24] tabular-nums">{formatBdt(splitMid, language)}</span>
                </div>
                <div className="flex justify-between text-xs text-[#43524A]">
                  <span>{t.planner.final10Nights} (50%)</span>
                  <span className="font-bold text-[#1D2B24] tabular-nums">{formatBdt(splitFinal, language)}</span>
                </div>
              </div>
            </div>

            {/* Optional Reminders Card (BR-21) */}
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 space-y-5">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#2F5241]" aria-hidden="true" />
                <h2 className="text-base font-semibold text-[#1D2B24]">{t.planner.remindersTitle}</h2>
              </div>

              {message && (
                <div role="status" className="p-3 rounded-xl bg-[#EAF0EC] border border-[#C6D8CC] text-xs text-[#1D2B24]">
                  {message}
                </div>
              )}
              {error && (
                <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                  {error}
                </div>
              )}

              {plan.reminders.length === 0 ? (
                <p className="text-xs text-[#5C6B62]">No reminders scheduled yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {plan.reminders.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border border-[#E6E2D8] bg-[#FAF8F4] text-xs"
                    >
                      <div>
                        <p className="font-semibold text-[#1D2B24]">{r.label}</p>
                        <p className="text-[#5C6B62] mt-0.5">
                          {r.channel.toUpperCase()} · {formatDate(r.scheduledAt, language)} · Status: {r.status}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleReminder(r.id, r.status)}
                          aria-label={r.status === 'active' ? `Pause reminder ${r.label}` : `Resume reminder ${r.label}`}
                          className="p-2 rounded-lg border border-[#DDD8CC] bg-white text-[#1D2B24] cursor-pointer"
                        >
                          {r.status === 'active' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteReminder(r.id)}
                          aria-label={`Delete reminder ${r.label}`}
                          className="p-2 rounded-lg border border-red-200 bg-white text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddReminder} className="pt-3 border-t border-[#EFECE4] space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="rem-label" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      Reminder note
                    </label>
                    <input
                      id="rem-label"
                      type="text"
                      required
                      value={remLabel}
                      onChange={(e) => setRemLabel(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="rem-channel" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      Channel
                    </label>
                    <select
                      id="rem-channel"
                      value={remChannel}
                      onChange={(e) => setRemChannel(e.target.value as ReminderChannel)}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
                    >
                      <option value="email">Email</option>
                      <option value="sms">SMS</option>
                      <option value="in_app">In-app</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="rem-date" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                    Scheduled date
                  </label>
                  <input
                    id="rem-date"
                    type="date"
                    required
                    value={remDate}
                    onChange={(e) => setRemDate(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
                  />
                </div>

                <label className="flex items-start gap-2.5 text-xs text-[#3C4B42] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={remConsent}
                    onChange={(e) => setRemConsent(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#2F5241]"
                  />
                  <span>I opt in to receive this reminder and can pause or remove it anytime.</span>
                </label>

                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-[#EAF0EC] text-[#1D2B24] text-xs font-semibold hover:bg-[#DCE5DE] cursor-pointer"
                >
                  {t.planner.addReminder}
                </button>
              </form>
            </div>
          </div>

          {/* Right Summary Card */}
          <div className="lg:col-span-5 bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="flex items-center gap-4">
              <span className="w-11 h-11 rounded-full bg-white border border-[#D4DFD7] flex items-center justify-center font-bold text-[#2F5241]">
                R
              </span>
              <div>
                <h2 className="text-lg font-bold text-[#1D2B24]">{t.planner.yourPlannerTitle}</h2>
                <p className="text-xs text-[#55645C]">{t.planner.progressGlance}</p>
              </div>
            </div>

            <div className="border-t border-[#C8A96E]/55 pt-4 space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-[#43524A]">{t.planner.zakatDue}</span>
                <span className="font-bold text-[#1D2B24] tabular-nums">
                  {formatBdt(plan.linkedZakatDueBdt ?? 0, language)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#43524A]">{t.planner.completedZakat}</span>
                <span className="font-bold text-[#2F5241] tabular-nums">
                  {formatBdt(progress.completedZakatBdt, language)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#43524A]">{t.planner.remaining}</span>
                <span className="font-bold text-[#1D2B24] tabular-nums">
                  {formatBdt(progress.remainingToTargetBdt, language)}
                </span>
              </div>
            </div>

            <div className="bg-white border border-[#D4DFD7] rounded-xl p-4 space-y-1">
              <p className="text-xs font-semibold text-[#1D2B24]">{t.planner.nextStepTitle}</p>
              <p className="text-xs text-[#55645C] leading-relaxed">{t.planner.nextStepDesc}</p>
            </div>

            <button
              type="button"
              onClick={handleFulfilNow}
              className="w-full py-3.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
            >
              {t.planner.reviewBtn}
            </button>

            <div className="text-xs text-[#55645C] space-y-1.5 pt-1">
              <p className="flex items-start gap-2">
                <Calendar className="w-4 h-4 text-[#2F5241] shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {data.calendar.startDate} — {data.calendar.endDate}. {t.planner.moonSightingNote}
                </span>
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
