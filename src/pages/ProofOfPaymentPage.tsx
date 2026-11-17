import { useEffect, useState } from 'react';
import { CheckCircle2, Download, Share2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError, downloadAuthenticatedPdf } from '../services/api';
import { Donation } from '../domain/types';
import { formatBdt, formatDate } from '../i18n/formatters';
import { DonorAccountNotice } from '../components/DonorAccountNotice';

export function ProofOfPaymentPage({ donationId }: { donationId: number }) {
  const { user, authLoaded, language, t, navigate } = useApp();
  const [donation, setDonation] = useState<Donation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);

  useEffect(() => {
    if (!authLoaded) return;
    if (!user) {
      navigate(`/login?redirect=/receipt/${donationId}`);
      return;
    }
    if (user.role !== 'donor') {
      setLoading(false);
      return;
    }
    setLoading(true);
    apiRequest<{ donation: Donation }>(`/api/v1/donor/donations/${donationId}`)
      .then((res) => setDonation(res.donation))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load receipt.'))
      .finally(() => setLoading(false));
  }, [donationId, user, authLoaded, navigate]);

  const handleShareImpact = async () => {
    if (!donation) return;
    // Safe impact summary containing zero personal or patient data (BR-15 / UC-7)
    const summary = `I contributed ${formatBdt(donation.amountBdt, language)} (${
      donation.type === 'zakat' ? 'Zakat' : 'Sadaqah'
    }) via Smart Zakat across ${donation.allocations.length} verified medical & charity allocation(s).`;

    try {
      await navigator.clipboard.writeText(summary);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 3000);
    } catch {
      setCopiedNotice(true);
    }
  };

  if (!user) return null;
  if (user.role !== 'donor') return <DonorAccountNotice redirectPath={`/receipt/${donationId}`} />;

  if (loading) {
    return (
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
        {t.common.loading}
      </div>
    );
  }

  if (error || !donation) {
    return (
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 space-y-4">
        <p className="text-base font-semibold text-red-800">{error || 'Receipt not found.'}</p>
        <button
          type="button"
          onClick={() => navigate('/history')}
          className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-sm font-semibold cursor-pointer"
        >
          {t.dashboard.viewHistory}
        </button>
      </div>
    );
  }

  const receiptRef = donation.receipt?.receiptRef ?? `TX-${donation.id}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-[#1D2B24]">{t.receipt.title}</h1>
        <p className="text-sm text-[#5C6B62] mt-1">{t.receipt.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Receipt Card */}
        <div className="lg:col-span-5 bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 sm:p-8 text-center space-y-5">
          <div className="w-12 h-12 rounded-full bg-[#5F7E6D] text-white flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
          </div>

          <div>
            <h2 className="text-xl font-bold text-[#1D2B24]">{t.receipt.successTitle}</h2>
            <p className="text-xs font-mono text-[#5C6B62] mt-1">
              RECEIPT {receiptRef} {donation.isSandbox ? '· SANDBOX' : ''}
            </p>
          </div>

          <div>
            <p className="text-3xl font-bold text-[#1D2B24] tabular-nums">
              {formatBdt(donation.amountBdt, language)}
            </p>
            <p className="text-xs text-[#55645C] mt-1">
              {formatDate(donation.date, language)} / {donation.paymentMethod.toUpperCase()}
            </p>
          </div>

          <div className="border-t border-[#C8A96E]/55 pt-4 space-y-3">
            {/* BR-14: Scholar-eligibility note appears ONLY for Zakat gifts */}
            <p className="inline-block bg-white border border-[#D4DFD7] px-3.5 py-1.5 rounded-lg text-xs font-semibold text-[#2F5241]">
              {donation.type === 'zakat'
                ? t.receipt.zakatVerifiedBadge
                : t.receipt.donationBadge}
            </p>
            <p className="text-xs text-[#43524A] leading-relaxed">
              {donation.type === 'zakat' ? t.receipt.zakatNote : t.receipt.donationNote}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedPdf(
                  `/api/v1/donor/donations/${donation.id}/pdf`,
                  `SmartZakat-Receipt-${receiptRef}.pdf`,
                ).catch(() => setError('Unable to download PDF receipt.'))
              }
              className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>{t.receipt.downloadPdf}</span>
            </button>
            <button
              type="button"
              onClick={handleShareImpact}
              className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-white border border-[#D8D1C2] text-[#1D2B24] text-xs font-semibold hover:bg-[#FAF8F4] cursor-pointer"
            >
              <Share2 className="w-4 h-4" aria-hidden="true" />
              <span>{t.receipt.shareImpact}</span>
            </button>
          </div>

          {copiedNotice && (
            <p role="status" className="text-xs font-medium text-[#2F5241]">
              {t.receipt.shareCopied}
            </p>
          )}
          <p className="text-[11px] text-[#6B7971]">{t.receipt.keepRecord}</p>
        </div>

        {/* Right Breakdown Card */}
        <div className="lg:col-span-7 bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 space-y-5">
          <div>
            <h2 className="text-lg font-semibold text-[#1D2B24]">{t.receipt.whereWent}</h2>
            <p className="text-xs text-[#5C6B62] mt-0.5">{t.receipt.breakdownSubtitle}</p>
          </div>

          <div className="space-y-3">
            {donation.allocations.map((alloc, idx) => (
              <div
                key={alloc.id}
                className="p-4 rounded-xl border border-[#E6E2D8] bg-[#FAF8F4] flex items-start justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  <span className="w-7 h-7 rounded-full bg-[#B9CEBE] text-[#1D2B24] text-xs font-bold flex items-center justify-center shrink-0 tabular-nums">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-[#1D2B24]">
                      {alloc.billOrCampaignRef}
                    </p>
                    {alloc.anonymisedPatientId && (
                      <p className="text-xs text-[#5C6B62] mt-0.5">
                        Patient ID: {alloc.anonymisedPatientId}
                      </p>
                    )}
                    <p className="mt-2 inline-block text-[11px] font-semibold text-[#2F5241] bg-white border border-[#D4DFD7] px-2.5 py-0.5 rounded-md">
                      {t.receipt.paymentVerified}
                    </p>
                  </div>
                </div>
                <span className="text-sm font-bold text-[#1D2B24] tabular-nums shrink-0">
                  {formatBdt(alloc.amountBdt, language)}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[#EFECE4] flex flex-wrap items-center justify-between gap-2 text-xs text-[#5C6B62]">
            <span>{t.receipt.privacyNote}</span>
            <span className="font-mono font-semibold text-[#1D2B24]">Receipt {receiptRef}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
