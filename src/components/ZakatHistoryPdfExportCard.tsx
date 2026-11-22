import { useMemo, useState } from 'react';
import { CalendarRange, CheckCircle2, Download, FileSpreadsheet, RefreshCw } from 'lucide-react';
import type { Donation, LanguageCode, SavedZakatCalculation } from '../domain/types';
import {
  buildZakatHistorySummary,
  validateZakatHistoryFilter,
  type ZakatHistoryExportScope,
} from '../domain/zakatSummary';
import { downloadAuthenticatedPdf, ApiError } from '../services/api';
import { formatBdt, formatNumber } from '../i18n/formatters';

interface ZakatHistoryPdfExportCardProps {
  donations: Donation[];
  latestCalculation?: SavedZakatCalculation | null;
  language: LanguageCode;
}

export function ZakatHistoryPdfExportCard({
  donations,
  latestCalculation = null,
  language,
}: ZakatHistoryPdfExportCardProps) {
  const currentYear = new Date().getUTCFullYear();
  const [scope, setScope] = useState<ZakatHistoryExportScope>('all');
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [fromDate, setFromDate] = useState<string>(`${currentYear}-01-01`);
  const [toDate, setToDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);

  const previewSummary = useMemo(
    () =>
      buildZakatHistorySummary(
        donations,
        latestCalculation
          ? {
              zakatDue: latestCalculation.zakatDue,
              netWealth: latestCalculation.netWealth,
              nisabBasis: latestCalculation.nisabBasis,
              nisabThresholdBdt: latestCalculation.nisabThresholdBdt,
              createdAt: latestCalculation.createdAt,
            }
          : null,
        {
          scope,
          year: selectedYear,
          fromDate,
          toDate,
          currentYear,
        },
      ),
    [donations, latestCalculation, scope, selectedYear, fromDate, toDate, currentYear],
  );

  const filterValidationError = useMemo(
    () =>
      validateZakatHistoryFilter({
        scope,
        year: selectedYear,
        fromDate,
        toDate,
      }),
    [scope, selectedYear, fromDate, toDate],
  );

  const handleExportPdf = async () => {
    setError(null);
    setSuccessNote(null);

    if (filterValidationError) {
      setError(
        language === 'bn'
          ? 'অনুগ্রহ করে সঠিক সময়সীমা নির্বাচন করুন (শুরুর তারিখ শেষের তারিখের আগে হতে হবে)।'
          : filterValidationError,
      );
      return;
    }

    const params = new URLSearchParams({ scope });
    if (scope === 'year') {
      params.set('year', String(selectedYear));
    } else if (scope === 'custom') {
      params.set('from', fromDate);
      params.set('to', toDate);
    }

    const filename = `Manobshetu-Zakat-History-${previewSummary.filenameSlug}.pdf`;
    setExporting(true);
    try {
      await downloadAuthenticatedPdf(`/api/v1/donor/zakat-history/pdf?${params.toString()}`, filename);
      setSuccessNote(
        language === 'bn'
          ? `আপনার যাকাত ইতিহাস PDF সারাংশ (${filename}) সফলভাবে ডাউনলোড হয়েছে।`
          : `Downloaded ${filename} (${previewSummary.transactionCount} verified Zakat payment${previewSummary.transactionCount === 1 ? '' : 's'}).`,
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : language === 'bn'
            ? 'যাকাত ইতিহাস PDF তৈরি করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'
            : 'Unable to export Zakat payment history PDF right now. Please try again.',
      );
    } finally {
      setExporting(false);
    }
  };

  const isBn = language === 'bn';

  return (
    <section
      aria-labelledby="zakat-history-pdf-heading"
      className="bg-[#EAF0EC] border border-[#D4DFD7] rounded-2xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[#2F5241]">
            <FileSpreadsheet className="w-4 h-4 shrink-0" aria-hidden="true" />
            <h2 id="zakat-history-pdf-heading" className="text-base font-bold text-[#1D2B24]">
              {isBn
                ? 'ব্যক্তিগত আর্থিক হিসাবের জন্য যাকাত ইতিহাস PDF সারাংশ'
                : 'Export Zakat Payment History (PDF Summary)'}
            </h2>
          </div>
          <p className="text-xs text-[#43524A] max-w-2xl">
            {isBn
              ? 'বাৎসরিক বিভাজন, পেমেন্ট মাধ্যম, প্রাপক বণ্টন, প্রদেয় যাকাতের স্থিতি এবং সম্পূর্ণ যাচাইকৃত রসিদ তালিকা সহ A4 PDF সংরক্ষণ করুন। সাধারণ সদকা এই রিপোর্টে আলাদা রাখা হয়েছে।'
              : 'Generate an A4 personal financial tracking PDF with annual totals, payment-method summary, recipient breakdown, current-year obligation balance, and full verified Zakat receipt ledger (Sadaqah excluded).'}
          </p>
        </div>

        <button
          type="button"
          disabled={exporting}
          onClick={handleExportPdf}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] disabled:opacity-60 transition-colors shrink-0 cursor-pointer"
        >
          {exporting ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>
            {exporting
              ? isBn
                ? 'PDF তৈরি হচ্ছে...'
                : 'Generating PDF...'
              : isBn
                ? 'যাকাত ইতিহাস PDF ডাউনলোড'
                : 'Export Zakat History PDF'}
          </span>
        </button>
      </div>

      {/* Period Filter Controls */}
      <div className="bg-white/90 border border-[#DCE5DE] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label={isBn ? 'যাকাত রিপোর্টের সময়সীমা' : 'Zakat history export period'}
            className="inline-flex items-center p-1 rounded-xl bg-[#F3F0E8] border border-[#E6E2D8]"
          >
            {(
              [
                { id: 'all', label: isBn ? 'সর্বকালীন' : 'All Time' },
                { id: 'year', label: isBn ? 'বছর অনুযায়ী' : 'By Year' },
                { id: 'custom', label: isBn ? 'নির্দিষ্ট তারিখ' : 'Custom Range' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={scope === opt.id}
                onClick={() => {
                  setScope(opt.id);
                  setError(null);
                  setSuccessNote(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  scope === opt.id
                    ? 'bg-white text-[#1D2B24] shadow-xs'
                    : 'text-[#55645C] hover:text-[#1D2B24]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {scope === 'year' && (
            <div className="flex items-center gap-2">
              <label htmlFor="zakat-export-year" className="text-xs font-semibold text-[#3C4B42]">
                {isBn ? 'বছর:' : 'Year:'}
              </label>
              <select
                id="zakat-export-year"
                value={selectedYear}
                onChange={(e) => {
                  setSelectedYear(Number(e.target.value));
                  setError(null);
                  setSuccessNote(null);
                }}
                className="px-3 py-1.5 rounded-lg border border-[#C6D8CC] bg-white text-xs font-semibold text-[#1D2B24] tabular-nums"
              >
                {previewSummary.availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
          )}

          {scope === 'custom' && (
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <CalendarRange className="w-3.5 h-3.5 text-[#2F5241] hidden sm:block" aria-hidden="true" />
              <label htmlFor="zakat-export-from" className="font-semibold text-[#3C4B42]">
                {isBn ? 'শুরু:' : 'From:'}
              </label>
              <input
                id="zakat-export-from"
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setError(null);
                  setSuccessNote(null);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#C6D8CC] bg-white text-xs text-[#1D2B24] tabular-nums"
              />
              <label htmlFor="zakat-export-to" className="font-semibold text-[#3C4B42]">
                {isBn ? 'শেষ:' : 'To:'}
              </label>
              <input
                id="zakat-export-to"
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setError(null);
                  setSuccessNote(null);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#C6D8CC] bg-white text-xs text-[#1D2B24] tabular-nums"
              />
            </div>
          )}
        </div>

        {/* Live Preview Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#EFECE4]">
          <div>
            <p className="text-[11px] text-[#5C6B62]">
              {isBn ? 'নির্বাচিত যাকাত মোট' : 'Matched Zakat Total'}
            </p>
            <p className="text-sm font-bold text-[#2F5241] tabular-nums mt-0.5">
              {formatBdt(previewSummary.totalZakatPaidBdt, language)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[#5C6B62]">
              {isBn ? 'যাচাইকৃত লেনদেন' : 'Verified Payments'}
            </p>
            <p className="text-sm font-bold text-[#1D2B24] tabular-nums mt-0.5">
              {formatNumber(previewSummary.transactionCount, language)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[#5C6B62]">
              {isBn ? 'গড় যাকাত প্রদান' : 'Average Payment'}
            </p>
            <p className="text-sm font-bold text-[#1D2B24] tabular-nums mt-0.5">
              {formatBdt(previewSummary.averagePaymentBdt, language)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[#5C6B62]">
              {isBn ? 'প্রাপক / বছর' : 'Recipients / Years'}
            </p>
            <p className="text-sm font-bold text-[#1D2B24] tabular-nums mt-0.5">
              {formatNumber(previewSummary.recipientBreakdown.length, language)} ·{' '}
              {formatNumber(previewSummary.yearlyBreakdown.length, language)}
            </p>
          </div>
        </div>
      </div>

      {successNote && (
        <div
          role="status"
          className="flex items-center gap-2 p-3 rounded-xl bg-white border border-[#C6D8CC] text-xs font-medium text-[#2F5241]"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{successNote}</span>
        </div>
      )}

      {error && (
        <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
          {error}
        </div>
      )}
    </section>
  );
}
