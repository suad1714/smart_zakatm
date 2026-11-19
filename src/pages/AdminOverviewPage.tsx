import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError } from '../services/api';
import { NisabBasis, ZakatConfig } from '../domain/types';
import { formatBdShortScale, formatBdt, formatCompactBdt, formatNumber } from '../i18n/formatters';
import { getGoldNisabThresholdBdt, getSilverNisabThresholdBdt, gramsToVori } from '../domain/zakat';
import { AdminVolunteerPanel } from '../components/AdminVolunteerPanel';
import { AdminBloodPanel } from '../components/AdminBloodPanel';

interface AdminOverviewData {
  metrics: {
    pendingVerification: number;
    readyToDisburseBdt: number;
    activeCampaigns: number;
    activeDonorsCount: number;
  };
  verificationQueue: {
    id: number;
    caseRef: string;
    title: string;
    submittedBy: string;
    receivedLabel: string;
    amountNeededBdt: number;
    anonymisedPatientId: string;
  }[];
  donationActivity: {
    totalBdt: number;
    bars: { label: string; amountBdt: number }[];
  };
  campaignWatch: {
    id: number;
    title: string;
    goalBdt: number;
    raisedBdt: number;
    percentFunded: number;
  }[];
  recentAuditLogs: {
    id: number;
    action: string;
    entity_type: string;
    entity_id: string | null;
    created_at: string;
  }[];
  config: ZakatConfig;
}

type AdminSection =
  | 'overview'
  | 'patient_review'
  | 'campaigns'
  | 'disbursements'
  | 'donors'
  | 'reports'
  | 'volunteers'
  | 'blood';

