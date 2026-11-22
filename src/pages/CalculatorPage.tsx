import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Download, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { calculateZakat, GRAMS_PER_VORI_BD, gramsToVori, voriToGrams } from '../domain/zakat';
import { NisabBasis } from '../domain/types';
import { apiRequest, ApiError } from '../services/api';
import { formatBdShortScale, formatBdt, formatNumber } from '../i18n/formatters';

type WeightUnit = 'grams' | 'vori';

export function CalculatorPage() {
  const { user, language, t, zakatConfig, navigate, setLatestCalc, setGivingDraft, logout } = useApp();
  const isNonDonorAccount = Boolean(user && user.role !== 'donor');

  const [cash, setCash] = useState<string>('410000');
  const [weightUnit, setWeightUnit] = useState<WeightUnit>('grams');
  const [goldInput, setGoldInput] = useState<string>('0');
  const [silverInput, setSilverInput] = useState<string>('0');
  const [investments, setInvestments] = useState<string>('120000');
  const [businessAssets, setBusinessAssets] = useState<string>('0');
  const [debts, setDebts] = useState<string>('30000');
  const [selectedNisabBasis, setSelectedNisabBasis] = useState<NisabBasis>(zakatConfig.nisabBasis);
  const [heldFullLunarYear, setHeldFullLunarYear] = useState<boolean>(true);
  const [showNisabRef, setShowNisabRef] = useState<boolean>(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const effectiveConfig = useMemo(
    () => ({ ...zakatConfig, nisabBasis: selectedNisabBasis }),
    [zakatConfig, selectedNisabBasis],
  );

  const goldGrams = useMemo(() => {
    const val = Number(goldInput) || 0;
    return weightUnit === 'vori' ? voriToGrams(val) : val;
  }, [goldInput, weightUnit]);

  const silverGrams = useMemo(() => {
    const val = Number(silverInput) || 0;
    return weightUnit === 'vori' ? voriToGrams(val) : val;
  }, [silverInput, weightUnit]);

  const handleWeightUnitChange = (nextUnit: WeightUnit) => {
    if (nextUnit === weightUnit) return;
    const currentGold = Number(goldInput) || 0;
    const currentSilver = Number(silverInput) || 0;
    if (nextUnit === 'vori') {
      setGoldInput(currentGold > 0 ? String(gramsToVori(currentGold)) : '0');
      setSilverInput(currentSilver > 0 ? String(gramsToVori(currentSilver)) : '0');
    } else {
      setGoldInput(currentGold > 0 ? String(voriToGrams(currentGold)) : '0');
      setSilverInput(currentSilver > 0 ? String(voriToGrams(currentSilver)) : '0');
    }
    setWeightUnit(nextUnit);
  };

  const result = useMemo(() => {
    return calculateZakat(
      {
        cash: Number(cash) || 0,
        goldGrams,
        silverGrams,
        investments: Number(investments) || 0,
        businessAssets: Number(businessAssets) || 0,
        debts: Number(debts) || 0,
        heldFullLunarYear,
      },
      effectiveConfig,
    );
  }, [cash, goldGrams, silverGrams, investments, businessAssets, debts, heldFullLunarYear, effectiveConfig]);

  const nisabFillPercent =
    result.nisabThresholdBdt > 0
      ? Math.min(100, Math.round((result.netWealth / result.nisabThresholdBdt) * 100))
      : 0;

  const formatAmountWithScale = (value: number) => {
    const scale = formatBdShortScale(value, language);
    return scale ? `${formatBdt(value, language)} (${scale})` : formatBdt(value, language);
  };

  const handleSaveCalculation = async () => {
    setSaveMessage(null);
    setSaveError(null);
    if (!user) {
      navigate('/login?redirect=/calculator');
      return;
    }
    if (user.role !== 'donor') {
      setSaveError('Administrator and scholar accounts cannot save donor calculations.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/v1/donor/calculations', {
        method: 'POST',
        body: JSON.stringify({
          cash: Number(cash) || 0,
          goldGrams,
          silverGrams,
          investments: Number(investments) || 0,
          businessAssets: Number(businessAssets) || 0,
          debts: Number(debts) || 0,
          heldFullLunarYear,
        }),
      });
      setLatestCalc(result);
      setSaveMessage(t.calculator.savedSuccess);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Unable to save calculation.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadSummary = () => {
    const today = new Date().toISOString().slice(0, 10);
    const lines = [
      'MANOBSHETU — SMART ZAKAT CALCULATION SUMMARY',
      `Generated on: ${today}`,
      `Metal Rates Benchmark Updated: ${zakatConfig.metalPricesUpdatedAt || 'Configured by platform admin'}`,
      `Selected Nisab Basis: ${result.nisabBasis.toUpperCase()} (${formatBdt(result.nisabThresholdBdt, 'en')})`,
      '------------------------------------------------------------',
      `Cash & Bank Savings:       ${formatBdt(result.cash, 'en')}`,
      `Gold (${result.goldGrams} g):              ${formatBdt(result.goldValueBdt, 'en')}`,
      `Silver (${result.silverGrams} g):            ${formatBdt(result.silverValueBdt, 'en')}`,
      `Investments & Shares:      ${formatBdt(result.investments, 'en')}`,
      `Business Assets/Inventory: ${formatBdt(result.businessAssets, 'en')}`,
      `Total Eligible Wealth:     ${formatBdt(result.zakatableWealth, 'en')}`,
      `Immediate Debts Deducted: -${formatBdt(result.debts, 'en')}`,
      `Net Zakatable Wealth:      ${formatBdt(result.netWealth, 'en')}`,
      '------------------------------------------------------------',
      `Meets Nisab Threshold:     ${result.meetsNisab ? 'Yes' : 'No'}`,
      `Held Full Lunar Year:      ${result.heldFullLunarYear ? 'Yes' : 'No'}`,
      `ESTIMATED ZAKAT DUE (2.5%): ${formatBdt(result.zakatDue, 'en')}`,
      '------------------------------------------------------------',
      'Disclaimer: This summary is an estimation aid based on standard 2.5%',
      'calculation rules and configured Bangladesh BDT metal benchmarks.',
      'For complex business holdings, agricultural assets, or personal fiqh',
      'questions, please consult a qualified Islamic scholar.',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Manobshetu-Zakat-Summary-${today}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleContinueDonate = () => {
    setLatestCalc(result);
    if (result.isZakatDue && result.zakatDue > 0) {
      setGivingDraft({
        type: 'zakat',
        amountBdt: result.zakatDue,
        label: 'Calculated Zakat',
      });
      if (!user) {
        navigate('/login?redirect=/pay');
      } else {
        navigate('/pay');
      }
    } else {
      navigate('/donate/campaigns');
    }
  };

  const goldUnitLabel =
    weightUnit === 'vori'
      ? language === 'bn'
        ? 'স্বর্ণ (ভরি)'
        : 'Gold (Vori / Bhori)'
      : t.calculator.goldLabel;
  const silverUnitLabel =
    weightUnit === 'vori'
      ? language === 'bn'
        ? 'রূপা (ভরি)'
        : 'Silver (Vori / Bhori)'
      : t.calculator.silverLabel;

  const goldScaleHint = formatBdShortScale(result.goldValueBdt, language);
  const silverScaleHint = formatBdShortScale(result.silverValueBdt, language);
  const netWealthScale = formatBdShortScale(result.netWealth, language);
  const zakatDueScale = formatBdShortScale(result.zakatDue, language);
  const nisabScale = formatBdShortScale(result.nisabThresholdBdt, language);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#1D2B24]">{t.calculator.title}</h1>
          <p className="text-sm text-[#5C6B62] mt-1">{t.calculator.subtitle}</p>
        </div>
        {zakatConfig.metalPricesUpdatedAt && (
          <p className="text-xs font-medium text-[#43524A] bg-[#EAF0EC] border border-[#DCE5DE] px-3 py-1.5 rounded-lg tabular-nums">
            {language === 'bn'
              ? `ধাতু মূল্য হালনাগাদ: ${zakatConfig.metalPricesUpdatedAt}`
              : `Metal rates updated: ${zakatConfig.metalPricesUpdatedAt}`}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Input Form */}
        <div className="lg:col-span-7 bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-[#1D2B24]">{t.calculator.assetsTitle}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Nisab basis selector"
                className="inline-flex items-center p-1 rounded-xl bg-[#F3F0E8] border border-[#E6E2D8]"
              >
                <button
                  type="button"
                  onClick={() => setSelectedNisabBasis('silver')}
                  aria-pressed={selectedNisabBasis === 'silver'}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    selectedNisabBasis === 'silver'
                      ? 'bg-[#2F5241] text-white shadow-xs'
                      : 'text-[#55645C] hover:text-[#1D2B24]'
                  }`}
                >
                  {language === 'bn' ? 'রূপা নিসাব' : 'Silver Nisab'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedNisabBasis('gold')}
                  aria-pressed={selectedNisabBasis === 'gold'}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    selectedNisabBasis === 'gold'
                      ? 'bg-[#2F5241] text-white shadow-xs'
                      : 'text-[#55645C] hover:text-[#1D2B24]'
                  }`}
                >
                  {language === 'bn' ? 'স্বর্ণ নিসাব' : 'Gold Nisab'}
                </button>
              </div>

              <div
                role="group"
                aria-label="Gold and silver weight unit"
                className="inline-flex items-center p-1 rounded-xl bg-[#F3F0E8] border border-[#E6E2D8]"
              >
                <button
                  type="button"
                  onClick={() => handleWeightUnitChange('grams')}
                  aria-pressed={weightUnit === 'grams'}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    weightUnit === 'grams'
                      ? 'bg-white text-[#1D2B24] shadow-xs'
                      : 'text-[#55645C] hover:text-[#1D2B24]'
                  }`}
                >
                  {language === 'bn' ? 'গ্রাম' : 'Grams'}
                </button>
                <button
                  type="button"
                  onClick={() => handleWeightUnitChange('vori')}
                  aria-pressed={weightUnit === 'vori'}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    weightUnit === 'vori'
                      ? 'bg-white text-[#1D2B24] shadow-xs'
                      : 'text-[#55645C] hover:text-[#1D2B24]'
                  }`}
                >
                  {language === 'bn' ? 'ভরি (BD)' : 'Vori (BD)'}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label htmlFor="calc-cash" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                {t.calculator.cashLabel}
              </label>
              <div className="relative">
                <input
                  id="calc-cash"
                  type="number"
                  min={0}
                  value={cash}
                  onChange={(e) => setCash(e.target.value)}
                  className="w-full pl-4 pr-14 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                  BDT
                </span>
              </div>
              {Number(cash) > 0 && (
                <p className="mt-1 text-[11px] text-[#5C6B62] tabular-nums">
                  {formatAmountWithScale(Number(cash))}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="calc-gold" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                {goldUnitLabel}
              </label>
              <input
                id="calc-gold"
                type="number"
                min={0}
                step="0.1"
                value={goldInput}
                onChange={(e) => setGoldInput(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
              />
              {goldGrams > 0 && (
                <p className="mt-1 text-[11px] text-[#5C6B62] tabular-nums">
                  {weightUnit === 'vori'
                    ? `${formatNumber(goldGrams, language)} g · `
                    : ''}
                  {formatBdt(result.goldValueBdt, language)}
                  {goldScaleHint ? ` (${goldScaleHint})` : ''}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="calc-silver" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                {silverUnitLabel}
              </label>
              <input
                id="calc-silver"
                type="number"
                min={0}
                step="0.1"
                value={silverInput}
                onChange={(e) => setSilverInput(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
              />
              {silverGrams > 0 && (
                <p className="mt-1 text-[11px] text-[#5C6B62] tabular-nums">
                  {weightUnit === 'vori'
                    ? `${formatNumber(silverGrams, language)} g · `
                    : ''}
                  {formatBdt(result.silverValueBdt, language)}
                  {silverScaleHint ? ` (${silverScaleHint})` : ''}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="calc-investments" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                {t.calculator.investmentsLabel}
              </label>
              <div className="relative">
                <input
                  id="calc-investments"
                  type="number"
                  min={0}
                  value={investments}
                  onChange={(e) => setInvestments(e.target.value)}
                  className="w-full pl-4 pr-14 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                  BDT
                </span>
              </div>
              {Number(investments) > 0 && (
                <p className="mt-1 text-[11px] text-[#5C6B62] tabular-nums">
                  {formatAmountWithScale(Number(investments))}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="calc-business-assets" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                {language === 'bn'
                  ? 'ব্যবসায়িক পণ্য ও মজুদ (BDT)'
                  : 'Business inventory & tradable goods (BDT)'}
              </label>
              <div className="relative">
                <input
                  id="calc-business-assets"
                  type="number"
                  min={0}
                  value={businessAssets}
                  onChange={(e) => setBusinessAssets(e.target.value)}
                  className="w-full pl-4 pr-14 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                  BDT
                </span>
              </div>
              {Number(businessAssets) > 0 && (
                <p className="mt-1 text-[11px] text-[#5C6B62] tabular-nums">
                  {formatAmountWithScale(Number(businessAssets))}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="calc-debts" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                {t.calculator.debtsLabel}
              </label>
              <div className="relative">
                <input
                  id="calc-debts"
                  type="number"
                  min={0}
                  value={debts}
                  onChange={(e) => setDebts(e.target.value)}
                  className="w-full pl-4 pr-14 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#2F5241] bg-[#EAF0EC] px-2 py-0.5 rounded-md">
                  BDT
                </span>
              </div>
              {Number(debts) > 0 && (
                <p className="mt-1 text-[11px] text-[#5C6B62] tabular-nums">
                  {formatAmountWithScale(Number(debts))}
                </p>
              )}
            </div>
          </div>

          <label className="flex items-start gap-3 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={heldFullLunarYear}
              onChange={(e) => setHeldFullLunarYear(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[#2F5241]"
            />
            <span className="text-sm text-[#3C4B42]">{t.calculator.lunarYearLabel}</span>
          </label>

          <div className="pt-2 border-t border-[#EFECE4] space-y-3">
            <button
              type="button"
              onClick={() => setShowNisabRef((v) => !v)}
              aria-expanded={showNisabRef}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#EAF0EC] text-[#1D2B24] text-xs font-semibold hover:bg-[#DCE5DE] cursor-pointer"
            >
              <span>{t.calculator.nisabReferenceTitle}</span>
              {showNisabRef ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showNisabRef && (
              <div className="bg-[#FAF8F4] border border-[#E6E2D8] rounded-xl p-4 text-xs text-[#43524A] space-y-1.5 tabular-nums">
                <p>
                  Selected Nisab Basis (BD): <strong>{result.nisabBasis.toUpperCase()}</strong> ({formatAmountWithScale(result.nisabThresholdBdt)})
                </p>
                <p>
                  Gold Nisab: {gramsToVori(zakatConfig.goldNisabGrams)} Vori ({zakatConfig.goldNisabGrams}g) × {formatBdt(zakatConfig.goldPricePerGramBdt, language)}/g = {formatAmountWithScale(result.goldNisabThresholdBdt)}
                </p>
                <p>
                  Silver Nisab: {gramsToVori(zakatConfig.silverNisabGrams)} Vori ({zakatConfig.silverNisabGrams}g) × {formatBdt(zakatConfig.silverPricePerGramBdt, language)}/g = {formatAmountWithScale(result.silverNisabThresholdBdt)}
                </p>
                <p className="text-[#6B7971] pt-1">
                  BD Standard: 1 Vori (Bhori) = {GRAMS_PER_VORI_BD}g. Formula: Net wealth = Cash + Gold + Silver + Investments + Business Inventory − Immediate Debts; Zakat = 2.5% when Net wealth ≥ Nisab for 1 lunar year (Hawl).
                </p>
              </div>
            )}

            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FAF8F4] border border-[#EFECE4] text-xs text-[#5C6B62]">
              <ShieldCheck className="w-4 h-4 text-[#2F5241] shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                {language === 'bn'
                  ? 'এই হিসাবকটি প্রচলিত ২.৫% যাকাত ও নিসাব মানদণ্ডের ভিত্তিতে তৈরি। জটিল ব্যবসায়িক সম্পদ বা ব্যক্তিগত ফিকহ সংক্রান্ত প্রশ্নের জন্য যোগ্য আলেমের পরামর্শ নিন।'
                  : 'Estimation aid using decimal-safe 2.5% calculation rules and configured Bangladesh metal benchmarks. For complex commercial assets or personal fiqh rulings, please consult a qualified Islamic scholar.'}
              </p>
            </div>
          </div>
        </div>

        {/* Right Result Panel */}
        <div className="lg:col-span-5 bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-[#1D2B24]">{t.calculator.resultTitle}</h2>
            <button
              type="button"
              onClick={handleDownloadSummary}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#D4DFD7] text-xs font-semibold text-[#2F5241] hover:bg-[#FAF8F4] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{language === 'bn' ? 'সারসংক্ষেপ' : 'Summary'}</span>
            </button>
          </div>

          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#4D5D54]">{t.calculator.zakatableWealth}</span>
              <span className="font-bold text-[#1D2B24] tabular-nums text-right">
                {formatAmountWithScale(result.zakatableWealth)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#4D5D54]">{t.calculator.debtsDeducted}</span>
              <span className="font-semibold text-[#8C6429] tabular-nums text-right">
                − {formatAmountWithScale(result.debts)}
              </span>
            </div>
            <div className="border-t border-[#C8A96E]/55 pt-3 flex items-center justify-between gap-2">
              <span className="font-semibold text-[#1D2B24]">{t.calculator.netWealth}</span>
              <div className="text-right tabular-nums">
                <span className="text-lg font-bold text-[#1D2B24]">
                  {formatBdt(result.netWealth, language)}
                </span>
                {netWealthScale && (
                  <p className="text-[11px] font-semibold text-[#2F5241]">{netWealthScale}</p>
                )}
              </div>
            </div>
          </div>

          <div className="bg-[#2F5241] text-white rounded-2xl p-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-white/80">
              {t.calculator.estimatedZakat}
            </p>
            <p className="text-3xl sm:text-4xl font-bold mt-2 tabular-nums">
              {formatBdt(result.zakatDue, language)}
            </p>
            {zakatDueScale && (
              <p className="text-xs font-semibold text-[#C8A96E] mt-1 tabular-nums">
                ≈ {zakatDueScale}
              </p>
            )}
            <p className="text-xs text-white/80 mt-1.5">
              {result.isZakatDue ? t.calculator.rateCaption : t.calculator.notDueCaption}
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-[#1D2B24]">
              <span>
                {t.calculator.nisabCheckTitle} ({result.nisabBasis.toUpperCase()})
              </span>
              <span className="tabular-nums">
                {formatBdt(result.nisabThresholdBdt, language)}
                {nisabScale ? ` (${nisabScale})` : ''}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-white overflow-hidden border border-[#D4DFD7]">
              <div
                className={`h-full rounded-full transition-all ${
                  result.meetsNisab ? 'bg-[#5F7E6D]' : 'bg-[#C8A96E]'
                }`}
                style={{ width: `${nisabFillPercent}%` }}
              />
            </div>
            <p className="text-xs text-[#43524A]">
              {result.meetsNisab ? t.calculator.aboveNisab : t.calculator.belowNisab}
            </p>
            <p className="text-xs text-[#6B7971]">{t.calculator.lunarRequired}</p>
          </div>

          {saveMessage && (
            <div role="status" className="p-3 rounded-xl bg-white border border-[#C6D8CC] text-xs font-medium text-[#2F5241]">
              {saveMessage}
            </div>
          )}
          {saveError && (
            <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
              {saveError}
            </div>
          )}

          {isNonDonorAccount ? (
            <div className="bg-white border border-[#D4DFD7] rounded-xl p-4 space-y-3 text-xs text-[#43524A]">
              <p className="font-semibold text-[#1D2B24]">
                {language === 'bn'
                  ? 'প্রশাসক অ্যাকাউন্ট থেকে দান বা হিসাব সংরক্ষণ করা যাবে না।'
                  : 'Administrator accounts cannot save calculations or pay Zakat.'}
              </p>
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  navigate('/login?redirect=/calculator');
                }}
                className="w-full py-2.5 rounded-xl bg-[#2F5241] text-white font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
              >
                {language === 'bn' ? 'দাতা অ্যাকাউন্টে সাইন ইন করুন' : 'Switch to donor account'}
              </button>
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              <button
                type="button"
                onClick={handleContinueDonate}
                className="w-full py-3.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
              >
                {result.isZakatDue && result.zakatDue > 0
                  ? t.calculator.continueDonate
                  : t.calculator.offerGeneralDonation}
              </button>

              <button
                type="button"
                onClick={handleSaveCalculation}
                disabled={saving}
                className="w-full py-3 rounded-xl bg-white border border-[#D8D1C2] text-[#1D2B24] text-sm font-semibold hover:bg-[#F3EFE6] transition-colors cursor-pointer"
              >
                {user ? t.calculator.saveCalculation : t.calculator.signInToSave}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
