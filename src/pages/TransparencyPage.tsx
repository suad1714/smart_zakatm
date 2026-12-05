import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Droplets,
  HeartHandshake,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError } from '../services/api';
import { formatBdt, formatCompactBdt, formatDate, formatNumber } from '../i18n/formatters';

interface TransparencyData {
  generatedAt: string;
  financial: {
    totalVerifiedBdt: number;
    totalZakatBdt: number;
    totalSadaqahBdt: number;
    verifiedTransactions: number;
    refundedTransactions: number;
    estimatedPatientsSupported: number;
  };
  recipients: {
    id: number;
    name: string;
    nameBn: string;
    type: string;
    category: string;
    scholarApproved: boolean;
    allocatedBdt: number;
    transactionCount: number;
  }[];
  campaigns: {
    id: number;
    title: string;
    titleBn: string;
    category: string;
    recipientName: string;
    goalBdt: number;
    raisedBdt: number;
    percentFunded: number;
  }[];
  cases: {
    id: number;
    caseRef: string;
    anonymisedPatientId: string;
    recipientName: string;
    title: string;
    titleBn: string;
    category: string;
    amountNeededBdt: number;
    raisedBdt: number;
    percentFunded: number;
  }[];
  volunteers: {
    approvedVolunteers: number;
    verifiedHours: number;
    certificatesIssued: number;
  };
  blood: {
    verifiedDonors: number;
    verifiedBloodDonations: number;
    directoryHospitals: number;
  };
  recentVerifiedReceipts: {
    receiptRef: string;
    type: 'zakat' | 'donation';
    amountBdt: number;
    issuedAt: string;
    summaryLabel: string;
  }[];
}

