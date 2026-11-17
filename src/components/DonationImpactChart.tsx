import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Donation, LanguageCode } from '../domain/types';
import { buildDonationImpactSeries } from '../domain/transactions';
import { formatBdt, formatCompactBdt, formatNumber } from '../i18n/formatters';
import { TranslationDict } from '../i18n/translations';

interface DonationImpactChartProps {
  donations: Donation[];
  language: LanguageCode;
  t: TranslationDict;
  onActionNavigate: (path: string) => void;
}

type ImpactMode = 'period' | 'cumulative';

interface CustomTooltipPayloadItem {
  dataKey?: string;
  value?: number;
  payload?: {
    label: string;
    zakatDistributedBdt: number;
    sadaqahDistributedBdt: number;
    livesAffected: number;
    cumulativeZakatBdt: number;
    cumulativeLivesAffected: number;
  };
}

export function DonationImpactChart({
  donations,
  language,
  t,
  onActionNavigate,
}: DonationImpactChartProps) {
  const [mode, setMode] = useState<ImpactMode>('period');

  const { series, summary } = useMemo(
    () => buildDonationImpactSeries(donations, language),
    [donations, language],
  );

  const zakatKey = mode === 'period' ? 'zakatDistributedBdt' : 'cumulativeZakatBdt';
  const livesKey = mode === 'period' ? 'livesAffected' : 'cumulativeLivesAffected';

  return (
    <section
      aria-labelledby="donation-impact-heading"
      className="surface-card rounded-2xl overflow-hidden"
    >
      {/* Header + Segmented View Toggle */}
      <div className="px-6 py-5 border-b border-[#EFECE4] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 id="donation-impact-heading" className="text-base font-semibold text-[#1D2B24]">
            {t.dashboard.impactTitle}
          </h2>
          <p className="text-xs text-[#5C6B62] mt-1">{t.dashboard.impactSubtitle}</p>
        </div>

        <div
          role="group"
          aria-label="Chart view mode"
          className="inline-flex items-center p-1 rounded-xl bg-[#F3F0E8] border border-[#E6E2D8] self-start sm:self-auto shrink-0"
        >
          <button
            type="button"
            onClick={() => setMode('period')}
            aria-pressed={mode === 'period'}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'period'
                ? 'bg-white text-[#1D2B24] shadow-xs'
                : 'text-[#55645C] hover:text-[#1D2B24]'
            }`}
          >
            {t.dashboard.impactViewPeriod}
          </button>
          <button
            type="button"
            onClick={() => setMode('cumulative')}
            aria-pressed={mode === 'cumulative'}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'cumulative'
                ? 'bg-white text-[#1D2B24] shadow-xs'
                : 'text-[#55645C] hover:text-[#1D2B24]'
            }`}
          >
            {t.dashboard.impactViewCumulative}
          </button>
        </div>
      </div>

      {/* Summary Strip (No nested cards, hairline dividers) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#EFECE4] bg-[#FAF8F4]/60 border-b border-[#EFECE4]">
        <div className="px-6 py-4">
          <p className="text-xs text-[#5C6B62]">{t.dashboard.impactZakatDistributed}</p>
          <p className="text-xl font-bold text-[#2F5241] mt-1 tabular-nums">
            {formatBdt(summary.totalZakatDistributedBdt, language)}
          </p>
        </div>
        <div className="px-6 py-4">
          <p className="text-xs text-[#5C6B62]">{t.dashboard.impactLivesAffected}</p>
          <p className="text-xl font-bold text-[#1D2B24] mt-1 tabular-nums">
            {formatNumber(summary.totalLivesAffected, language)}
          </p>
        </div>
        <div className="px-6 py-4">
          <p className="text-xs text-[#5C6B62]">{t.dashboard.impactSadaqahNote}</p>
          <p className="text-xl font-bold text-[#55645C] mt-1 tabular-nums">
            {formatBdt(summary.totalSadaqahDistributedBdt, language)}
          </p>
        </div>
      </div>

      {/* Recharts Visualization or Empty State */}
      <div className="p-5 sm:p-6">
        {series.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-sm font-semibold text-[#1D2B24]">{t.dashboard.impactEmptyTitle}</p>
            <p className="text-xs text-[#5C6B62] max-w-md mx-auto leading-relaxed">
              {t.dashboard.impactEmptyDesc}
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => onActionNavigate('/calculator')}
                className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
              >
                {t.dashboard.impactEmptyCta}
              </button>
            </div>
          </div>
        ) : (
          <div className="w-full h-[290px]" data-testid="donation-impact-chart">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={series}
                margin={{ top: 12, right: 16, left: 4, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E6E2D8" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#55645C', fontSize: 12 }}
                  axisLine={{ stroke: '#E6E2D8' }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="zakat"
                  orientation="left"
                  tickFormatter={(val: number) => formatCompactBdt(val, language)}
                  tick={{ fill: '#2F5241', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={98}
                />
                <YAxis
                  yAxisId="lives"
                  orientation="right"
                  allowDecimals={false}
                  tickFormatter={(val: number) => formatNumber(val, language)}
                  tick={{ fill: '#8C6429', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                />
                <Tooltip
                  cursor={{ fill: '#EAF0EC', opacity: 0.45 }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const row = (payload[0] as CustomTooltipPayloadItem).payload;
                    if (!row) return null;
                    const zakatVal =
                      mode === 'period' ? row.zakatDistributedBdt : row.cumulativeZakatBdt;
                    const livesVal =
                      mode === 'period' ? row.livesAffected : row.cumulativeLivesAffected;
                    return (
                      <div className="bg-[#FAF8F4] border border-[#D8D1C2] rounded-xl px-4 py-3 shadow-sm text-xs space-y-1.5">
                        <p className="font-semibold text-[#1D2B24]">{row.label}</p>
                        <p className="text-[#2F5241] font-medium tabular-nums">
                          {t.dashboard.impactZakatDistributed}:{' '}
                          <span className="font-bold">{formatBdt(zakatVal, language)}</span>
                        </p>
                        <p className="text-[#8C6429] font-medium tabular-nums">
                          {t.dashboard.impactLivesAffected}:{' '}
                          <span className="font-bold">{formatNumber(livesVal, language)}</span>
                        </p>
                        {mode === 'period' && row.sadaqahDistributedBdt > 0 && (
                          <p className="text-[#5C6B62] pt-1 border-t border-[#E6E2D8] tabular-nums">
                            {t.common.donation}: {formatBdt(row.sadaqahDistributedBdt, language)}
                          </p>
                        )}
                      </div>
                    );
                  }}
                />
                <Legend
                  wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }}
                  iconType="circle"
                />
                <Bar
                  yAxisId="zakat"
                  dataKey={zakatKey}
                  name={t.dashboard.impactZakatDistributed}
                  fill="#2F5241"
                  radius={[6, 6, 0, 0]}
                  barSize={40}
                />
                <Line
                  yAxisId="lives"
                  type="monotone"
                  dataKey={livesKey}
                  name={t.dashboard.impactLivesAffected}
                  stroke="#C8A96E"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#FAF8F4', stroke: '#8C6429', strokeWidth: 2 }}
                  activeDot={{ r: 6, fill: '#8C6429', stroke: '#FAF8F4', strokeWidth: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </section>
  );
}
