import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError } from '../services/api';
import {
  AllocationInput,
  AutoPaySchedule,
  GiftType,
  PaymentMethod,
  Recipient,
} from '../domain/types';
import {
  computeAllocationAmounts,
  distributeFairly,
  validateAllocations,
} from '../domain/allocations';
import { formatBdShortScale, formatBdt } from '../i18n/formatters';
import { DonorAccountNotice } from '../components/DonorAccountNotice';

interface CheckoutResponse {
  donationId: number;
  status: string;
  providerReference: string;
  webhookPayload: string;
  webhookSignature: string;
  isDuplicate: boolean;
}

export function DistributePayPage() {
  const { user, authLoaded, language, t, zakatConfig, latestCalc, givingDraft, navigate } = useApp();

  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [giftType, setGiftType] = useState<GiftType>(givingDraft?.type ?? 'zakat');
  const [amountStr, setAmountStr] = useState<string>(
    String(givingDraft?.amountBdt || latestCalc?.zakatDue || 12500),
  );
  const [percents, setPercents] = useState<Record<number, number>>({});
  const [autoDistribute, setAutoDistribute] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bkash');
  const [makeAutomatic, setMakeAutomatic] = useState<boolean>(Boolean(givingDraft?.recurring));
  const [autoPaySchedule, setAutoPaySchedule] = useState<AutoPaySchedule>(
    givingDraft?.recurring ? 'monthly' : 'ramadan_yearly',
  );
  const [reviewedConfirm, setReviewedConfirm] = useState(false);

  const [loadingRecipients, setLoadingRecipients] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(
    () => `sz_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  );

  const [pendingCheckout, setPendingCheckout] = useState<CheckoutResponse | null>(null);
  const [failedState, setFailedState] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoaded) return;
    if (!user) {
      navigate('/login?redirect=/pay');
      return;
    }
    if (user.role !== 'donor') {
      setLoadingRecipients(false);
      return;
    }
    setLoadingRecipients(true);
    apiRequest<{ recipients: Recipient[] }>(
      `/api/v1/public/recipients${giftType === 'zakat' ? '?scholarApproved=true' : ''}`,
    )
      .then((res) => {
        setRecipients(res.recipients);
        const initial: Record<number, number> = {};
        if (givingDraft?.recipientId) {
          for (const r of res.recipients) {
            initial[r.id] = r.id === givingDraft.recipientId ? 100 : 0;
          }
        } else {
          for (const r of res.recipients) {
            initial[r.id] = r.defaultPercent;
          }
        }
        setPercents(initial);
        setError(null);
      })
      .catch((err) => {
        setRecipients([]);
        setError(err instanceof ApiError ? err.message : 'Unable to load eligible recipients.');
      })
      .finally(() => setLoadingRecipients(false));
  }, [user, authLoaded, giftType, givingDraft?.recipientId, navigate]);

  const recipientsById = useMemo(() => {
    const map = new Map<number, Recipient>();
    for (const r of recipients) map.set(r.id, r);
    return map;
  }, [recipients]);

  const allocationsInput: AllocationInput[] = useMemo(() => {
    return recipients.map((r) => ({
      recipientId: r.id,
      percent: Number(percents[r.id] ?? 0),
      caseId:
        givingDraft?.caseId && r.id === givingDraft.recipientId ? givingDraft.caseId : null,
      campaignId:
        givingDraft?.campaignId && r.id === givingDraft.recipientId ? givingDraft.campaignId : null,
    }));
  }, [recipients, percents, givingDraft]);

  const validation = useMemo(
    () => validateAllocations(allocationsInput, recipientsById, giftType),
    [allocationsInput, recipientsById, giftType],
  );

  const numericAmount = Math.max(0, Math.round(Number(amountStr) || 0));

  const computedRows = useMemo(
    () => computeAllocationAmounts(numericAmount, allocationsInput, recipientsById),
    [numericAmount, allocationsInput, recipientsById],
  );

  const handleToggleAutoDistribute = () => {
    const next = !autoDistribute;
    setAutoDistribute(next);
    if (next && recipients.length > 0) {
      setPercents(distributeFairly(recipients.map((r) => r.id)));
    } else if (!next) {
      const defaults: Record<number, number> = {};
      for (const r of recipients) defaults[r.id] = r.defaultPercent;
      setPercents(defaults);
    }
  };

  const handlePayClick = async () => {
    setError(null);
    setFailedState(null);

    if (numericAmount < zakatConfig.minDonationBdt) {
      setError(`Minimum amount is ${formatBdt(zakatConfig.minDonationBdt, language)}.`);
      return;
    }
    if (!validation.valid) {
      setError(t.pay.mustTotal100);
      return;
    }
    if (!reviewedConfirm) {
      setError('Please confirm that you have reviewed the recipient allocation.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<CheckoutResponse>('/api/v1/donor/donations/checkout', {
        method: 'POST',
        body: JSON.stringify({
          type: giftType,
          amountBdt: numericAmount,
          anonymous: Boolean(givingDraft?.anonymous),
          recurring: makeAutomatic,
          autoPaySchedule: makeAutomatic ? autoPaySchedule : null,
          paymentMethod,
          idempotencyKey,
          planId: givingDraft?.planId ?? null,
          allocations: allocationsInput,
        }),
      });
      setPendingCheckout(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to initiate checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleProviderOutcome = async (outcome: 'succeeded' | 'failed' | 'cancelled') => {
    if (!pendingCheckout) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ donationId: number; status: string }>(
        '/api/v1/donor/donations/sandbox-confirm',
        {
          method: 'POST',
          body: JSON.stringify({
            donationId: pendingCheckout.donationId,
            providerReference: pendingCheckout.providerReference,
            outcome,
            webhookPayload: pendingCheckout.webhookPayload,
            webhookSignature: pendingCheckout.webhookSignature,
          }),
        },
      );

      if (outcome === 'succeeded' && res.status === 'succeeded') {
        navigate(`/receipt/${res.donationId}`);
        return;
      }

      // Generate a fresh idempotency key for safe retry while preserving allocations and amount
      setPendingCheckout(null);
      setIdempotencyKey(`sz_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
      setFailedState(outcome === 'failed' ? t.pay.failedTitle : 'Payment cancelled.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Callback verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) return null;
  if (user.role !== 'donor') return <DonorAccountNotice redirectPath="/pay" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#1D2B24]">{t.pay.title}</h1>
          <p className="text-sm text-[#5C6B62] mt-1">{t.pay.subtitle}</p>
        </div>

        <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-[#E6E2D8] text-xs font-semibold text-[#1D2B24]">
          <span>{giftType === 'zakat' ? t.common.zakat : t.common.donation}</span>
          {givingDraft?.label && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#5C6B62]">{givingDraft.label}</span>
            </>
          )}
        </div>
      </div>

      {failedState && (
        <div
          role="alert"
          className="bg-amber-50 border border-amber-300 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold text-amber-950">{failedState}</p>
              <p className="text-xs text-amber-900 mt-0.5">{t.pay.failedDesc}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFailedState(null)}
            className="px-4 py-2 rounded-xl bg-white border border-amber-300 text-xs font-semibold text-amber-950 cursor-pointer shrink-0"
          >
            {t.pay.retryButton}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Allocation & Method Form */}
        <div className="lg:col-span-7 bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="flex-1 max-w-xs">
              <label htmlFor="pay-amount" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                {t.pay.amountLabel}
              </label>
              <div className="relative">
                <input
                  id="pay-amount"
                  type="number"
                  min={zakatConfig.minDonationBdt}
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="w-full pl-4 pr-14 py-3 rounded-xl border border-[#C8A96E] bg-[#FAF8F4] text-base font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                  BDT
                </span>
              </div>
              {numericAmount > 0 && formatBdShortScale(numericAmount, language) && (
                <p className="mt-1 text-[11px] text-[#5C6B62] tabular-nums">
                  {formatBdt(numericAmount, language)} ({formatBdShortScale(numericAmount, language)})
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={handleToggleAutoDistribute}
              aria-pressed={autoDistribute}
              className={`px-4 py-2.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                autoDistribute
                  ? 'bg-[#2F5241] text-white border-[#2F5241]'
                  : 'bg-[#FAF8F4] text-[#1D2B24] border-[#DDD8CC]'
              }`}
            >
              {t.pay.autoDistribute}
            </button>
          </div>

          {/* Gift Type Toggle when not locked to a campaign */}
          {!givingDraft?.campaignId && (
            <div className="flex items-center gap-3 text-xs">
              <span className="font-semibold text-[#3C4B42]">{t.cases.giftTypeLabel}:</span>
              <button
                type="button"
                onClick={() => setGiftType('zakat')}
                className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                  giftType === 'zakat'
                    ? 'bg-[#2F5241] text-white border-[#2F5241]'
                    : 'bg-white text-[#43524A] border-[#DDD8CC]'
                }`}
              >
                {t.common.zakat}
              </button>
              <button
                type="button"
                onClick={() => setGiftType('donation')}
                className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                  giftType === 'donation'
                    ? 'bg-[#2F5241] text-white border-[#2F5241]'
                    : 'bg-white text-[#43524A] border-[#DDD8CC]'
                }`}
              >
                {t.common.donation}
              </button>
            </div>
          )}

          {/* Recipients Allocation List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#1D2B24]">{t.pay.recipientsTitle}</h2>
              <span
                className={`text-xs font-bold tabular-nums ${
                  validation.totalPercent === 100 ? 'text-[#2F5241]' : 'text-red-700'
                }`}
              >
                {t.pay.totalAllocation}: {validation.totalPercent}%
              </span>
            </div>

            {loadingRecipients ? (
              <p className="text-sm text-[#5C6B62]">{t.common.loading}</p>
            ) : (
              <div className="space-y-2.5">
                {recipients.map((r) => {
                  const pct = percents[r.id] ?? 0;
                  return (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#E6E2D8] bg-[#FAF8F4]"
                    >
                      <div className="flex items-center gap-3">
                        <CheckCircle2
                          className={`w-4 h-4 shrink-0 ${
                            pct > 0 ? 'text-[#2F5241]' : 'text-[#C6C2B7]'
                          }`}
                          aria-hidden="true"
                        />
                        <div>
                          <p className="text-sm font-semibold text-[#1D2B24]">
                            {language === 'bn' ? r.nameBn : r.name}
                          </p>
                          <p className="text-xs text-[#5C6B62]">
                            {language === 'bn' ? r.categoryBn : r.category}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <label htmlFor={`alloc-pct-${r.id}`} className="sr-only">
                          Allocation percentage for {r.name}
                        </label>
                        <input
                          id={`alloc-pct-${r.id}`}
                          type="number"
                          min={0}
                          max={100}
                          value={pct}
                          onChange={(e) => {
                            setAutoDistribute(false);
                            setPercents((prev) => ({
                              ...prev,
                              [r.id]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            }));
                          }}
                          className="w-20 px-2.5 py-1.5 rounded-lg border border-[#DDD8CC] bg-white text-right text-sm font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                        />
                        <span className="text-xs font-semibold text-[#5C6B62]">%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!validation.valid && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {t.pay.mustTotal100}
              </p>
            )}
          </div>

          {/* Payment Method Selector */}
          <div className="space-y-3 pt-2 border-t border-[#EFECE4]">
            <h2 className="text-sm font-semibold text-[#1D2B24]">{t.pay.paymentMethodTitle}</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {(
                [
                  { id: 'bkash', label: 'bKash' },
                  { id: 'nagad', label: 'Nagad' },
                  { id: 'card', label: 'Card' },
                  { id: 'bank_transfer', label: 'Bank transfer' },
                ] as { id: PaymentMethod; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPaymentMethod(m.id)}
                  aria-pressed={paymentMethod === m.id}
                  className={`py-2.5 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    paymentMethod === m.id
                      ? 'bg-[#2F5241] text-white border-[#2F5241]'
                      : 'bg-[#FAF8F4] text-[#1D2B24] border-[#DDD8CC] hover:bg-[#EFECE4]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-[#5C6B62] flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-[#8C6429] shrink-0" aria-hidden="true" />
              <span>{t.pay.sandboxNotice}</span>
            </p>
          </div>
        </div>

        {/* Right Summary & Confirm Column */}
        <div className="lg:col-span-5 bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 sm:p-8 space-y-6">
          <h2 className="text-lg font-semibold text-[#1D2B24]">{t.pay.summaryTitle}</h2>

          <div className="space-y-2.5 text-sm">
            {computedRows.map((row) => (
              <div key={row.recipientId} className="flex items-center justify-between gap-2">
                <span className="text-[#43524A]">
                  {row.recipientName} ({row.percent}%)
                </span>
                <span className="font-semibold text-[#1D2B24] tabular-nums">
                  {formatBdt(row.amountBdt, language)}
                </span>
              </div>
            ))}
            <div className="border-t border-[#C8A96E]/55 pt-3 flex items-center justify-between">
              <span className="font-semibold text-[#1D2B24]">{t.pay.totalLabel}</span>
              <span className="text-xl font-bold text-[#1D2B24] tabular-nums">
                {formatBdt(numericAmount, language)}
              </span>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm font-medium text-[#1D2B24]">{t.pay.makeAutomatic}</span>
              <input
                type="checkbox"
                checked={makeAutomatic}
                onChange={(e) => setMakeAutomatic(e.target.checked)}
                className="w-4 h-4 accent-[#2F5241]"
              />
            </label>

            {makeAutomatic && (
              <div>
                <label htmlFor="autopay-sched" className="block text-xs text-[#55645C] mb-1">
                  {t.pay.repeatEvery}
                </label>
                <select
                  id="autopay-sched"
                  value={autoPaySchedule}
                  onChange={(e) => setAutoPaySchedule(e.target.value as AutoPaySchedule)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#C8A96E] bg-white text-sm font-medium"
                >
                  <option value="ramadan_yearly">Ramadan (yearly)</option>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
            )}
          </div>

          {giftType === 'zakat' && (
            <p className="text-xs font-semibold text-[#2F5241] bg-white border border-[#D4DFD7] px-3 py-1.5 rounded-lg inline-block">
              {t.pay.scholarReviewed}
            </p>
          )}

          <label className="flex items-start gap-2.5 text-xs text-[#3C4B42] cursor-pointer">
            <input
              type="checkbox"
              checked={reviewedConfirm}
              onChange={(e) => setReviewedConfirm(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#2F5241]"
            />
            <span>{t.pay.reviewConfirmLabel}</span>
          </label>

          {error && (
            <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          {!pendingCheckout ? (
            <button
              type="button"
              disabled={submitting || !validation.valid || numericAmount < zakatConfig.minDonationBdt}
              onClick={handlePayClick}
              className="w-full py-3.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting ? t.common.loading : `${t.pay.payButton} ${formatBdt(numericAmount, language)}`}
            </button>
          ) : (
            <div className="bg-white border border-[#2F5241] rounded-2xl p-5 space-y-3">
              <p className="text-sm font-bold text-[#1D2B24]">{t.pay.providerStepTitle}</p>
              <p className="text-xs text-[#5C6B62]">
                {t.pay.providerStepDesc} ({pendingCheckout.providerReference})
              </p>
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleProviderOutcome('succeeded')}
                  className="w-full py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                >
                  {t.pay.simulateSuccess}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleProviderOutcome('failed')}
                  className="w-full py-2.5 rounded-xl border border-red-300 bg-red-50 text-red-800 text-xs font-semibold hover:bg-red-100 cursor-pointer"
                >
                  {t.pay.simulateFailure}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleProviderOutcome('cancelled')}
                  className="w-full py-2 rounded-xl border border-[#DDD8CC] text-xs font-medium text-[#43524A] cursor-pointer"
                >
                  {t.pay.cancelAttempt}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
