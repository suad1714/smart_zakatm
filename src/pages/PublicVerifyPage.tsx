import { FormEvent, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Droplets,
  ReceiptText,
  Search,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError } from '../services/api';
import { formatBdt, formatDate } from '../i18n/formatters';

interface VerificationPayload {
  verification:
    | {
        kind: 'certificate';
        verified: boolean;
        code: string;
        holderName: string;
        volunteerCode: string;
        district: string;
        certificateType: string;
        title: string;
        verifiedHours: number;
        issuedAt: string;
        status: string;
      }
    | {
        kind: 'volunteer';
        verified: boolean;
        code: string;
        holderName: string;
        district: string;
        status: string;
        verifiedHours: number;
        issuedAt: string;
      }
    | {
        kind: 'blood_request';
        verified: boolean;
        code: string;
        bloodGroup: string;
        unitsNeeded: number;
        unitsConfirmed: number;
        hospitalName: string;
        district: string;
        requiredDate: string;
        requiredTime: string;
        urgency: string;
        status: string;
        updatedAt: string;
      }
    | {
        kind: 'receipt';
        verified: boolean;
        code: string;
        giftType: 'zakat' | 'donation';
        amountBdt: number;
        issuedAt: string;
        paymentMethod: string;
        isSandbox: boolean;
        status: string;
        summaryLabel?: string;
        scholarEligibilityNote: string | null;
        allocations: {
          recipientName: string;
          amountBdt: number;
          percent: number;
        }[];
      };
}

