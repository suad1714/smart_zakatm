import { useEffect, useState } from 'react';
import { ArrowRight, Calculator, ChevronLeft, ChevronRight, Droplets, ShieldCheck, Users } from 'lucide-react';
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
  approvedVolunteers?: number;
  openOpportunities?: number;
  verifiedBloodDonors?: number;
  activeBloodRequests?: number;
  refreshedAt: string;
}

export function LandingPage() {
  const { language, t, navigate } = useApp();
  const [impact, setImpact] = useState<ImpactData | null>(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [carouselPaused, setCarouselPaused] = useState(false);

  const heroSlides = [
    {
      id: 'zakat',
      shortLabel: language === 'bn' ? 'যাকাত ও দান' : 'Zakat & Donations',
      kicker: language === 'bn' ? '০১ · যাকাত ও দান' : '01 · Zakat & Donations',
      caption:
        language === 'bn'
          ? 'স্বচ্ছ যাকাত হিসাব ও হাসপাতাল-যাচাইকৃত চিকিৎসা সহায়তা'
          : 'Transparent Zakat calculation & hospital-verified aid',
      src: '/src/assets/images/zakat_taka_bangladesh_1795115087262.jpg',
      alt: 'Bangladeshi Taka banknotes placed into a wooden Zakat and Sadaqah fund box beside a ledger and tasbih',
      path: '/donate',
    },
    {
      id: 'volunteer',
      shortLabel: language === 'bn' ? 'স্বেচ্ছাসেবক' : 'Volunteer',
      kicker: language === 'bn' ? '০২ · স্বেচ্ছাসেবক ব্যবস্থাপনা' : '02 · Volunteer Management',
      caption:
        language === 'bn'
          ? 'সারাদেশে সংগঠিত স্বেচ্ছাসেবক কার্যক্রম ও দায়িত্ব সমন্বয়'
          : 'Organized field volunteers & community relief across Bangladesh',
      src: '/src/assets/images/pillar_volunteer_bangladesh_1795112316531.jpg',
      alt: 'Bangladeshi volunteers smiling while packing community relief boxes together',
      path: '/volunteers',
    },
    {
      id: 'blood',
      shortLabel: language === 'bn' ? 'রক্তদান' : 'Blood Network',
      kicker: language === 'bn' ? '০৩ · রক্তদান নেটওয়ার্ক' : '03 · Blood Donation Network',
      caption:
        language === 'bn'
          ? 'গোপনীয়তা-সুরক্ষিত রক্তদাতা অনুসন্ধান ও জরুরি রক্ত সমন্বয়'
          : 'Privacy-safe, consent-based blood donor search & request coordination',
      src: '/src/assets/images/pillar_blood_bangladesh_1795112268633.jpg',
      alt: 'Bangladeshi blood donor smiling safely at a modern local hospital clinic',
      path: '/blood',
    },
  ];

  useEffect(() => {
    apiRequest<{ impact: ImpactData }>('/api/v1/public/impact')
      .then((res) => setImpact(res.impact))
      .catch(() => setImpact(null));
  }, []);

  useEffect(() => {
    if (carouselPaused) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % 3);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [carouselPaused]);

  const steps = [
    {
      num: '1',
      label: t.landing.step1,
      sub: language === 'bn' ? 'যাকাত, স্বেচ্ছাসেবা বা রক্তদান' : 'Zakat, Volunteer, or Blood',
    },
    {
      num: '2',
      label: t.landing.step2,
      sub: language === 'bn' ? 'নিসাব, দায়িত্ব বা রক্তের গ্রুপ যাচাই' : 'Nisab, team role, or blood match',
    },
    {
      num: '3',
      label: t.landing.step3,
      sub: language === 'bn' ? 'নিরাপদ পেমেন্ট, উপস্থিতি বা রক্তদান' : 'Pay securely, check in, or respond',
    },
    {
      num: '4',
      label: t.landing.step4,
      sub: language === 'bn' ? 'PDF রসিদ, ঘণ্টা ও রক্তদানের রেকর্ড' : 'PDF receipts, hours & donor record',
    },
  ];

  return (
    <div className="space-y-12">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch pt-1">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-5 py-2">
          <p className="text-[11px] sm:text-xs font-semibold tracking-[0.16em] uppercase text-[#2F5241]">
            {language === 'bn'
              ? 'মানবসেতু · মানুষের জন্য, মানুষের পাশে — মানবতার সেতুবন্ধন'
              : "মানবসেতু · Bangladesh's Bridge of Humanity"}
          </p>
          <h1 className="font-display text-[clamp(2.3rem,3.8vw,3.4rem)] font-bold tracking-[-0.02em] text-[#1D2B24] leading-[1.12]">
            {language === 'bn'
              ? 'একটি দান। একটি হাত। একটি প্রাণ রক্ষার অঙ্গীকার।'
              : 'Every taka heals. Every hand lifts. Every drop saves.'}
          </h1>
          <p className="text-[15px] sm:text-[17px] font-normal text-[#4B5B52] max-w-xl leading-[1.68]">
            {language === 'bn'
              ? 'স্বচ্ছ যাকাত ও চিকিৎসা সহায়তা থেকে শুরু করে সংগঠিত স্বেচ্ছাসেবা ও জরুরি রক্তদান—দেশের মানুষের প্রয়োজনে পাশে দাঁড়ান এক বিশ্বস্ত প্ল্যাটফর্মে।'
              : 'From verified Zakat and hospital relief to community volunteers and urgent blood donors—stand where Bangladesh needs you most, all in one trusted place.'}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => navigate('/calculator')}
              className="px-6 py-3.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] shadow-sm transition-colors cursor-pointer whitespace-nowrap"
            >
              {t.landing.ctaCalculate}
            </button>
            <button
              type="button"
              onClick={() => navigate('/volunteers')}
              className="px-5 py-3.5 rounded-xl bg-white border border-[#D8D1C2] text-[#1D2B24] text-sm font-semibold hover:bg-[#F3EFE6] transition-colors cursor-pointer whitespace-nowrap"
            >
              {language === 'bn' ? 'স্বেচ্ছাসেবক কার্যক্রম' : 'Find opportunities'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/blood')}
              className="px-5 py-3.5 rounded-xl bg-white border border-[#D8D1C2] text-[#1D2B24] text-sm font-semibold hover:bg-[#F3EFE6] transition-colors cursor-pointer whitespace-nowrap"
            >
              {language === 'bn' ? 'রক্তদাতা খুঁজুন' : 'Find blood donors'}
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
          <div
            className="relative rounded-2xl overflow-hidden border border-[#E6E2D8] bg-[#21352B] h-full min-h-[340px] sm:min-h-[360px] lg:min-h-[390px] shadow-xs group"
            onMouseEnter={() => setCarouselPaused(true)}
            onMouseLeave={() => setCarouselPaused(false)}
            onFocus={() => setCarouselPaused(true)}
            onBlur={() => setCarouselPaused(false)}
            aria-roledescription="carousel"
            aria-label={
              language === 'bn'
                ? 'মানবসেতুর তিনটি মূল সেবা — যাকাত, স্বেচ্ছাসেবা ও রক্তদান'
                : 'Manobshetu three main services: Zakat, Volunteer Management, and Blood Donation Network'
            }
          >
            {heroSlides.map((slide, idx) => (
              <div
                key={slide.id}
                aria-hidden={idx !== activeSlide}
                className={`absolute inset-0 transition-opacity duration-700 ease-in-out ${
                  idx === activeSlide ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
                }`}
              >
                <SafeImage
                  src={slide.src}
                  alt={slide.alt}
                  className="w-full h-full object-cover object-center"
                />
              </div>
            ))}

            <div className="absolute inset-0 z-20 bg-gradient-to-t from-black/80 via-black/25 to-black/15 pointer-events-none" />

            {/* Top slide switcher tabs (Zakat · Volunteer · Blood) */}
            <div className="absolute top-3 left-3 right-3 sm:top-4 sm:left-4 sm:right-4 z-30 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
              <div
                role="tablist"
                aria-label="Hero feature slides"
                className="inline-flex max-w-full items-center gap-0.5 sm:gap-1 rounded-xl bg-black/45 backdrop-blur-md p-1 border border-white/15 overflow-x-auto"
              >
                {heroSlides.map((slide, idx) => (
                  <button
                    key={slide.id}
                    type="button"
                    role="tab"
                    aria-selected={idx === activeSlide}
                    onClick={() => setActiveSlide(idx)}
                    className={`px-2 sm:px-2.5 py-1 rounded-lg text-[10.5px] sm:text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      idx === activeSlide
                        ? 'bg-white text-[#1D2B24] shadow-xs'
                        : 'text-white/85 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {slide.shortLabel}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveSlide((prev) => (prev + 2) % 3)}
                  aria-label="Previous slide"
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSlide((prev) => (prev + 1) % 3)}
                  aria-label="Next slide"
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Bottom dynamic topic caption + action */}
            <div className="absolute bottom-3.5 left-3.5 right-3.5 sm:bottom-5 sm:left-5 sm:right-5 z-30 flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 sm:gap-3 text-white">
              <div>
                <p className="text-xs font-semibold text-[#D8E8DC] tracking-wide">
                  {heroSlides[activeSlide].kicker}
                </p>
                <p className="text-sm sm:text-base font-semibold text-white mt-0.5 leading-snug">
                  {heroSlides[activeSlide].caption}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate(heroSlides[activeSlide].path)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 backdrop-blur-md border border-white/25 text-xs font-semibold text-white whitespace-nowrap self-start sm:self-end cursor-pointer transition-colors"
              >
                <span>
                  {language === 'bn' ? 'বিস্তারিত দেখুন' : 'Explore'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 3 Core Platform Services on the Same Page (Zakat & Donations, Volunteer Management, Blood Donation Network) */}
      <section aria-label="Three platform services" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2F5241]">
              {language === 'bn' ? 'একই প্ল্যাটফর্মে তিনটি সেবা' : 'Three independent services in one platform'}
            </p>
            <h2 className="text-2xl font-bold text-[#1D2B24] mt-1">
              {language === 'bn'
                ? 'যাকাত ও দান, স্বেচ্ছাসেবা এবং রক্তদান নেটওয়ার্ক'
                : 'Zakat & donations, volunteer management & blood network'}
            </h2>
          </div>
          <p className="text-xs text-[#5C6B62]">
            {language === 'bn'
              ? 'একটি অ্যাকাউন্টেই তিনটি সেবা পরিচালনা করুন।'
              : 'Explore all three services seamlessly with a single account.'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* 01 Zakat & donations */}
          <article className="surface-card rounded-2xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] w-full overflow-hidden bg-[#EAF0EC] border-b border-[#E6E2D8]">
              <SafeImage
                src="/src/assets/images/zakat_taka_bangladesh_1795115087262.jpg"
                alt="Bangladeshi Taka banknotes placed into a wooden Zakat and Sadaqah fund box beside a ledger and tasbih"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-6 flex-1 flex flex-col justify-between gap-5">
              <div className="space-y-2">
                <h3 className="text-lg font-bold text-[#1D2B24] flex items-baseline gap-2.5">
                  <span className="font-mono text-sm font-bold text-[#2F5241]">
                    {language === 'bn' ? '০১' : '01'}
                  </span>
                  <span>{language === 'bn' ? 'যাকাত ও দান' : 'Zakat & donations'}</span>
                </h3>
                <p className="text-sm text-[#55645C] leading-relaxed">
                  {language === 'bn'
                    ? 'যাকাত হিসাব করুন, নিরাপদে দান করুন এবং প্রভাব দেখুন। যাচাইকৃত রোগী ও ক্যাম্পেইনে সহায়তা করুন।'
                    : 'Calculate, give and track your impact. Support verified campaigns and hospital patients.'}
                </p>
              </div>
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => navigate('/donate')}
                  className="px-4 py-2.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
                >
                  {language === 'bn' ? 'হিসাব / দান করুন' : 'Calculate / donate'}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/calculator')}
                  className="px-3 py-2.5 rounded-xl border border-[#DDD8CC] text-xs font-semibold text-[#1D2B24] hover:bg-[#F7F5F0] transition-colors cursor-pointer"
                >
                  {language === 'bn' ? 'ক্যালকুলেটর' : 'Calculator'}
                </button>
              </div>
            </div>
          </article>

          {/* 02 Volunteer management */}
          <article className="surface-card rounded-2xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] w-full overflow-hidden bg-[#EAF0EC] border-b border-[#E6E2D8]">
              <SafeImage
                src="/src/assets/images/pillar_volunteer_bangladesh_1795112316531.jpg"
                alt="Bangladeshi volunteers smiling while packing community relief boxes together"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-6 flex-1 flex flex-col justify-between gap-5">
              <div className="space-y-2">
                <h3 className="text-lg font-bold text-[#1D2B24] flex items-baseline gap-2.5">
                  <span className="font-mono text-sm font-bold text-[#2F5241]">
                    {language === 'bn' ? '০২' : '02'}
                  </span>
                  <span>{language === 'bn' ? 'স্বেচ্ছাসেবক ব্যবস্থাপনা' : 'Volunteer management'}</span>
                </h3>
                <p className="text-sm text-[#55645C] leading-relaxed">
                  {language === 'bn'
                    ? 'আপনার দক্ষতা অনুযায়ী সুযোগ খুঁজুন। আবেদন করুন, দায়িত্বে যুক্ত হোন এবং অংশগ্রহণ ও ঘণ্টা নথিভুক্ত করুন।'
                    : 'Find opportunities that suit your skills. Apply, join tasks and record participation.'}
                </p>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => navigate('/volunteers')}
                  className="px-4 py-2.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
                >
                  {language === 'bn' ? 'সুযোগ দেখুন' : 'Find opportunities'}
                </button>
              </div>
            </div>
          </article>

          {/* 03 Blood donation network */}
          <article className="surface-card rounded-2xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] w-full overflow-hidden bg-[#EAF0EC] border-b border-[#E6E2D8]">
              <SafeImage
                src="/src/assets/images/pillar_blood_bangladesh_1795112268633.jpg"
                alt="Bangladeshi blood donor smiling while donating blood at a local hospital clinic"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-6 flex-1 flex flex-col justify-between gap-5">
              <div className="space-y-2">
                <h3 className="text-lg font-bold text-[#1D2B24] flex items-baseline gap-2.5">
                  <span className="font-mono text-sm font-bold text-[#2F5241]">
                    {language === 'bn' ? '০৩' : '03'}
                  </span>
                  <span>{language === 'bn' ? 'রক্তদান নেটওয়ার্ক' : 'Blood donation network'}</span>
                </h3>
                <p className="text-sm text-[#55645C] leading-relaxed">
                  {language === 'bn'
                    ? 'রক্তের গ্রুপ ও এলাকা অনুযায়ী খুঁজুন। রক্তদাতা হিসেবে নিবন্ধন করুন অথবা জরুরি রক্তের অনুরোধ পাঠান।'
                    : 'Search by blood group and location. Register as a donor or request blood safely.'}
                </p>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => navigate('/blood')}
                  className="px-4 py-2.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
                >
                  {language === 'bn' ? 'রক্তদাতা খুঁজুন' : 'Find blood donors'}
                </button>
              </div>
            </div>
          </article>
        </div>
      </section>

      {/* Impact Metrics Strip (Equally representing Zakat, Volunteers, and Blood Network) */}
      <section aria-label="Recorded platform impact" className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <button
          type="button"
          onClick={() => navigate('/donate')}
          className="surface-card rounded-2xl p-6 flex items-start justify-between gap-4 text-left hover:border-[#2F5241]/45 transition-colors cursor-pointer"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2F5241]">{t.landing.statDonated}</p>
            <p className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2B24] tabular-nums mt-1.5 tracking-tight">
              {impact ? formatCompactBdt(impact.totalDonatedBdt, language) : '—'}
            </p>
            <p className="text-xs text-[#6B7A72] mt-1">
              {impact
                ? language === 'bn'
                  ? `${formatNumber(impact.patientsHelped, language)} জন রোগী সহায়তা · ${formatNumber(impact.partnerHospitals, language)}টি অংশীদার হাসপাতাল`
                  : `${formatNumber(impact.patientsHelped, language)} patients helped · ${formatNumber(impact.partnerHospitals, language)} partner hospitals`
                : t.landing.statDonatedSub}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#EAF0EC] text-[#2F5241] flex items-center justify-center shrink-0">
            <Calculator className="w-5 h-5" aria-hidden="true" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/volunteers')}
          className="surface-card rounded-2xl p-6 flex items-start justify-between gap-4 text-left hover:border-[#2F5241]/45 transition-colors cursor-pointer"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2F5241]">{t.landing.statPatients}</p>
            <p className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2B24] tabular-nums mt-1.5 tracking-tight">
              {impact && typeof impact.approvedVolunteers === 'number'
                ? formatNumber(impact.approvedVolunteers, language)
                : '—'}
            </p>
            <p className="text-xs text-[#6B7A72] mt-1">
              {impact && typeof impact.openOpportunities === 'number'
                ? language === 'bn'
                  ? `${formatNumber(impact.openOpportunities, language)}টি চলমান স্বেচ্ছাসেবক কার্যক্রমে সক্রিয়`
                  : `Active across ${formatNumber(impact.openOpportunities, language)} published community drives`
                : t.landing.statPatientsSub}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#EAF0EC] text-[#2F5241] flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" aria-hidden="true" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/blood')}
          className="surface-card rounded-2xl p-6 flex items-start justify-between gap-4 text-left hover:border-[#2F5241]/45 transition-colors cursor-pointer"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2F5241]">{t.landing.statHospitals}</p>
            <p className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2B24] tabular-nums mt-1.5 tracking-tight">
              {impact && typeof impact.verifiedBloodDonors === 'number'
                ? formatNumber(impact.verifiedBloodDonors, language)
                : '—'}
            </p>
            <p className="text-xs text-[#6B7A72] mt-1">
              {impact && typeof impact.activeBloodRequests === 'number' && impact.activeBloodRequests > 0
                ? language === 'bn'
                  ? `${formatNumber(impact.activeBloodRequests, language)}টি জরুরি রক্তের অনুরোধে সাড়া দিতে প্রস্তুত`
                  : `Ready for ${formatNumber(impact.activeBloodRequests, language)} active hospital blood ${impact.activeBloodRequests === 1 ? 'request' : 'requests'}`
                : t.landing.statHospitalsSub}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#FBECEB] text-[#9E2A2B] flex items-center justify-center shrink-0">
            <Droplets className="w-5 h-5" aria-hidden="true" />
          </div>
        </button>
      </section>

      {/* Feature Highlights (1 per core service: Zakat, Volunteer Management, Blood Donation) */}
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
            <h2 className="font-display text-lg font-semibold text-[#1D2B24]">{t.landing.feat1Title}</h2>
            <p className="text-sm text-[#55645C] mt-1.5 leading-relaxed">{t.landing.feat1Desc}</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/volunteers')}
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
            <h2 className="font-display text-lg font-semibold text-[#1D2B24]">{t.landing.feat2Title}</h2>
            <p className="text-sm text-[#55645C] mt-1.5 leading-relaxed">{t.landing.feat2Desc}</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/blood')}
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
            <h2 className="font-display text-lg font-semibold text-[#1D2B24]">{t.landing.feat3Title}</h2>
            <p className="text-sm text-[#55645C] mt-1.5 leading-relaxed">{t.landing.feat3Desc}</p>
          </div>
        </button>
      </section>

      {/* How It Works Flow (Unified across Zakat, Volunteering & Blood Aid) */}
      <section className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 sm:p-8">
        <h2 className="font-display text-xl font-semibold text-[#1D2B24] mb-6">{t.landing.flowHeading}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {steps.map((step, index) => (
            <div key={step.num} className="flex items-start gap-3">
              <span className="w-8 h-8 rounded-lg bg-[#2F5241] text-white text-sm font-semibold flex items-center justify-center shrink-0 tabular-nums mt-0.5">
                {language === 'bn' ? ['১', '২', '৩', '৪'][index] : step.num}
              </span>
              <div className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-[#1D2B24] leading-snug">{step.label}</span>
                <span className="block text-xs text-[#4E5E55] mt-1 leading-relaxed">{step.sub}</span>
              </div>
              {index < steps.length - 1 && (
                <div className="hidden lg:block w-5 h-px bg-[#C8A96E]/70 mt-4 shrink-0" aria-hidden="true" />
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Institutional Stewardship & Safeguards (1 pillar each for Zakat, Volunteers, Blood) */}
      <section className="surface-card rounded-2xl overflow-hidden">
        <div className="px-6 sm:px-8 py-6 border-b border-[#EFECE4] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1D2B24]">{t.landing.safeguardsHeading}</h2>
            <p className="text-sm text-[#5C6B62] mt-1">{t.landing.safeguardsSub}</p>
          </div>
          <ShieldCheck className="w-5 h-5 text-[#2F5241] shrink-0 hidden sm:block" aria-hidden="true" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#EFECE4]">
          <div className="p-6 sm:p-7 space-y-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2F5241]">
              {language === 'bn' ? 'যাকাত ও দান' : 'Zakat & Donations'}
            </p>
            <h3 className="text-sm font-semibold text-[#1D2B24]">{t.landing.safeguard1Title}</h3>
            <p className="text-xs sm:text-sm text-[#55645C] leading-relaxed">
              {t.landing.safeguard1Desc}
            </p>
          </div>
          <div className="p-6 sm:p-7 space-y-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2F5241]">
              {language === 'bn' ? 'স্বেচ্ছাসেবক ব্যবস্থাপনা' : 'Volunteer Management'}
            </p>
            <h3 className="text-sm font-semibold text-[#1D2B24]">{t.landing.safeguard2Title}</h3>
            <p className="text-xs sm:text-sm text-[#55645C] leading-relaxed">
              {t.landing.safeguard2Desc}
            </p>
          </div>
          <div className="p-6 sm:p-7 space-y-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#9E2A2B]">
              {language === 'bn' ? 'রক্তদান নেটওয়ার্ক' : 'Blood Donation Network'}
            </p>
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
