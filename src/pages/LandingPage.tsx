import { useEffect, useState } from 'react';
import { ArrowRight, Calculator, FileCheck2, Hospital, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest } from '../services/api';
import { formatCompactBdt, formatNumber } from '../i18n/formatters';
import { SafeImage } from '../components/SafeImage';

interface ImpactData {
  totalDonatedBdt: number;
  patientsHelped: number;
  partnerHospitals: number;
  verifiedCasesCount: number;
  totalVerifiedTransactions: number;
  refreshedAt: string;
}

export function LandingPage() {
  const { language, t, navigate } = useApp();
  const [impact, setImpact] = useState<ImpactData | null>(null);

  useEffect(() => {
    apiRequest<{ impact: ImpactData }>('/api/v1/public/impact')
      .then((res) => setImpact(res.impact))
      .catch(() => setImpact(null));
  }, []);

  const steps = [
    { num: '1', label: t.landing.step1 },
    { num: '2', label: t.landing.step2 },
    { num: '3', label: t.landing.step3 },
    { num: '4', label: t.landing.step4 },
  ];

  return (
    <div className="space-y-12">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch pt-1">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-6 py-2">
          <p className="text-xs font-semibold tracking-wider text-[#2F5241]">
            {t.landing.heroKicker}
          </p>
          <h1 className="text-[clamp(2.25rem,3.8vw,3.35rem)] font-bold tracking-[-0.025em] text-[#1D2B24] leading-[1.1]">
            {t.landing.heroTitle}
          </h1>
          <p className="text-base sm:text-lg text-[#4E5E55] max-w-xl leading-relaxed">
            {t.landing.heroSubtitle}
          </p>
          <div className="flex flex-wrap items-center gap-3.5 pt-1">
            <button
              type="button"
              onClick={() => navigate('/calculator')}
              className="px-6 py-3.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] shadow-sm transition-colors cursor-pointer whitespace-nowrap"
            >
              {t.landing.ctaCalculate}
            </button>
            <button
              type="button"
              onClick={() => navigate('/donate')}
              className="px-6 py-3.5 rounded-xl bg-white border border-[#D8D1C2] text-[#1D2B24] text-sm font-semibold hover:bg-[#F3EFE6] transition-colors cursor-pointer whitespace-nowrap"
            >
              {t.landing.ctaDonate}
            </button>
          </div>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => navigate('/assistant')}
              className="inline-flex items-center gap-2 text-sm font-semibold text-[#2F5241] hover:underline cursor-pointer"
            >
              <span>{t.landing.openAssistant}</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="relative rounded-2xl overflow-hidden border border-[#E6E2D8] bg-[#21352B] h-full min-h-[300px] lg:min-h-[370px] shadow-xs">
            <SafeImage
              src="/src/assets/images/hero_zakat_purpose_1794931513533.jpg"
              alt="Ledgers and coins representing structured, transparent Zakat stewardship"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent pointer-events-none" />
            <div className="absolute bottom-5 left-5 right-5 flex flex-col sm:flex-row sm:items-end justify-between gap-2 text-white">
              <div>
                <p className="text-xs font-medium text-white/80">{t.landing.heroKicker}</p>
                <p className="text-sm font-semibold text-white mt-0.5">{t.landing.statsCaption}</p>
              </div>
              <span className="text-xs font-medium text-white/90 tabular-nums">
                {impact
                  ? `${formatNumber(impact.totalVerifiedTransactions, language)} ${
                      language === 'bn' ? 'টি যাচাইকৃত লেনদেন' : 'verified records'
                    }`
                  : ''}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Impact Metrics Strip (Derived from live recorded DB transactions per BR-18) */}
      <section aria-label="Recorded platform impact" className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="surface-card rounded-2xl p-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#5C6B62]">{t.landing.statDonated}</p>
            <p className="text-2xl sm:text-3xl font-bold text-[#1D2B24] tabular-nums mt-1.5 tracking-tight">
              {impact ? formatCompactBdt(impact.totalDonatedBdt, language) : '—'}
            </p>
            <p className="text-xs text-[#6B7A72] mt-1">{t.landing.statDonatedSub}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#EAF0EC] text-[#2F5241] flex items-center justify-center shrink-0">
            <Calculator className="w-5 h-5" aria-hidden="true" />
          </div>
        </div>

        <div className="surface-card rounded-2xl p-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#5C6B62]">{t.landing.statPatients}</p>
            <p className="text-2xl sm:text-3xl font-bold text-[#1D2B24] tabular-nums mt-1.5 tracking-tight">
              {impact ? formatNumber(impact.patientsHelped, language) : '—'}
            </p>
            <p className="text-xs text-[#6B7A72] mt-1">{t.landing.statPatientsSub}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#EAF0EC] text-[#2F5241] flex items-center justify-center shrink-0">
            <FileCheck2 className="w-5 h-5" aria-hidden="true" />
          </div>
        </div>

        <div className="surface-card rounded-2xl p-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#5C6B62]">{t.landing.statHospitals}</p>
            <p className="text-2xl sm:text-3xl font-bold text-[#1D2B24] tabular-nums mt-1.5 tracking-tight">
              {impact ? formatNumber(impact.partnerHospitals, language) : '—'}
            </p>
            <p className="text-xs text-[#6B7A72] mt-1">{t.landing.statHospitalsSub}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#EAF0EC] text-[#2F5241] flex items-center justify-center shrink-0">
            <Hospital className="w-5 h-5" aria-hidden="true" />
          </div>
        </div>
      </section>

      {/* Feature Highlights */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <button
          type="button"
          onClick={() => navigate('/calculator')}
          className="group text-left surface-card rounded-2xl p-6 hover:border-[#2F5241]/45 transition-colors flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="font-mono text-xs font-semibold text-[#2F5241] tabular-nums">
              {t.landing.feat1Num}
            </span>
            <ArrowRight
              className="w-4 h-4 text-[#6B7A72] group-hover:text-[#2F5241] transition-colors"
              aria-hidden="true"
            />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#1D2B24]">{t.landing.feat1Title}</h2>
            <p className="text-sm text-[#55645C] mt-1.5 leading-relaxed">{t.landing.feat1Desc}</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/cases')}
          className="group text-left surface-card rounded-2xl p-6 hover:border-[#2F5241]/45 transition-colors flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="font-mono text-xs font-semibold text-[#2F5241] tabular-nums">
              {t.landing.feat2Num}
            </span>
            <ArrowRight
              className="w-4 h-4 text-[#6B7A72] group-hover:text-[#2F5241] transition-colors"
              aria-hidden="true"
            />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#1D2B24]">{t.landing.feat2Title}</h2>
            <p className="text-sm text-[#55645C] mt-1.5 leading-relaxed">{t.landing.feat2Desc}</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/history')}
          className="group text-left surface-card rounded-2xl p-6 hover:border-[#2F5241]/45 transition-colors flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="font-mono text-xs font-semibold text-[#2F5241] tabular-nums">
              {t.landing.feat3Num}
            </span>
            <ArrowRight
              className="w-4 h-4 text-[#6B7A72] group-hover:text-[#2F5241] transition-colors"
              aria-hidden="true"
            />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#1D2B24]">{t.landing.feat3Title}</h2>
            <p className="text-sm text-[#55645C] mt-1.5 leading-relaxed">{t.landing.feat3Desc}</p>
          </div>
        </button>
      </section>

      {/* How It Works Flow */}
      <section className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 sm:p-8">
        <h2 className="text-lg font-semibold text-[#1D2B24] mb-6">{t.landing.flowHeading}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {steps.map((step, index) => (
            <div key={step.num} className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-lg bg-[#2F5241] text-white text-sm font-semibold flex items-center justify-center shrink-0 tabular-nums">
                {language === 'bn' ? ['১', '২', '৩', '৪'][index] : step.num}
              </span>
              <span className="text-sm font-semibold text-[#1D2B24]">{step.label}</span>
              {index < steps.length - 1 && (
                <div className="hidden lg:block flex-1 h-px bg-[#C8A96E]/60 ml-2" aria-hidden="true" />
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Institutional Stewardship & Safeguards */}
      <section className="surface-card rounded-2xl overflow-hidden">
        <div className="px-6 sm:px-8 py-6 border-b border-[#EFECE4] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-[#1D2B24]">{t.landing.safeguardsHeading}</h2>
            <p className="text-sm text-[#5C6B62] mt-1">{t.landing.safeguardsSub}</p>
          </div>
          <ShieldCheck className="w-5 h-5 text-[#2F5241] shrink-0 hidden sm:block" aria-hidden="true" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#EFECE4]">
          <div className="p-6 sm:p-7 space-y-2">
            <h3 className="text-sm font-semibold text-[#1D2B24]">{t.landing.safeguard1Title}</h3>
            <p className="text-xs sm:text-sm text-[#55645C] leading-relaxed">
              {t.landing.safeguard1Desc}
            </p>
          </div>
          <div className="p-6 sm:p-7 space-y-2">
            <h3 className="text-sm font-semibold text-[#1D2B24]">{t.landing.safeguard2Title}</h3>
            <p className="text-xs sm:text-sm text-[#55645C] leading-relaxed">
              {t.landing.safeguard2Desc}
            </p>
          </div>
          <div className="p-6 sm:p-7 space-y-2">
            <h3 className="text-sm font-semibold text-[#1D2B24]">{t.landing.safeguard3Title}</h3>
            <p className="text-xs sm:text-sm text-[#55645C] leading-relaxed">
              {t.landing.safeguard3Desc}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
