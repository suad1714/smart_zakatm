import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Flag, Search, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError, downloadAuthenticatedCsv } from '../services/api';
import {
  BLOOD_GROUPS,
  BloodDonationRecord,
  BloodDonorProfile,
  BloodRequest,
  BloodRequestStatus,
  DonorVerificationStatus,
  ScoredDonorMatch,
} from '../domain/blood';

interface BloodAdminOverview {
  stats: {
    totalDonors: number;
    availableDonors: number;
    pendingDonorVerifications: number;
    donorsByBloodGroup: Record<string, number>;
    totalRequests: number;
    activeRequests: number;
    fulfilledRequests: number;
    cancelledRequests: number;
    totalVerifiedDonations: number;
  };
  donors: BloodDonorProfile[];
  requests: BloodRequest[];
  contactResponses: Array<{
    id: number;
    bloodRequestId: number;
    requestCode: string;
    hospitalName: string;
    donorId: number;
    donorCode: string;
    donorName: string;
    donorBloodGroup: string;
    authorizedDonorPhone: string | null;
    status: string;
    consentGranted: boolean;
    donorResponseNote: string | null;
    respondedAt: string | null;
  }>;
  donationRecords: BloodDonationRecord[];
}

export function AdminBloodPanel() {
  const { language } = useApp();
  const isBn = language === 'bn';

  const [data, setData] = useState<BloodAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [tab, setTab] = useState<'requests' | 'donors' | 'responses' | 'history'>('requests');

  // Filters
  const [groupFilter, setGroupFilter] = useState('all');
  const [districtFilter, setDistrictFilter] = useState('');

  // Matching Donors modal
  const [matchModal, setMatchModal] = useState<{
    request: BloodRequest;
    matches: Array<ScoredDonorMatch & { contactStatus: string | null }>;
    medicalDisclaimer: string;
  } | null>(null);

  // Confirm Completed Donation modal
  const [confirmModal, setConfirmModal] = useState<{
    donorId: number;
    donorCode: string;
    bloodRequestId: number | null;
    hospitalLocation: string;
  } | null>(null);
  const [confirmDate, setConfirmDate] = useState(new Date().toISOString().slice(0, 10));
  const [confirmUnits, setConfirmUnits] = useState('1');
  const [confirmNotes, setConfirmNotes] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (groupFilter !== 'all') qs.set('bloodGroup', groupFilter);
      if (districtFilter.trim()) qs.set('district', districtFilter.trim());
      const res = await apiRequest<BloodAdminOverview>(
        `/api/v1/blood/admin/overview?${qs.toString()}`,
      );
      setData(res);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load blood admin console.',
      });
    } finally {
      setLoading(false);
    }
  }, [groupFilter, districtFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleVerifyDonor = async (donorId: number, verificationStatus: DonorVerificationStatus) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/v1/blood/admin/donors/${donorId}/verification`, {
        method: 'PATCH',
        body: JSON.stringify({ verificationStatus }),
      });
      setFeedback({ type: 'ok', text: `Donor verification status updated to ${verificationStatus}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Failed to update donor.' });
    }
  };

  const handleReviewRequest = async (
    requestId: number,
    status: BloodRequestStatus,
    extra?: { isFlagged?: boolean; flagReason?: string | null; unitsConfirmed?: number },
  ) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/v1/blood/admin/requests/${requestId}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...extra }),
      });
      setFeedback({ type: 'ok', text: `Blood request updated to ${status.replace('_', ' ')}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Request update failed.' });
    }
  };

  const handleOpenMatches = async (req: BloodRequest) => {
    setFeedback(null);
    try {
      const res = await apiRequest<{
        request: BloodRequest;
        matches: Array<ScoredDonorMatch & { contactStatus: string | null }>;
        medicalDisclaimer: string;
      }>(`/api/v1/blood/admin/requests/${req.id}/matches?includeCompatible=true`);
      setMatchModal(res);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Matching failed.' });
    }
  };

  const handleSendMatchContact = async (bloodRequestId: number, donorId: number, hospitalName: string) => {
    setFeedback(null);
    try {
      await apiRequest('/api/v1/blood/contact-requests', {
        method: 'POST',
        body: JSON.stringify({
          bloodRequestId,
          donorId,
          note: `Coordinator match for ${hospitalName}. Please respond if you can donate.`,
        }),
      });
      setFeedback({ type: 'ok', text: 'Contact request dispatched to donor.' });
      if (matchModal) await handleOpenMatches(matchModal.request);
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Contact dispatch failed.' });
    }
  };

  const handleConfirmDonation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmModal) return;
    setFeedback(null);
    try {
      await apiRequest('/api/v1/blood/admin/donations/confirm', {
        method: 'POST',
        body: JSON.stringify({
          donorId: confirmModal.donorId,
          bloodRequestId: confirmModal.bloodRequestId,
          donationDate: confirmDate,
          hospitalLocation: confirmModal.hospitalLocation,
          units: Number(confirmUnits),
          notes: confirmNotes,
        }),
      });
      setConfirmModal(null);
      setConfirmNotes('');
      setFeedback({ type: 'ok', text: 'Completed blood donation verified and recorded in audit log.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Confirmation failed.' });
    }
  };

  const handleExport = async (kind: 'donors' | 'requests') => {
    try {
      await downloadAuthenticatedCsv(
        `/api/v1/blood/admin/export?kind=${kind}`,
        `manobshetu-blood-${kind}.csv`,
      );
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Export failed.' });
    }
  };

  if (loading && !data) {
    return (
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-sm text-[#5C6B62]">
        {isBn ? 'রক্তদান কনসোল লোড হচ্ছে...' : 'Loading blood donation management console...'}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#1D2B24]">
            {isBn ? 'রক্তদান ব্যবস্থাপনা কনসোল' : 'Blood Donation Administration'}
          </h2>
          <p className="text-xs text-[#5C6B62]">
            {isBn
              ? 'রক্তদাতা যাচাই, রক্তের অনুরোধ অনুমোদন, দাতা ম্যাচিং ও যাচাইকৃত রক্তদান নিশ্চিতকরণ।'
              : 'Verify blood donors, review requests, run compatibility matching, monitor responses, and confirm completed donations.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => handleExport('donors')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D8C7A6] bg-[#F4EBDD] text-[#1D2B24] text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Donors CSV
          </button>
          <button
            type="button"
            onClick={() => handleExport('requests')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D8C7A6] bg-[#F4EBDD] text-[#1D2B24] text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Requests CSV
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-xl px-4 py-2.5 text-xs border ${
            feedback.type === 'ok'
              ? 'bg-[#AFC8B4]/30 border-[#6F8F7B] text-[#1D2B24]'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Dynamic Database Statistics */}
      {data && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['Registered Donors', data.stats.totalDonors],
              ['Available Verified', data.stats.availableDonors],
              ['Pending Donors', data.stats.pendingDonorVerifications],
              ['Verified Donations', data.stats.totalVerifiedDonations],
              ['Total Requests', data.stats.totalRequests],
              ['Active Requests', data.stats.activeRequests],
              ['Fulfilled', data.stats.fulfilledRequests],
              ['Cancelled', data.stats.cancelledRequests],
            ].map(([label, val]) => (
              <div key={String(label)} className="bg-white border border-[#E6E2D8] rounded-xl p-3.5">
                <p className="text-[11px] text-[#5C6B62]">{label}</p>
                <p className="text-xl font-bold text-[#1D2B24] mt-0.5 tabular-nums">{val}</p>
              </div>
            ))}
          </div>

          <div className="bg-white border border-[#E6E2D8] rounded-xl p-3.5 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[#1D2B24] mr-1">Donors by Blood Group:</span>
            {BLOOD_GROUPS.map((g) => (
              <span
                key={g}
                className="px-2.5 py-1 rounded-lg bg-[#FAF8F4] border border-[#E6E2D8] font-semibold tabular-nums"
              >
                {g}: {data.stats.donorsByBloodGroup[g] ?? 0}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E6E2D8] pb-2">
        {(
          [
            ['requests', isBn ? 'রক্তের অনুরোধ ও ম্যাচিং' : 'Blood Requests & Matching'],
            ['donors', isBn ? 'নিবন্ধিত রক্তদাতা' : 'Registered Donors'],
            ['responses', isBn ? 'দাতার সাড়া ও নিশ্চিতকরণ' : 'Donor Responses & Confirm'],
            ['history', isBn ? 'রক্তদান ইতিহাস' : 'Verified History'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === id ? 'bg-[#AFC8B4]/50 text-[#1D2B24]' : 'text-[#55645C] hover:bg-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* BLOOD REQUESTS QUEUE */}
      {tab === 'requests' && data && (
        <div className="space-y-3">
          {data.requests.length === 0 ? (
            <p className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-xs text-[#5C6B62]">
              No blood donation requests have been submitted yet.
            </p>
          ) : (
          data.requests.map((r) => (
            <div
              key={r.id}
              className="bg-white border border-[#E6E2D8] rounded-2xl p-4 space-y-3 text-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold px-2 py-0.5 rounded bg-[#3E5F4D] text-white">
                      {r.requestCode}
                    </span>
                    <span className="font-bold px-2 py-0.5 rounded bg-red-50 text-red-900 border border-red-200">
                      {r.bloodGroup} · {r.unitsConfirmed}/{r.unitsNeeded} units
                    </span>
                    <span className="font-semibold text-[#1D2B24]">
                      Status: {r.status.replace('_', ' ')}
                    </span>
                    {r.isFlagged && (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold">
                        Flagged
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-bold text-[#1D2B24] mt-1">
                    {r.hospitalName} ({r.district})
                  </p>
                  <p className="text-[#5C6B62]">
                    Needed: {r.requiredDate} {r.requiredTime} · Contact: {r.contactName} ({r.contactPhone}) ·
                    Contacted: {r.donorsContactedCount ?? 0} · Accepted: {r.donorsAcceptedCount ?? 0}
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {r.status === 'pending_review' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleReviewRequest(r.id, 'approved')}
                        className="px-3 py-1.5 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReviewRequest(r.id, 'rejected')}
                        className="px-3 py-1.5 rounded-lg bg-red-50 text-red-800 border border-red-200 font-semibold cursor-pointer"
                      >
                        Reject
                      </button>
                    </>
                  )}
                  {!['pending_review', 'rejected', 'cancelled', 'fulfilled'].includes(r.status) && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleOpenMatches(r)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Find Matching Donors
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleReviewRequest(r.id, 'fulfilled', { unitsConfirmed: r.unitsNeeded })
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#AFC8B4]/50 text-[#1D2B24] font-semibold cursor-pointer"
                      >
                        Close Fulfilled
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      handleReviewRequest(r.id, r.status, {
                        isFlagged: !r.isFlagged,
                        flagReason: !r.isFlagged ? 'Flagged for coordinator verification' : null,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 font-semibold cursor-pointer"
                  >
                    <Flag className="w-3 h-3" />
                    {r.isFlagged ? 'Unflag' : 'Flag'}
                  </button>
                </div>
              </div>
            </div>
          ))
          )}
        </div>
      )}

      {/* DONOR VERIFICATION DIRECTORY */}
      {tab === 'donors' && data && (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
            >
              <option value="all">All Blood Groups</option>
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <input
              placeholder="Filter donors by district..."
              value={districtFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[#F4EBDD]/70 uppercase text-[#43524A]">
                  <th className="py-2.5 px-3">Donor ID & Name</th>
                  <th className="py-2.5 px-3">Group</th>
                  <th className="py-2.5 px-3">Location</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE4]">
                {data.donors.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#5C6B62]">
                      No registered blood donors found yet.
                    </td>
                  </tr>
                ) : (
                data.donors.map((d) => (
                  <tr key={d.id}>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-[#1D2B24]">
                        <span className="font-mono text-[#3E5F4D]">{d.donorCode}</span> · {d.fullName}
                      </p>
                      <p className="text-[#5C6B62]">Last donation: {d.lastDonationDate || 'None'}</p>
                    </td>
                    <td className="py-3 px-3 font-bold text-red-900">{d.bloodGroup}</td>
                    <td className="py-3 px-3 text-[#43524A]">
                      {d.area}, {d.district}
                    </td>
                    <td className="py-3 px-3">
                      <span className="font-semibold">{d.verificationStatus.replace('_', ' ')}</span> ·{' '}
                      {d.availabilityStatus.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                      {d.verificationStatus !== 'verified' && (
                        <button
                          type="button"
                          onClick={() => handleVerifyDonor(d.id, 'verified')}
                          className="px-2.5 py-1 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                        >
                          Verify
                        </button>
                      )}
                      {d.verificationStatus === 'verified' && (
                        <button
                          type="button"
                          onClick={() => handleVerifyDonor(d.id, 'suspended')}
                          className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-900 border border-amber-300 font-semibold cursor-pointer"
                        >
                          Suspend
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmModal({
                            donorId: d.id,
                            donorCode: d.donorCode,
                            bloodRequestId: null,
                            hospitalLocation: `${d.district} Blood Bank`,
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-[#AFC8B4]/50 text-[#1D2B24] font-semibold cursor-pointer"
                      >
                        Record Donation
                      </button>
                    </td>
                  </tr>
                ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* DONOR RESPONSES & CONFIRM COMPLETED DONATION */}
      {tab === 'responses' && data && (
        <div className="space-y-3">
          {data.contactResponses.length === 0 ? (
            <p className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-xs text-[#5C6B62]">
              No donor contact requests dispatched yet.
            </p>
          ) : (
            data.contactResponses.map((cr) => (
              <div
                key={cr.id}
                className="bg-white border border-[#E6E2D8] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="text-sm font-bold text-[#1D2B24]">
                    {cr.requestCode} · {cr.donorCode} ({cr.donorBloodGroup}) — {cr.donorName}
                  </p>
                  <p className="text-[#5C6B62]">
                    Hospital: {cr.hospitalName} · Response: <strong>{cr.status}</strong>
                    {cr.consentGranted && cr.authorizedDonorPhone
                      ? ` · Consented Phone: ${cr.authorizedDonorPhone}`
                      : ' · Phone hidden until donor consents'}
                  </p>
                </div>
                {cr.status === 'accepted' && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmModal({
                        donorId: cr.donorId,
                        donorCode: cr.donorCode,
                        bloodRequestId: cr.bloodRequestId,
                        hospitalLocation: cr.hospitalName,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Confirm Completed Donation
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* VERIFIED DONATION HISTORY */}
      {tab === 'history' && data && (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-3">
          {data.donationRecords.length === 0 ? (
            <p className="text-xs text-[#5C6B62]">No verified donations recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#EFECE4] text-xs">
              {data.donationRecords.map((rec) => (
                <div key={rec.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#1D2B24]">
                      {rec.donorCode} ({rec.bloodGroup}) — {rec.hospitalLocation}
                    </p>
                    <p className="text-[#5C6B62]">
                      Date: {rec.donationDate} · {rec.units} unit(s){' '}
                      {rec.requestCode ? `· Request ${rec.requestCode}` : ''} · {rec.notes}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#AFC8B4]/40 text-[#1D2B24] font-semibold">
                    {rec.verifiedStatus}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MATCHING DONORS MODAL */}
      {matchModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="match-modal-title"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="match-modal-title" className="text-lg font-bold text-[#1D2B24]">
                Matching Donors for {matchModal.request.requestCode} ({matchModal.request.bloodGroup})
              </h3>
              <button
                type="button"
                onClick={() => setMatchModal(null)}
                aria-label="Close matching modal"
                className="p-1.5 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs bg-[#F4EBDD] border border-[#D8C7A6] rounded-xl p-3 text-[#43524A]">
              {matchModal.medicalDisclaimer}
            </p>

            {matchModal.matches.length === 0 ? (
              <p className="text-sm text-[#5C6B62]">
                No eligible available verified donors currently match this request.
              </p>
            ) : (
              <div className="space-y-2.5">
                {matchModal.matches.map((m) => (
                  <div
                    key={m.donor.id}
                    className="border border-[#E6E2D8] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-[#1D2B24]">
                        {m.donor.donorCode} · {m.donor.bloodGroup}{' '}
                        {m.exactBloodMatch ? '(Exact Match)' : '(Compatible)'}
                      </p>
                      <p className="text-[#5C6B62]">
                        {m.donor.area}, {m.donor.district} · Score: {m.matchScore} ·{' '}
                        {m.intervalGuidance.guidanceNote}
                      </p>
                    </div>
                    {m.contactStatus ? (
                      <span className="px-3 py-1 rounded-lg bg-[#F4EBDD] font-semibold text-[#1D2B24]">
                        {m.contactStatus}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          handleSendMatchContact(
                            matchModal.request.id,
                            m.donor.id,
                            matchModal.request.hospitalName,
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                      >
                        Send Contact Request
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* CONFIRM COMPLETED DONATION MODAL */}
      {confirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-don-title"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="confirm-don-title" className="text-lg font-bold text-[#1D2B24]">
                Confirm Completed Donation ({confirmModal.donorCode})
              </h3>
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                aria-label="Close confirmation modal"
                className="p-1.5 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmDonation} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Donation Date *</label>
                <input
                  type="date"
                  required
                  value={confirmDate}
                  onChange={(e) => setConfirmDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Hospital / Location *</label>
                <input
                  required
                  value={confirmModal.hospitalLocation}
                  onChange={(e) =>
                    setConfirmModal((p) => (p ? { ...p, hospitalLocation: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Confirmed Units</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={confirmUnits}
                  onChange={(e) => setConfirmUnits(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Hospital Verification Note</label>
                <input
                  value={confirmNotes}
                  onChange={(e) => setConfirmNotes(e.target.value)}
                  placeholder="Blood bank receipt / slip reference"
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmModal(null)}
                  className="px-4 py-2 rounded-xl border border-[#DDD8CC] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                >
                  Verify & Record Donation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