export function PublicVerifyPage({ initialCode }: { initialCode?: string }) {
  const { language, navigate } = useApp();
  const [query, setQuery] = useState(initialCode ?? '');
  const [loading, setLoading] = useState(Boolean(initialCode));
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationPayload['verification'] | null>(null);

  const runLookup = async (codeToCheck: string) => {
    const clean = codeToCheck.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await apiRequest<VerificationPayload>(
        `/api/v1/public/verify/${encodeURIComponent(clean)}`,
      );
      setResult(res.verification);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No matching verified Manobshetu record was found for this code.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialCode) {
      setQuery(initialCode);
      runLookup(initialCode);
    }
  }, [initialCode]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = query.trim().toUpperCase();
    if (!clean) return;
    navigate(`/verify/${encodeURIComponent(clean)}`);
    runLookup(clean);
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="space-y-2 text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241] text-xs font-semibold">
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          <span>{language === 'bn' ? 'গোপনীয়তা-সুরক্ষিত যাচাইকরণ' : 'Privacy-Safe Public Verification'}</span>
        </div>
        <h1 className="text-3xl font-bold text-[#1D2B24]">
          {language === 'bn' ? 'মানবসেতু রেকর্ড যাচাই করুন' : 'Verify a Manobshetu Record'}
        </h1>
        <p className="text-sm text-[#5C6B62] max-w-xl mx-auto">
          Verify an official Zakat or Sadaqah Receipt (<span className="font-mono">ZK-10482</span>),
          Volunteer Digital ID (<span className="font-mono">VOL-1001</span>), Volunteer Certificate (
          <span className="font-mono">CERT-2026-1001</span>), or Blood Request (
          <span className="font-mono">BR-1001</span>). Donor identities, phone numbers, emails, and
          clinical records are never displayed publicly.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white border border-[#E6E2D8] rounded-2xl p-4 flex flex-col sm:flex-row gap-3"
      >
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-[#6B7971] absolute left-3.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Enter code (e.g. ZK-10482, VOL-1001, CERT-2026-1001, BR-1001)"
            aria-label="Verification code"
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="px-6 py-2.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
        >
          {loading ? 'Checking...' : 'Verify Code'}
        </button>
      </form>

      <div className="flex flex-wrap justify-center gap-2 text-xs">
        {['ZK-10482', 'VOL-1001', 'CERT-2026-1001', 'BR-1001'].map((sample) => (
          <button
            key={sample}
            type="button"
            onClick={() => {
              setQuery(sample);
              navigate(`/verify/${sample}`);
              runLookup(sample);
            }}
            className="px-3 py-1 rounded-lg border border-[#DDD8CC] bg-white text-[#43524A] hover:bg-[#FAF8F4] font-mono cursor-pointer"
          >
            Try {sample}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="bg-[#FBECEB] border border-[#F0CDCA] rounded-2xl p-6 flex items-start gap-3 text-sm text-[#9E2A2B]"
        >
          <XCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">Record Not Found</p>
            <p className="text-xs mt-1">{error}</p>
          </div>
        </div>
      )}

      {result && (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 space-y-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EFECE4]">
            <div className="flex items-center gap-3">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center ${
                  result.kind === 'blood_request'
                    ? 'bg-[#FBECEB] text-[#9E2A2B]'
                    : 'bg-[#EAF0EC] text-[#2F5241]'
                }`}
              >
                {result.kind === 'certificate' && <Award className="w-5 h-5" aria-hidden="true" />}
                {result.kind === 'volunteer' && <UserCheck className="w-5 h-5" aria-hidden="true" />}
                {result.kind === 'blood_request' && <Droplets className="w-5 h-5" aria-hidden="true" />}
                {result.kind === 'receipt' && <ReceiptText className="w-5 h-5" aria-hidden="true" />}
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#5C6B62]">
                  {result.kind === 'certificate'
                    ? 'Official Volunteer Certificate'
                    : result.kind === 'volunteer'
                      ? 'Official Volunteer Identity'
                      : result.kind === 'receipt'
                        ? result.giftType === 'zakat'
                          ? 'Official Zakat Receipt'
                          : 'Official Sadaqah Receipt'
                        : 'Hospital Blood Request Status'}
                </p>
                <p className="text-xl font-bold font-mono text-[#1D2B24]">{result.code}</p>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold ${
                result.verified
                  ? 'bg-[#EAF0EC] text-[#2F5241]'
                  : 'bg-[#FDF4E3] text-[#8C6429]'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{result.verified ? 'Verified Active Record' : 'Pending / Inactive'}</span>
            </span>
          </div>

          {result.kind === 'receipt' && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                  <p className="text-xs text-[#5C6B62]">Verified Amount</p>
                  <p className="text-xl font-bold text-[#2F5241] mt-0.5 tabular-nums">
                    {formatBdt(result.amountBdt, language)}
                  </p>
                  <p className="text-xs text-[#5C6B62] mt-0.5 uppercase">
                    {result.giftType === 'zakat' ? 'Zakat' : 'Sadaqah'}
                    {result.isSandbox ? ' · Sandbox' : ''}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                  <p className="text-xs text-[#5C6B62]">Date Recorded</p>
                  <p className="font-bold text-[#1D2B24] mt-0.5">
                    {formatDate(result.issuedAt, language)}
                  </p>
                  <p className="text-xs text-[#5C6B62] mt-0.5 uppercase">
                    {result.paymentMethod.replace(/_/g, ' ')}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                  <p className="text-xs text-[#5C6B62]">Ledger Status</p>
                  <p className="font-bold text-[#2F5241] capitalize mt-0.5">{result.status}</p>
                  <p className="text-xs text-[#5C6B62] mt-0.5">
                    {result.allocations.length} allocation(s)
                  </p>
                </div>
              </div>

              {result.scholarEligibilityNote && (
                <div className="p-3.5 rounded-xl bg-[#EAF0EC] border border-[#DCE5DE] text-xs text-[#2F5241] font-medium">
                  {result.scholarEligibilityNote}
                </div>
              )}

              {result.allocations.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#5C6B62]">
                    Verified Allocation Breakdown
                  </p>
                  <div className="divide-y divide-[#EFECE4] rounded-xl border border-[#EFECE4] bg-[#FAF8F4] px-4">
                    {result.allocations.map((alloc, i) => (
                      <div
                        key={`${alloc.recipientName}-${i}`}
                        className="py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-[#1D2B24]">{alloc.recipientName}</p>
                          <p className="text-[#5C6B62] tabular-nums">{alloc.percent}% share</p>
                        </div>
                        <span className="font-bold text-[#1D2B24] tabular-nums">
                          {formatBdt(alloc.amountBdt, language)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {result.kind === 'certificate' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <p className="text-xs text-[#5C6B62]">Awarded To</p>
                <p className="font-bold text-[#1D2B24] mt-0.5">{result.holderName}</p>
                <p className="text-xs text-[#5C6B62] font-mono mt-0.5">
                  {result.volunteerCode} · {result.district}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <p className="text-xs text-[#5C6B62]">Verified Service Hours</p>
                <p className="font-bold text-[#2F5241] text-lg mt-0.5 tabular-nums">
                  {result.verifiedHours.toFixed(1)} hours
                </p>
                <p className="text-xs text-[#5C6B62] mt-0.5">
                  Issued {formatDate(result.issuedAt, language)}
                </p>
              </div>
              <div className="sm:col-span-2 p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <p className="text-xs text-[#5C6B62]">{result.certificateType}</p>
                <p className="font-semibold text-[#1D2B24] mt-0.5">{result.title}</p>
              </div>
            </div>
          )}

          {result.kind === 'volunteer' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <p className="text-xs text-[#5C6B62]">Volunteer Name</p>
                <p className="font-bold text-[#1D2B24] mt-0.5">{result.holderName}</p>
                <p className="text-xs text-[#5C6B62] mt-0.5">{result.district}</p>
              </div>
              <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <p className="text-xs text-[#5C6B62]">Membership Status</p>
                <p className="font-bold text-[#2F5241] capitalize mt-0.5">
                  {result.status.replace(/_/g, ' ')}
                </p>
                <p className="text-xs text-[#5C6B62] mt-0.5">
                  Since {formatDate(result.issuedAt, language)}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <p className="text-xs text-[#5C6B62]">Verified Hours</p>
                <p className="font-bold text-[#1D2B24] text-lg mt-0.5 tabular-nums">
                  {result.verifiedHours.toFixed(1)} hrs
                </p>
              </div>
            </div>
          )}

          {result.kind === 'blood_request' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <p className="text-xs text-[#5C6B62]">Required Blood Group</p>
                <p className="text-2xl font-bold text-[#9E2A2B] mt-0.5">{result.bloodGroup}</p>
                <p className="text-xs text-[#5C6B62] capitalize mt-0.5">{result.urgency} priority</p>
              </div>
              <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <p className="text-xs text-[#5C6B62]">Hospital & District</p>
                <p className="font-bold text-[#1D2B24] mt-0.5">{result.hospitalName}</p>
                <p className="text-xs text-[#5C6B62] mt-0.5">
                  {result.district} · {result.requiredDate} {result.requiredTime}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <p className="text-xs text-[#5C6B62]">Fulfilment Progress</p>
                <p className="font-bold text-[#2F5241] text-lg mt-0.5 tabular-nums">
                  {result.unitsConfirmed} / {result.unitsNeeded} unit(s)
                </p>
                <p className="text-xs text-[#5C6B62] capitalize mt-0.5">
                  Status: {result.status.replace(/_/g, ' ')}
                </p>
              </div>
            </div>
          )}

          <p className="text-[11px] text-[#5C6B62] pt-2 border-t border-[#EFECE4]">
            Privacy safeguard: Only minimum public verification details are shown. Donor names,
            phone numbers, home addresses, emergency contacts, and clinical documents remain
            strictly protected.
          </p>
        </div>
      )}
    </div>
  );
}