export function AdminOverviewPage() {
  const { user, authLoaded, language, t, navigate, refreshConfig } = useApp();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [section, setSection] = useState<AdminSection>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewingCase, setReviewingCase] = useState<AdminOverviewData['verificationQueue'][0] | null>(
    null,
  );
  const [goldPrice, setGoldPrice] = useState('11200');
  const [silverPrice, setSilverPrice] = useState('145');
  const [nisabBasis, setNisabBasis] = useState<NisabBasis>('silver');
  const [configMsg, setConfigMsg] = useState<string | null>(null);

  const caps = user?.capabilities ?? [];
  const canZakatAdmin = Boolean(
    user &&
      (user.role === 'admin' ||
        user.role === 'scholar' ||
        caps.includes('super_admin')),
  );
  const canVolunteerCoord = Boolean(
    user &&
      (canZakatAdmin ||
        user.role === 'volunteer_coordinator' ||
        caps.includes('volunteer_coordinator')),
  );
  const canBloodCoord = Boolean(
    user &&
      (canZakatAdmin ||
        user.role === 'blood_coordinator' ||
        caps.includes('blood_coordinator')),
  );
  const hasAnyAdminAccess = canZakatAdmin || canVolunteerCoord || canBloodCoord;

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AdminOverviewData>('/api/v1/admin/overview');
      setData(res);
      setGoldPrice(String(res.config.goldPricePerGramBdt));
      setSilverPrice(String(res.config.silverPricePerGramBdt));
      setNisabBasis(res.config.nisabBasis);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Admin access required.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoaded) return;
    if (!user) {
      navigate('/login?redirect=/admin');
      return;
    }
    if (canZakatAdmin) {
      loadOverview();
    } else {
      setLoading(false);
      if (canVolunteerCoord) {
        setSection((prev) => (prev === 'volunteers' || (prev === 'blood' && canBloodCoord) ? prev : 'volunteers'));
      } else if (canBloodCoord) {
        setSection('blood');
      }
    }
  }, [user, authLoaded, navigate, loadOverview, canZakatAdmin, canVolunteerCoord, canBloodCoord]);

  const handleDecision = async (caseId: number, decision: 'approve' | 'reject') => {
    await apiRequest(`/api/v1/admin/cases/${caseId}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    setReviewingCase(null);
    await loadOverview();
  };

  const handleSaveConfig = async () => {
    setConfigMsg(null);
    const parsedGold = Number(goldPrice);
    const parsedSilver = Number(silverPrice);
    if (!Number.isFinite(parsedGold) || parsedGold <= 0 || !Number.isFinite(parsedSilver) || parsedSilver <= 0) {
      setConfigMsg('Please enter valid positive BDT/g prices for gold and silver.');
      return;
    }
    await apiRequest('/api/v1/admin/config', {
      method: 'PATCH',
      body: JSON.stringify({
        goldPricePerGramBdt: parsedGold,
        silverPricePerGramBdt: parsedSilver,
        nisabBasis,
      }),
    });
    await refreshConfig();
    await loadOverview();
    setConfigMsg('Zakat Nisab configuration updated.');
  };

  if (!user) return null;

  if (!hasAnyAdminAccess) {
    return (
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 space-y-4">
        <h1 className="text-xl font-bold text-[#1D2B24]">{t.admin.title}</h1>
        <p className="text-sm text-red-800">
          Authorised administrator, scholar-board, volunteer coordinator, or blood coordinator role required.
        </p>
        <button
          type="button"
          onClick={() => navigate('/login?redirect=/admin')}
          className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-sm font-semibold cursor-pointer"
        >
          {t.nav.signIn}
        </button>
      </div>
    );
  }

  const sidebarItems: { id: AdminSection; label: string; count?: number }[] = [
    ...(canZakatAdmin
      ? [
          { id: 'overview' as const, label: t.admin.overview },
          { id: 'patient_review' as const, label: t.admin.patientReview, count: data?.metrics.pendingVerification },
          { id: 'campaigns' as const, label: t.admin.campaigns },
          { id: 'disbursements' as const, label: t.admin.disbursements },
          { id: 'donors' as const, label: t.admin.donors },
          { id: 'reports' as const, label: t.admin.reports },
        ]
      : []),
    ...(canVolunteerCoord
      ? [
          {
            id: 'volunteers' as const,
            label: language === 'bn' ? 'স্বেচ্ছাসেবক ব্যবস্থাপনা' : 'Volunteer Management',
          },
        ]
      : []),
    ...(canBloodCoord
      ? [
          {
            id: 'blood' as const,
            label: language === 'bn' ? 'রক্তদান ব্যবস্থাপনা' : 'Blood Donation Network',
          },
        ]
      : []),
  ];

  const maxBar = Math.max(1, ...(data?.donationActivity.bars.map((b) => b.amountBdt) ?? [1]));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <aside className="lg:col-span-3 bg-white border border-[#E6E2D8] rounded-2xl p-3 sm:p-4 space-y-2">
        <p className="hidden lg:block px-3 py-2 text-xs font-semibold uppercase tracking-wider text-[#6B7971]">
          {t.admin.workspace}
        </p>
        <nav
          aria-label="Admin sections"
          className="flex lg:flex-col gap-1.5 lg:gap-1 overflow-x-auto pb-1 lg:pb-0"
        >
          {sidebarItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`shrink-0 lg:w-full flex items-center justify-between gap-2 px-3.5 py-2 lg:py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                section === item.id
                  ? 'bg-[#B9CEBE] text-[#1D2B24] font-semibold'
                  : 'text-[#4D5D54] hover:bg-[#F7F5F0]'
              }`}
            >
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span className="text-xs font-bold tabular-nums px-2 py-0.5 rounded-md bg-white text-[#1D2B24]">
                  {formatNumber(item.count, language)}
                </span>
              )}
            </button>
          ))}
        </nav>
      </aside>

      <div className="lg:col-span-9 space-y-6">
        {section !== 'volunteers' && section !== 'blood' && (
          <div>
            <h1 className="text-3xl font-bold text-[#1D2B24]">{t.admin.title}</h1>
            <p className="text-sm text-[#5C6B62] mt-1">{t.admin.subtitle}</p>
          </div>
        )}

        {section === 'volunteers' && canVolunteerCoord ? (
          <AdminVolunteerPanel />
        ) : section === 'blood' && canBloodCoord ? (
          <AdminBloodPanel />
        ) : loading || !data ? (
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
            {error || t.common.loading}
          </div>
        ) : (
          <>
            {/* 4 KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                <p className="text-xs text-[#5C6B62]">{t.admin.pendingVerification}</p>
                <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {String(data.metrics.pendingVerification).padStart(2, '0')}
                </p>
              </div>
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                <p className="text-xs text-[#5C6B62]">{t.admin.readyDisburse}</p>
                <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {formatCompactBdt(data.metrics.readyToDisburseBdt, language)}
                </p>
              </div>
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                <p className="text-xs text-[#5C6B62]">{t.admin.activeCampaigns}</p>
                <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {formatNumber(data.metrics.activeCampaigns, language)}
                </p>
              </div>
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5">
                <p className="text-xs text-[#5C6B62]">{t.admin.donorsMonth}</p>
                <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                  {formatNumber(data.metrics.activeDonorsCount, language)}
                </p>
              </div>
            </div>

            {(section === 'overview' || section === 'patient_review' || section === 'campaigns') && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Patient Verification Queue */}
              {(section === 'overview' || section === 'patient_review') && (
              <div className={`${section === 'patient_review' ? 'lg:col-span-12' : 'lg:col-span-7'} bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4`}>
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-[#1D2B24]">{t.admin.queueTitle}</h2>
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-[#EAF0EC] text-[#2F5241] tabular-nums">
                    {data.verificationQueue.length} to review
                  </span>
                </div>

                {data.verificationQueue.length === 0 ? (
                  <p className="text-sm text-[#5C6B62] py-4">
                    All submitted patient cases have been reviewed.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-[#EEF2EE] text-[#43524A] text-xs uppercase">
                          <th className="py-2.5 px-3 rounded-l-lg">{t.admin.colCase}</th>
                          <th className="py-2.5 px-3">{t.admin.colSubmittedBy}</th>
                          <th className="py-2.5 px-3">{t.admin.colReceived}</th>
                          <th className="py-2.5 px-3 rounded-r-lg text-right">{t.admin.colAction}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFECE4]">
                        {data.verificationQueue.map((c) => (
                          <tr key={c.id}>
                            <td className="py-3 px-3 font-semibold text-[#1D2B24]">
                              {c.title} {c.caseRef}
                            </td>
                            <td className="py-3 px-3 text-xs text-[#5C6B62]">{c.submittedBy}</td>
                            <td className="py-3 px-3 text-xs text-[#5C6B62]">{c.receivedLabel}</td>
                            <td className="py-3 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => setReviewingCase(c)}
                                className="px-3 py-1.5 rounded-lg bg-[#EAF0EC] text-[#1D2B24] text-xs font-semibold hover:bg-[#DCE5DE] cursor-pointer"
                              >
                                {t.admin.review}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <p className="text-xs text-[#6B7971]">{t.admin.identityNotice}</p>
              </div>
              )}

              {/* Right Column: Donation Activity & Campaign Watch */}
              {(section === 'overview' || section === 'campaigns') && (
              <div className={`${section === 'campaigns' ? 'lg:col-span-12' : 'lg:col-span-5'} space-y-5`}>
                <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 space-y-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#1D2B24]">
                      {t.admin.donationActivity}
                    </h2>
                    <p className="text-xs text-[#5C6B62] mt-0.5">{t.admin.last7Days}</p>
                    <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                      {formatCompactBdt(data.donationActivity.totalBdt, language)}
                    </p>
                  </div>

                  <div className="flex items-end justify-between gap-2 h-28 pt-2">
                    {data.donationActivity.bars.map((b, i) => {
                      const heightPct = Math.max(18, Math.round((b.amountBdt / maxBar) * 100));
                      return (
                        <div key={`${b.label}-${i}`} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                          <div
                            className={`w-full max-w-[20px] rounded-md ${
                              b.amountBdt > 0 ? 'bg-[#5F7E6D]' : 'bg-[#BDD0C3]'
                            }`}
                            style={{ height: `${heightPct}%` }}
                            title={`${b.label}: ${formatBdt(b.amountBdt, language)}`}
                          />
                          <span className="text-[11px] font-semibold text-[#55645C]">{b.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                  <h2 className="text-base font-semibold text-[#1D2B24]">{t.admin.campaignWatch}</h2>
                  {data.campaignWatch.slice(0, 2).map((c) => (
                    <div key={c.id} className="space-y-1.5">
                      <div className="flex justify-between text-xs font-semibold text-[#1D2B24]">
                        <span>{c.title}</span>
                        <span className="tabular-nums">{c.percentFunded}% funded</span>
                      </div>
                      <div className="h-2 rounded-full bg-[#EFECE4] overflow-hidden">
                        <div
                          className="h-full bg-[#5F7E6D] rounded-full"
                          style={{ width: `${c.percentFunded}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              )}
            </div>
            )}

            {/* Configurable Nisab & Metal Prices + Audit Trail */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {(section === 'overview' || section === 'campaigns') && (
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-[#1D2B24]">
                    Configurable Nisab &amp; Metal Prices
                  </h2>
                  <p className="text-xs text-[#5C6B62] mt-0.5">
                    Active gold and silver rates applied across the Zakat calculator.
                  </p>
                </div>
                {configMsg && (
                  <p className="text-xs font-medium text-[#2F5241] bg-[#EAF0EC] p-2.5 rounded-lg">
                    {configMsg}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label htmlFor="adm-gold" className="block font-semibold text-[#3C4B42] mb-1">
                      Gold (BDT/g)
                    </label>
                    <input
                      id="adm-gold"
                      type="number"
                      value={goldPrice}
                      onChange={(e) => setGoldPrice(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-silver" className="block font-semibold text-[#3C4B42] mb-1">
                      Silver (BDT/g)
                    </label>
                    <input
                      id="adm-silver"
                      type="number"
                      value={silverPrice}
                      onChange={(e) => setSilverPrice(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-basis" className="block font-semibold text-[#3C4B42] mb-1">
                      Nisab basis (BD)
                    </label>
                    <select
                      id="adm-basis"
                      value={nisabBasis}
                      onChange={(e) => setNisabBasis(e.target.value as NisabBasis)}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                    >
                      <option value="silver">Silver (52.5 Vori / 612.36g)</option>
                      <option value="gold">Gold (7.5 Vori / 87.48g)</option>
                    </select>
                  </div>
                </div>
                {(() => {
                  const previewCfg = {
                    ...data.config,
                    goldPricePerGramBdt: Number(goldPrice) || data.config.goldPricePerGramBdt,
                    silverPricePerGramBdt: Number(silverPrice) || data.config.silverPricePerGramBdt,
                    nisabBasis,
                  };
                  const goldTh = getGoldNisabThresholdBdt(previewCfg);
                  const silverTh = getSilverNisabThresholdBdt(previewCfg);
                  const goldScale = formatBdShortScale(goldTh, language);
                  const silverScale = formatBdShortScale(silverTh, language);
                  return (
                    <p className="text-[11px] text-[#5C6B62] tabular-nums">
                      BD Nisab Thresholds — Silver ({gramsToVori(previewCfg.silverNisabGrams)} Vori):{' '}
                      <strong className="text-[#1D2B24]">{formatBdt(silverTh, language)}</strong>
                      {silverScale ? ` (${silverScale})` : ''} · Gold ({gramsToVori(previewCfg.goldNisabGrams)} Vori):{' '}
                      <strong className="text-[#1D2B24]">{formatBdt(goldTh, language)}</strong>
                      {goldScale ? ` (${goldScale})` : ''}
                    </p>
                  );
                })()}
                <button
                  type="button"
                  onClick={handleSaveConfig}
                  className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold cursor-pointer"
                >
                  Save Nisab config
                </button>
              </div>
              )}

              <div className={`${section !== 'overview' && section !== 'campaigns' ? 'lg:col-span-2' : ''} bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-3`}>
                <h2 className="text-base font-semibold text-[#1D2B24]">Recent audit log</h2>
                <div className="space-y-2 text-xs max-h-44 overflow-y-auto">
                  {data.recentAuditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="flex items-center justify-between py-1.5 border-b border-[#EFECE4] last:border-b-0"
                    >
                      <span className="font-mono font-semibold text-[#1D2B24]">{log.action}</span>
                      <span className="text-[#5C6B62]">
                        {log.entity_type} #{log.entity_id ?? '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {reviewingCase && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-case-title"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="review-case-title" className="text-lg font-bold text-[#1D2B24]">
                Review {reviewingCase.caseRef}
              </h2>
              <button
                type="button"
                onClick={() => setReviewingCase(null)}
                aria-label="Close review modal"
                className="p-2 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-sm space-y-1.5 text-[#43524A]">
              <p className="font-semibold text-[#1D2B24]">{reviewingCase.title}</p>
              <p>Hospital: {reviewingCase.submittedBy}</p>
              <p>Anonymised Patient Ref: {reviewingCase.anonymisedPatientId}</p>
              <p className="tabular-nums">
                Requested Amount: {formatBdt(reviewingCase.amountNeededBdt, language)}
              </p>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => handleDecision(reviewingCase.id, 'reject')}
                className="flex-1 py-2.5 rounded-xl border border-red-300 bg-red-50 text-red-800 text-xs font-semibold cursor-pointer"
              >
                {t.admin.reject}
              </button>
              <button
                type="button"
                onClick={() => handleDecision(reviewingCase.id, 'approve')}
                className="flex-1 py-2.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold cursor-pointer"
              >
                {t.admin.approve}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
