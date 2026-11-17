import { useEffect, useState } from 'react';
import { CheckCircle2, Info, ShieldCheck, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest } from '../services/api';
import { CampaignCategory, GiftType, PatientCase } from '../domain/types';
import { formatBdt, formatNumber } from '../i18n/formatters';
import { SafeImage } from '../components/SafeImage';

export function PatientCasesPage() {
  const { user, language, t, zakatConfig, navigate, setGivingDraft, logout } = useApp();
  const isNonDonorAccount = Boolean(user && user.role !== 'donor');
  const [cases, setCases] = useState<PatientCase[]>([]);
  const [category, setCategory] = useState<'all' | CampaignCategory>('all');
  const [loading, setLoading] = useState(true);
  const [selectedCase, setSelectedCase] = useState<PatientCase | null>(null);
  const [fundAmount, setFundAmount] = useState<string>('5000');
  const [giftType, setGiftType] = useState<GiftType>('zakat');
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    apiRequest<{ cases: PatientCase[] }>(`/api/v1/public/cases?category=${category}`)
      .then((res) => setCases(res.cases))
      .catch(() => setCases([]))
      .finally(() => setLoading(false));
  }, [category]);

  const openFundModal = (pCase: PatientCase) => {
    const remaining = Math.max(0, pCase.amountNeededBdt - pCase.raisedBdt);
    setSelectedCase(pCase);
    setFundAmount(String(Math.min(remaining || zakatConfig.minDonationBdt, 5000)));
    setGiftType(pCase.scholarApprovedRecipient ? 'zakat' : 'donation');
    setModalError(null);
  };

  const handleProceed = () => {
    if (!selectedCase) return;
    if (isNonDonorAccount) {
      setModalError('Administrator and scholar accounts cannot donate.');
      return;
    }
    const remaining = Math.max(0, selectedCase.amountNeededBdt - selectedCase.raisedBdt);
    const amount = Math.round(Number(fundAmount) || 0);
    if (amount < zakatConfig.minDonationBdt) {
      setModalError(`Minimum amount is ${formatBdt(zakatConfig.minDonationBdt, language)}.`);
      return;
    }
    if (amount > remaining) {
      setModalError(`Amount exceeds the remaining bill need (${formatBdt(remaining, language)}).`);
      return;
    }
    if (giftType === 'zakat' && !selectedCase.scholarApprovedRecipient) {
      setModalError('Only scholar-approved recipients may receive Zakat.');
      return;
    }

    setGivingDraft({
      type: giftType,
      amountBdt: amount,
      caseId: selectedCase.id,
      recipientId: selectedCase.recipientId,
      label: `${selectedCase.recipientName} — ${selectedCase.billRef}`,
    });

    setSelectedCase(null);
    if (!user) {
      navigate('/login?redirect=/pay');
    } else {
      navigate('/pay');
    }
  };

  const filters: { id: 'all' | CampaignCategory; label: string }[] = [
    { id: 'all', label: t.campaigns.filterAll },
    { id: 'surgery', label: t.campaigns.filterSurgery },
    { id: 'dialysis', label: t.campaigns.filterDialysis },
    { id: 'medicine', label: t.campaigns.filterMedicine },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#1D2B24]">{t.cases.title}</h1>
          <p className="text-sm text-[#5C6B62] mt-1">{t.cases.subtitle}</p>
        </div>

        <div
          role="group"
          aria-label="Patient case categories"
          className="inline-flex flex-wrap items-center gap-1.5 p-1 bg-[#EAF0EC] rounded-xl border border-[#DCE5DE]"
        >
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setCategory(f.id)}
              aria-pressed={category === f.id}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                category === f.id
                  ? 'bg-[#2F5241] text-white'
                  : 'text-[#3C4B42] hover:text-[#1D2B24]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
          {t.common.loading}
        </div>
      ) : cases.length === 0 ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
          No verified patient cases in this category.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {cases.map((c) => {
            const title = language === 'bn' ? c.titleBn : c.title;
            const remaining = Math.max(0, c.amountNeededBdt - c.raisedBdt);
            return (
              <div
                key={c.id}
                className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-col justify-between space-y-5"
              >
                <div className="space-y-4">
                  <div className="relative rounded-xl overflow-hidden border border-[#EFECE4] h-40">
                    <SafeImage src={c.imageUrl} alt={`${title} representative care photo`} className="w-full h-full object-cover" />
                    <span className="absolute top-2.5 left-2.5 bg-white/95 text-[#1D2B24] text-[11px] font-semibold px-2.5 py-1 rounded-md border border-[#E6E2D8]">
                      {t.cases.representativeLabel}
                    </span>
                  </div>

                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#5C6B62]">
                      <span>Case {c.caseRef}</span>
                      <span aria-hidden="true">·</span>
                      <span>{c.anonymisedPatientId}</span>
                    </div>
                    <h2 className="text-lg font-bold text-[#1D2B24] mt-1">{title}</h2>
                    <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#2F5241] bg-[#EAF0EC] px-2.5 py-1 rounded-md">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t.cases.hospitalVerified}</span>
                    </div>
                  </div>

                  <p className="text-xs text-[#55645C] leading-relaxed">
                    {language === 'bn' ? c.summaryBn : c.summary}
                  </p>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#5C6B62]">{t.cases.neededLabel}</span>
                      <span className="font-bold text-[#1D2B24] tabular-nums">
                        {formatBdt(c.amountNeededBdt, language)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#EFECE4] overflow-hidden">
                      <div
                        className="h-full bg-[#5F7E6D] rounded-full"
                        style={{ width: `${c.percentFunded}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#5C6B62] tabular-nums">
                      <span>
                        {formatNumber(c.percentFunded, language)}% {t.cases.fundedLabel}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5 text-[#2F5241]" aria-hidden="true" />
                        {t.cases.privacyProtected}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={remaining === 0}
                  onClick={() => openFundModal(c)}
                  className="w-full py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {remaining === 0 ? 'Fully funded' : t.cases.fundThisBill}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Privacy Notice Footer Banner */}
      <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-5 flex items-start gap-4">
        <span className="w-8 h-8 rounded-full bg-white border border-[#D4DFD7] flex items-center justify-center text-[#2F5241] shrink-0">
          <Info className="w-4 h-4" aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm font-semibold text-[#1D2B24]">{t.cases.footerTitle}</p>
          <p className="text-xs text-[#55645C] mt-0.5">{t.cases.footerDesc}</p>
        </div>
      </div>

      {/* Fund Case Modal */}
      {selectedCase && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="fund-case-title"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-md w-full p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 id="fund-case-title" className="text-lg font-bold text-[#1D2B24]">
                {t.cases.modalTitle}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedCase(null)}
                aria-label="Close modal"
                className="p-2 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#FAF8F4] border border-[#E6E2D8] rounded-xl p-4 text-xs space-y-1">
              <p className="font-semibold text-[#1D2B24] text-sm">
                {language === 'bn' ? selectedCase.titleBn : selectedCase.title} ({selectedCase.caseRef})
              </p>
              <p className="text-[#5C6B62]">
                {selectedCase.recipientName} · {selectedCase.billRef} · {selectedCase.anonymisedPatientId}
              </p>
              <p className="font-semibold text-[#2F5241] pt-1 tabular-nums">
                {t.cases.remainingNeed}:{' '}
                {formatBdt(Math.max(0, selectedCase.amountNeededBdt - selectedCase.raisedBdt), language)}
              </p>
            </div>

            {modalError && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                {modalError}
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label htmlFor="case-fund-amount" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                  {t.pay.amountLabel}
                </label>
                <div className="relative">
                  <input
                    id="case-fund-amount"
                    type="number"
                    min={zakatConfig.minDonationBdt}
                    max={Math.max(0, selectedCase.amountNeededBdt - selectedCase.raisedBdt)}
                    value={fundAmount}
                    onChange={(e) => setFundAmount(e.target.value)}
                    className="w-full pl-4 pr-14 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                  />
                  <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                    BDT
                  </span>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-[#3C4B42] mb-2">{t.cases.giftTypeLabel}</p>
                <div className="space-y-2">
                  <label className="flex items-center gap-3 p-3 rounded-xl border border-[#DDD8CC] cursor-pointer">
                    <input
                      type="radio"
                      name="case-gift-type"
                      checked={giftType === 'zakat'}
                      disabled={!selectedCase.scholarApprovedRecipient}
                      onChange={() => setGiftType('zakat')}
                      className="accent-[#2F5241]"
                    />
                    <span className="text-sm text-[#1D2B24]">{t.cases.zakatOption}</span>
                  </label>
                  <label className="flex items-center gap-3 p-3 rounded-xl border border-[#DDD8CC] cursor-pointer">
                    <input
                      type="radio"
                      name="case-gift-type"
                      checked={giftType === 'donation'}
                      onChange={() => setGiftType('donation')}
                      className="accent-[#2F5241]"
                    />
                    <span className="text-sm text-[#1D2B24]">{t.cases.donationOption}</span>
                  </label>
                </div>
              </div>
            </div>

            {isNonDonorAccount ? (
              <div className="bg-[#FAF8F4] border border-[#E6E2D8] rounded-xl p-4 space-y-3 text-xs text-[#43524A]">
                <p className="font-semibold text-[#1D2B24]">
                  {language === 'bn'
                    ? 'প্রশাসক অ্যাকাউন্ট থেকে দান করা যায় না।'
                    : 'Administrator accounts cannot fund patient bills directly.'}
                </p>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedCase(null)}
                    className="flex-1 py-2.5 rounded-xl border border-[#D8D1C2] font-semibold text-[#1D2B24] cursor-pointer"
                  >
                    {t.common.close}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await logout();
                      navigate('/login?redirect=/cases');
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-[#2F5241] text-white font-semibold cursor-pointer"
                  >
                    {language === 'bn' ? 'দাতা অ্যাকাউন্টে সাইন ইন' : 'Switch to donor'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setSelectedCase(null)}
                  className="flex-1 py-3 rounded-xl border border-[#D8D1C2] text-sm font-semibold text-[#1D2B24] cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  onClick={handleProceed}
                  className="flex-1 py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] cursor-pointer"
                >
                  {t.cases.proceedPay}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