export function TransparencyPage() {
  const { language, navigate } = useApp();
  const [data, setData] = useState<TransparencyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ transparency: TransparencyData }>('/api/v1/public/transparency');
      if (!res?.transparency) {
        throw new Error('Transparency ledger response was empty.');
      }
      setData(res.transparency);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load live transparency ledger. Please try again.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-24 rounded-2xl bg-white border border-[#E6E2D8] animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-2xl bg-white border border-[#E6E2D8] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-center space-y-4">
        <p className="text-base font-semibold text-[#9E2A2B]">
          {error || 'Live transparency data is currently unavailable.'}
        </p>
        <p className="text-xs text-[#5C6B62]">
          Manobshetu never displays placeholder or fabricated totals when the database is unreachable.
        </p>
        <button
          type="button"
          onClick={loadLedger}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          <span>{language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry live fetch'}</span>
        </button>
      </div>
    );
  }

  const zakatPct =
    data.financial.totalVerifiedBdt > 0
      ? Math.round((data.financial.totalZakatBdt / data.financial.totalVerifiedBdt) * 100)
      : 0;
  const sadaqahPct = Math.max(0, 100 - zakatPct);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241] text-xs font-semibold">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>
              {language === 'bn'
                ? 'সরাসরি ডেটাবেস থেকে যাচাইকৃত স্বচ্ছতা খতিয়ান'
                : 'Live Database-Verified Transparency Ledger'}
            </span>
          </div>
          <h1 className="text-3xl font-bold text-[#1D2B24]">
            {language === 'bn' ? 'মানবসেতু পাবলিক স্বচ্ছতা খতিয়ান' : 'Public Transparency & Impact Ledger'}
          </h1>
          <p className="text-sm text-[#5C6B62] max-w-2xl">
            {language === 'bn'
              ? 'প্রতিটি পরিসংখ্যান সরাসরি যাচাইকৃত লেনদেন, অনুমোদিত স্বেচ্ছাসেবক ঘণ্টা এবং রক্তদান রেকর্ড থেকে হিসাব করা হয়।'
              : 'Every figure below is computed directly from verified ledger records. Donor identities and patient names are strictly protected.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/verify')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
        >
          <ReceiptText className="w-4 h-4" aria-hidden="true" />
          <span>{language === 'bn' ? 'রসিদ / কোড যাচাই করুন' : 'Verify a Receipt or Code'}</span>
        </button>
      </div>

      {/* 4 Verified Pillar KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#2F5241]">
            <span>{language === 'bn' ? 'যাচাইকৃত মোট তহবিল' : 'Verified Funds Recorded'}</span>
            <HeartHandshake className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-[#1D2B24] tabular-nums">
            {formatBdt(data.financial.totalVerifiedBdt, language)}
          </p>
          <p className="text-xs text-[#5C6B62] tabular-nums">
            {formatNumber(data.financial.verifiedTransactions, language)} verified transactions
          </p>
        </div>

        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#2F5241]">
            <span>{language === 'bn' ? 'যাচাইকৃত যাকাত তহবিল' : 'Verified Zakat Pool'}</span>
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-[#2F5241] tabular-nums">
            {formatBdt(data.financial.totalZakatBdt, language)}
          </p>
          <p className="text-xs text-[#5C6B62] tabular-nums">
            {zakatPct}% of verified ledger · Scholar-approved only
          </p>
        </div>

        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#2F5241]">
            <span>{language === 'bn' ? 'স্বেচ্ছাসেবক অবদান' : 'Verified Volunteer Impact'}</span>
            <Users className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-[#1D2B24] tabular-nums">
            {data.volunteers.verifiedHours} hrs
          </p>
          <p className="text-xs text-[#5C6B62] tabular-nums">
            {formatNumber(data.volunteers.approvedVolunteers, language)} approved ·{' '}
            {formatNumber(data.volunteers.certificatesIssued, language)} certificates
          </p>
        </div>

        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#9E2A2B]">
            <span>{language === 'bn' ? 'রক্তদান নেটওয়ার্ক' : 'Verified Blood Network'}</span>
            <Droplets className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-[#1D2B24] tabular-nums">
            {formatNumber(data.blood.verifiedBloodDonations, language)} donations
          </p>
          <p className="text-xs text-[#5C6B62] tabular-nums">
            {formatNumber(data.blood.verifiedDonors, language)} verified donors ·{' '}
            {formatNumber(data.blood.directoryHospitals, language)} hospitals
          </p>
        </div>
      </div>

      {/* Zakat vs Sadaqah Separation Bar */}
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#1D2B24]">
              {language === 'bn'
                ? 'যাকাত ও সাধারণ দান (সদকা) পৃথক খতিয়ান'
                : 'Strict Zakat & Sadaqah Fund Separation'}
            </h2>
            <p className="text-xs text-[#5C6B62] mt-0.5">
              Zakat gifts are restricted strictly to scholar-approved eligible recipients and tracked separately from voluntary Sadaqah.
            </p>
          </div>
          <span className="text-xs text-[#5C6B62] tabular-nums">
            Updated {formatDate(data.generatedAt, language)}
          </span>
        </div>

        <div className="h-3 rounded-full bg-[#EFECE4] overflow-hidden flex">
          <div
            className="h-full bg-[#2F5241]"
            style={{ width: `${zakatPct}%` }}
            title={`Zakat: ${zakatPct}%`}
          />
          <div
            className="h-full bg-[#C8A96E]"
            style={{ width: `${sadaqahPct}%` }}
            title={`Sadaqah: ${sadaqahPct}%`}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-xs bg-[#2F5241]" aria-hidden="true" />
            <span className="font-semibold text-[#1D2B24] tabular-nums">
              Zakat: {formatBdt(data.financial.totalZakatBdt, language)} ({zakatPct}%)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-xs bg-[#C8A96E]" aria-hidden="true" />
            <span className="font-semibold text-[#1D2B24] tabular-nums">
              Sadaqah / General: {formatBdt(data.financial.totalSadaqahBdt, language)} ({sadaqahPct}%)
            </span>
          </div>
        </div>
      </div>

      {/* Recipient Totals & Recent Verifiable Receipts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#2F5241]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#1D2B24]">
              {language === 'bn'
                ? 'হাসপাতাল ও যাচাইকৃত প্রাপক অনুযায়ী বণ্টন'
                : 'Verified Allocations by Recipient & Hospital'}
            </h2>
          </div>

          {data.recipients.length === 0 ? (
            <p className="text-sm text-[#5C6B62]">No verified allocations recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#EFECE4]">
              {data.recipients.map((row) => (
                <div
                  key={row.id}
                  className="py-3 flex items-center justify-between gap-4 text-sm"
                >
                  <div>
                    <p className="font-semibold text-[#1D2B24]">
                      {language === 'bn' ? row.nameBn : row.name}
                    </p>
                    <p className="text-xs text-[#5C6B62]">
                      {row.category} · {row.transactionCount} verified transaction(s)
                      {row.scholarApproved ? ' · Zakat Eligible' : ''}
                    </p>
                  </div>
                  <span className="font-bold text-[#2F5241] tabular-nums shrink-0">
                    {formatBdt(row.allocatedBdt, language)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#1D2B24]">
              {language === 'bn' ? 'সাম্প্রতিক যাচাইকৃত রসিদ' : 'Recent Verifiable Receipts'}
            </h2>
            <span className="text-[11px] font-semibold text-[#5C6B62]">No donor PII</span>
          </div>

          {data.recentVerifiedReceipts.length === 0 ? (
            <p className="text-sm text-[#5C6B62] py-4">
              {language === 'bn'
                ? 'এখনো কোনো যাচাইকৃত রসিদ প্রকাশিত হয়নি।'
                : 'No verified receipts published yet.'}
            </p>
          ) : (
            <div className="divide-y divide-[#EFECE4]">
              {data.recentVerifiedReceipts.map((r) => (
                <div
                  key={r.receiptRef}
                  className="py-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <button
                      type="button"
                      onClick={() => navigate(`/verify/${encodeURIComponent(r.receiptRef)}`)}
                      className="font-mono font-bold text-[#2F5241] hover:underline cursor-pointer"
                    >
                      {r.receiptRef}
                    </button>
                    <p className="text-[#5C6B62] mt-0.5">
                      {formatDate(r.issuedAt, language)} · {r.type === 'zakat' ? 'Zakat' : 'Sadaqah'} ·{' '}
                      {r.summaryLabel}
                    </p>
                  </div>
                  <span className="font-bold text-[#1D2B24] tabular-nums shrink-0">
                    {formatBdt(r.amountBdt, language)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Active Campaigns & Anonymised Patient Cases */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#1D2B24]">
              {language === 'bn' ? 'সক্রিয় তহবিল ক্যাম্পেইন' : 'Active Humanitarian Campaigns'}
            </h2>
            <button
              type="button"
              onClick={() => navigate('/donate/campaigns')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
            >
              <span>{language === 'bn' ? 'সব দেখুন' : 'View all'}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {data.campaigns.length === 0 ? (
            <p className="text-sm text-[#5C6B62] py-4">
              {language === 'bn' ? 'কোনো সক্রিয় ক্যাম্পেইন পাওয়া যায়নি।' : 'No active campaigns right now.'}
            </p>
          ) : (
            <div className="space-y-4">
              {data.campaigns.map((c) => (
                <div key={c.id} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#1D2B24]">
                      {language === 'bn' ? c.titleBn : c.title}
                    </span>
                    <span className="font-bold text-[#2F5241] tabular-nums">{c.percentFunded}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#EFECE4] overflow-hidden">
                    <div
                      className="h-full bg-[#2F5241] rounded-full"
                      style={{ width: `${c.percentFunded}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#5C6B62] tabular-nums">
                    {formatCompactBdt(c.raisedBdt, language)} raised of {formatCompactBdt(c.goalBdt, language)} goal
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#1D2B24]">
              {language === 'bn'
                ? 'হাসপাতাল-যাচাইকৃত রোগী সহায়তা (গোপন পরিচয়)'
                : 'Hospital-Verified Anonymised Patient Cases'}
            </h2>
            <button
              type="button"
              onClick={() => navigate('/cases')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F5241] hover:underline cursor-pointer"
            >
              <span>{language === 'bn' ? 'কেস দেখুন' : 'Browse cases'}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {data.cases.length === 0 ? (
            <p className="text-sm text-[#5C6B62] py-4">
              {language === 'bn' ? 'কোনো যাচাইকৃত রোগীর কেস পাওয়া যায়নি।' : 'No verified patient cases published yet.'}
            </p>
          ) : (
            <div className="divide-y divide-[#EFECE4]">
              {data.cases.map((pc) => (
                <div key={pc.caseRef} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-[#1D2B24]">
                      {language === 'bn' ? pc.titleBn : pc.title}
                    </p>
                    <p className="text-[#5C6B62] mt-0.5">
                      {pc.recipientName} · <span className="font-mono">{pc.anonymisedPatientId}</span>
                    </p>
                  </div>
                  <div className="text-right tabular-nums shrink-0">
                    <p className="font-bold text-[#2F5241]">
                      {formatBdt(pc.raisedBdt, language)}
                    </p>
                    <p className="text-[11px] text-[#5C6B62]">
                      of {formatBdt(pc.amountNeededBdt, language)} ({pc.percentFunded}%)
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
