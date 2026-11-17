import { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest } from '../services/api';
import { Campaign, CampaignCategory } from '../domain/types';
import { formatBdt, formatNumber } from '../i18n/formatters';
import { SafeImage } from '../components/SafeImage';

export function CampaignsPage() {
  const { user, language, t, zakatConfig, navigate, setGivingDraft, logout } = useApp();
  const isNonDonorAccount = Boolean(user && user.role !== 'donor');
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [category, setCategory] = useState<'all' | CampaignCategory>('all');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [presetAmount, setPresetAmount] = useState<number | 'other'>(1000);
  const [customAmount, setCustomAmount] = useState<string>('5000');
  const [anonymous, setAnonymous] = useState(false);
  const [repeatMonthly, setRepeatMonthly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    apiRequest<{ campaigns: Campaign[] }>(`/api/v1/public/campaigns?category=${category}`)
      .then((res) => {
        setCampaigns(res.campaigns);
        if (res.campaigns.length > 0 && !res.campaigns.some((c) => c.id === selectedId)) {
          setSelectedId(res.campaigns[0].id);
        }
      })
      .catch(() => setCampaigns([]))
      .finally(() => setLoading(false));
  }, [category]);

  const activeCampaign = campaigns.find((c) => c.id === selectedId) ?? campaigns[0] ?? null;
  const amountBdt = presetAmount === 'other' ? Math.round(Number(customAmount) || 0) : presetAmount;

  const handleDonateNow = () => {
    setError(null);
    if (isNonDonorAccount) {
      setError('Administrator and scholar accounts cannot submit donations.');
      return;
    }
    if (!activeCampaign) {
      setError('Please select a verified campaign first.');
      return;
    }
    if (amountBdt < zakatConfig.minDonationBdt) {
      setError(`Minimum donation amount is ${formatBdt(zakatConfig.minDonationBdt, language)}.`);
      return;
    }

    setGivingDraft({
      type: 'donation', // BR-11: Campaigns are General Donations (Sadaqah), never Zakat
      amountBdt,
      campaignId: activeCampaign.id,
      recipientId: activeCampaign.recipientId,
      label: language === 'bn' ? activeCampaign.titleBn : activeCampaign.title,
      anonymous,
      recurring: repeatMonthly,
    });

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
          <h1 className="text-3xl font-bold text-[#1D2B24]">{t.campaigns.title}</h1>
          <p className="text-sm text-[#5C6B62] mt-1">{t.campaigns.subtitle}</p>
        </div>

        <div
          role="group"
          aria-label="Campaign categories"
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
      ) : campaigns.length === 0 ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
          No active campaigns in this category.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {campaigns.map((camp) => {
            const isSelected = activeCampaign?.id === camp.id;
            const title = language === 'bn' ? camp.titleBn : camp.title;
            return (
              <div
                key={camp.id}
                className={`bg-white rounded-2xl p-5 flex flex-col justify-between space-y-5 border transition-colors ${
                  isSelected ? 'border-[#2F5241] ring-1 ring-[#2F5241]' : 'border-[#E6E2D8]'
                }`}
              >
                <div className="space-y-4">
                  <div className="rounded-xl overflow-hidden border border-[#EFECE4] h-40">
                    <SafeImage src={camp.imageUrl} alt={title} className="w-full h-full object-cover" />
                  </div>

                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#2F5241] font-semibold">
                      <span className="uppercase">{camp.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {t.campaigns.verifiedPartner}
                      </span>
                    </div>
                    <h2 className="text-lg font-bold text-[#1D2B24] mt-1">{title}</h2>
                    <p className="text-xs text-[#5C6B62] mt-0.5">{camp.recipientName}</p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-sm font-semibold text-[#1D2B24] tabular-nums">
                      {formatBdt(camp.raisedBdt, language)} {t.campaigns.raisedLabel}
                    </p>
                    <div className="h-2 rounded-full bg-[#EFECE4] overflow-hidden">
                      <div
                        className="h-full bg-[#5F7E6D] rounded-full"
                        style={{ width: `${camp.percentFunded}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#5C6B62] tabular-nums">
                      <span>
                        {formatNumber(camp.percentFunded, language)}% {t.campaigns.ofGoal}
                      </span>
                      <span>{formatBdt(camp.goalBdt, language)}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedId(camp.id)}
                  className={`w-full py-2.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#2F5241] text-white'
                      : 'bg-[#EAF0EC] text-[#1D2B24] hover:bg-[#DCE5DE]'
                  }`}
                >
                  {isSelected ? t.campaigns.selectedCampaign : t.campaigns.selectCampaign}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Donation Composer */}
      <section className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-[#1D2B24]">{t.campaigns.yourDonation}</h2>
            {activeCampaign && (
              <p className="text-xs text-[#43524A] mt-0.5">
                {language === 'bn' ? activeCampaign.titleBn : activeCampaign.title}
              </p>
            )}
          </div>
          <span className="text-xs font-semibold text-[#2F5241] bg-white border border-[#D4DFD7] px-3 py-1 rounded-lg">
            {t.common.donation}
          </span>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-6 space-y-3">
            <p className="text-xs font-semibold text-[#3C4B42]">{t.campaigns.chooseAmount}</p>
            <div className="flex flex-wrap items-center gap-2.5">
              {[500, 1000, 2500].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setPresetAmount(amt)}
                  className={`px-4 py-2.5 rounded-xl text-sm font-semibold border transition-colors tabular-nums cursor-pointer ${
                    presetAmount === amt
                      ? 'bg-[#2F5241] text-white border-[#2F5241]'
                      : 'bg-white text-[#1D2B24] border-[#D8D1C2] hover:bg-[#FAF8F4]'
                  }`}
                >
                  {formatBdt(amt, language)}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPresetAmount('other')}
                className={`px-4 py-2.5 rounded-xl text-sm font-semibold border transition-colors cursor-pointer ${
                  presetAmount === 'other'
                    ? 'bg-[#2F5241] text-white border-[#2F5241]'
                    : 'bg-white text-[#1D2B24] border-[#D8D1C2] hover:bg-[#FAF8F4]'
                }`}
              >
                {t.campaigns.otherAmount}
              </button>
            </div>

            {presetAmount === 'other' && (
              <div className="pt-1 max-w-xs">
                <label htmlFor="custom-camp-amount" className="sr-only">
                  Custom donation amount in BDT
                </label>
                <div className="relative">
                  <input
                    id="custom-camp-amount"
                    type="number"
                    min={zakatConfig.minDonationBdt}
                    value={customAmount}
                    onChange={(e) => setCustomAmount(e.target.value)}
                    className="w-full pl-4 pr-14 py-2.5 rounded-xl border border-[#D8D1C2] bg-white text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                    BDT
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-3 space-y-3">
            <label className="flex items-center gap-3 text-sm text-[#1D2B24] cursor-pointer">
              <input
                type="checkbox"
                checked={anonymous}
                onChange={(e) => setAnonymous(e.target.checked)}
                className="w-4 h-4 accent-[#2F5241]"
              />
              <span>{t.campaigns.donateAnonymously}</span>
            </label>
            <label className="flex items-center gap-3 text-sm text-[#1D2B24] cursor-pointer">
              <input
                type="checkbox"
                checked={repeatMonthly}
                onChange={(e) => setRepeatMonthly(e.target.checked)}
                className="w-4 h-4 accent-[#2F5241]"
              />
              <span>{t.campaigns.repeatMonthly}</span>
            </label>
          </div>

          <div className="lg:col-span-3 flex lg:justify-end">
            {isNonDonorAccount ? (
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  navigate('/login?redirect=/donate/campaigns');
                }}
                className="w-full lg:w-auto px-5 py-3.5 rounded-xl bg-white border border-[#D8D1C2] text-[#1D2B24] text-xs font-semibold hover:bg-[#FAF8F4] transition-colors cursor-pointer whitespace-nowrap"
              >
                {language === 'bn' ? 'দাতা অ্যাকাউন্টে দান করুন' : 'Switch to donor account'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleDonateNow}
                className="w-full lg:w-auto px-7 py-3.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] transition-colors cursor-pointer whitespace-nowrap"
              >
                {t.campaigns.donateNow}
              </button>
            )}
          </div>
        </div>

        <p className="text-xs text-[#55645C] pt-1">{t.campaigns.disclaimer}</p>
      </section>
    </div>
  );
}
