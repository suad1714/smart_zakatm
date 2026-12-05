import React, { useCallback, useEffect, useState } from 'react';
import { Download, Plus, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError, downloadAuthenticatedCsv } from '../services/api';
import {
  AttendanceStatus,
  OPPORTUNITY_CATEGORIES,
  OpportunityStatus,
  VolunteerApplication,
  VolunteerAttendance,
  VolunteerOpportunity,
  VolunteerProfile,
  VolunteerStatus,
} from '../domain/volunteer';

interface VolunteerAdminOverview {
  stats: {
    totalVolunteers: number;
    verifiedVolunteers: number;
    pendingRegistrations: number;
    activeOpportunities: number;
    totalApplications: number;
    completedActivities: number;
    totalApprovedHours: number;
  };
  volunteers: VolunteerProfile[];
  opportunities: VolunteerOpportunity[];
  applications: VolunteerApplication[];
  attendance: VolunteerAttendance[];
}

export function AdminVolunteerPanel() {
  const { language } = useApp();
  const isBn = language === 'bn';

  const [data, setData] = useState<VolunteerAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [tab, setTab] = useState<'volunteers' | 'opportunities' | 'applications' | 'attendance'>('volunteers');

  // Filters
  const [search, setSearch] = useState('');
  const [district, setDistrict] = useState('');
  const [skill, setSkill] = useState('');

  // Create/Edit Opportunity modal
  const [showOppModal, setShowOppModal] = useState(false);
  const [editingOppId, setEditingOppId] = useState<number | null>(null);
  const [oppForm, setOppForm] = useState({
    title: '',
    description: '',
    category: 'Food Distribution',
    location: '',
    district: 'Dhaka',
    area: '',
    eventDate: '2026-12-30',
    startTime: '09:00',
    endTime: '14:00',
    requiredVolunteers: '15',
    requiredSkills: '',
    eligibility: 'Approved volunteers',
    applicationDeadline: '2026-12-26',
    responsibilities: '',
    coordinatorName: '',
    coordinatorPhone: '',
    coordinatorEmail: '',
    shiftsCsv: 'Morning Shift (09:00 - 11:30), Midday Shift (11:30 - 14:00)',
    teamsCsv: 'Registration Team:4, Packaging Team:6, Distribution Team:5',
    status: 'published' as OpportunityStatus,
    relatedBloodCamp: false,
  });

  // Team selection per application
  const [assignTeam, setAssignTeam] = useState<Record<number, string>>({});
  const [assignNotes, setAssignNotes] = useState<Record<number, string>>({});

  // Attendance approval inputs
  const [hoursInput, setHoursInput] = useState<Record<number, string>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (district.trim()) qs.set('district', district.trim());
      if (skill.trim()) qs.set('skill', skill.trim());
      const res = await apiRequest<VolunteerAdminOverview>(
        `/api/v1/volunteers/admin/overview?${qs.toString()}`,
      );
      setData(res);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load volunteer management data.',
      });
    } finally {
      setLoading(false);
    }
  }, [search, district, skill]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleVolunteerStatus = async (volunteerId: number, status: VolunteerStatus) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/v1/volunteers/admin/volunteers/${volunteerId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setFeedback({ type: 'ok', text: `Volunteer status updated to ${status.replace('_', ' ')}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Failed to update status.' });
    }
  };

  const handleSaveOpportunity = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const shifts = oppForm.shiftsCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const teams = oppForm.teamsCsv
      .split(',')
      .map((item) => {
        const [name, cnt] = item.split(':');
        return {
          teamName: (name || '').trim(),
          requiredCount: Math.max(1, Number(cnt) || 2),
        };
      })
      .filter((t) => t.teamName);

    try {
      await apiRequest(
        editingOppId
          ? `/api/v1/volunteers/admin/opportunities/${editingOppId}`
          : '/api/v1/volunteers/admin/opportunities',
        {
          method: editingOppId ? 'PATCH' : 'POST',
          body: JSON.stringify({
            ...oppForm,
            requiredVolunteers: Number(oppForm.requiredVolunteers),
            shifts,
            teams,
          }),
        },
      );
      setShowOppModal(false);
      setEditingOppId(null);
      setFeedback({
        type: 'ok',
        text: editingOppId ? 'Opportunity updated.' : 'Volunteer opportunity created and published.',
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Failed to save opportunity.' });
    }
  };

  const handleQuickOppStatus = async (oppId: number, status: OpportunityStatus) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/v1/volunteers/admin/opportunities/${oppId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setFeedback({ type: 'ok', text: `Opportunity status set to ${status}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Unable to update opportunity.' });
    }
  };

  const handleReviewApplication = async (
    applicationId: number,
    decision: 'approved' | 'rejected' | 'assigned',
  ) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/v1/volunteers/admin/applications/${applicationId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          teamName: assignTeam[applicationId] || 'Registration Team',
          roleNotes: assignNotes[applicationId] || '',
        }),
      });
      setFeedback({ type: 'ok', text: `Application marked as ${decision}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Review failed.' });
    }
  };

  const handleReviewAttendance = async (
    attendanceId: number,
    payload: {
      attendanceStatus?: AttendanceStatus;
      reviewDecision?: 'approved' | 'rejected';
      approvedHours?: number;
      note?: string;
    },
  ) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/v1/volunteers/admin/attendance/${attendanceId}/review`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setFeedback({ type: 'ok', text: 'Attendance / volunteering hours updated.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'Attendance review failed.' });
    }
  };

  const handleExport = async () => {
    try {
      await downloadAuthenticatedCsv('/api/v1/volunteers/admin/export', 'manobshetu-volunteers.csv');
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof ApiError ? err.message : 'CSV export failed.' });
    }
  };

  const openEditOpp = (o: VolunteerOpportunity) => {
    setEditingOppId(o.id);
    setOppForm({
      title: o.title,
      description: o.description,
      category: o.category,
      location: o.location,
      district: o.district,
      area: o.area,
      eventDate: o.eventDate,
      startTime: o.startTime,
      endTime: o.endTime,
      requiredVolunteers: String(o.requiredVolunteers),
      requiredSkills: o.requiredSkills,
      eligibility: o.eligibility,
      applicationDeadline: o.applicationDeadline,
      responsibilities: o.responsibilities,
      coordinatorName: o.coordinatorName,
      coordinatorPhone: o.coordinatorPhone || '',
      coordinatorEmail: o.coordinatorEmail || '',
      shiftsCsv: o.shifts.join(', '),
      teamsCsv: o.teams.map((t) => `${t.teamName}:${t.requiredCount}`).join(', '),
      status: o.status,
      relatedBloodCamp: o.relatedBloodCamp,
    });
    setShowOppModal(true);
  };

  if (loading && !data) {
    return (
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-sm text-[#5C6B62]">
        {isBn ? 'স্বেচ্ছাসেবক তথ্য লোড হচ্ছে...' : 'Loading volunteer management console...'}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#1D2B24]">
            {isBn ? 'স্বেচ্ছাসেবক ব্যবস্থাপনা কনসোল' : 'Volunteer Management Console'}
          </h2>
          <p className="text-xs text-[#5C6B62]">
            {isBn
              ? 'ডাটাবেস-ভিত্তিক পরিসংখ্যান, স্বেচ্ছাসেবক যাচাই, কার্যক্রম পরিচালনা ও ঘণ্টা অনুমোদন।'
              : 'Live database statistics, volunteer verification, opportunity publishing, assignments, and hour approvals.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingOppId(null);
              setShowOppModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {isBn ? 'নতুন কার্যক্রম' : 'Create Opportunity'}
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#D8C7A6] bg-[#F4EBDD] text-[#1D2B24] text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {isBn ? 'CSV রপ্তানি' : 'Export CSV'}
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

      {/* Real Database Statistics */}
      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {[
            ['Total Volunteers', data.stats.totalVolunteers],
            ['Verified', data.stats.verifiedVolunteers],
            ['Pending', data.stats.pendingRegistrations],
            ['Active Opps', data.stats.activeOpportunities],
            ['Applications', data.stats.totalApplications],
            ['Completed', data.stats.completedActivities],
            ['Approved Hrs', `${data.stats.totalApprovedHours}h`],
          ].map(([label, val]) => (
            <div key={String(label)} className="bg-white border border-[#E6E2D8] rounded-xl p-3.5">
              <p className="text-[11px] text-[#5C6B62]">{label}</p>
              <p className="text-xl font-bold text-[#1D2B24] mt-0.5 tabular-nums">{val}</p>
            </div>
          ))}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E6E2D8] pb-2">
        {(
          [
            ['volunteers', isBn ? 'স্বেচ্ছাসেবক তালিকা' : 'Volunteers'],
            ['opportunities', isBn ? 'কার্যক্রমসমূহ' : 'Opportunities'],
            ['applications', isBn ? 'আবেদন ও অ্যাসাইনমেন্ট' : 'Applications & Assign'],
            ['attendance', isBn ? 'উপস্থিতি ও ঘণ্টা যাচাই' : 'Attendance & Hours'],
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

      {/* VOLUNTEERS DIRECTORY */}
      {tab === 'volunteers' && data && (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <input
              placeholder="Search name or VOL-ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
            />
            <input
              placeholder="Filter by district..."
              value={district}
              onChange={(e) => setDistrict(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
            />
            <input
              placeholder="Filter by skills..."
              value={skill}
              onChange={(e) => setSkill(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[#F4EBDD]/70 uppercase text-[#43524A]">
                  <th className="py-2.5 px-3">ID & Name</th>
                  <th className="py-2.5 px-3">District / Area</th>
                  <th className="py-2.5 px-3">Skills</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE4]">
                {data.volunteers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#5C6B62]">
                      {isBn ? 'এখনো কোনো স্বেচ্ছাসেবক নিবন্ধন পাওয়া যায়নি।' : 'No volunteer registrations found yet.'}
                    </td>
                  </tr>
                ) : (
                  data.volunteers.map((v) => (
                  <tr key={v.id}>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-[#1D2B24]">
                        <span className="font-mono text-[#3E5F4D]">{v.volunteerCode}</span> · {v.fullName}
                      </p>
                      <p className="text-[#5C6B62]">{v.email} · {v.phone}</p>
                    </td>
                    <td className="py-3 px-3 text-[#43524A]">
                      {v.district} ({v.workingArea})
                    </td>
                    <td className="py-3 px-3 text-[#43524A] max-w-[200px] truncate">{v.skills || '—'}</td>
                    <td className="py-3 px-3 font-semibold text-[#1D2B24]">
                      {v.status.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                      {v.status !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => handleVolunteerStatus(v.id, 'approved')}
                          className="px-2.5 py-1 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                        >
                          Approve
                        </button>
                      )}
                      {v.status === 'pending_verification' && (
                        <button
                          type="button"
                          onClick={() => handleVolunteerStatus(v.id, 'rejected')}
                          className="px-2.5 py-1 rounded-lg bg-red-50 text-red-800 border border-red-200 font-semibold cursor-pointer"
                        >
                          Reject
                        </button>
                      )}
                      {v.status === 'approved' && (
                        <button
                          type="button"
                          onClick={() => handleVolunteerStatus(v.id, 'suspended')}
                          className="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 font-semibold cursor-pointer"
                        >
                          Suspend
                        </button>
                      )}
                    </td>
                  </tr>
                ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OPPORTUNITIES MANAGER */}
      {tab === 'opportunities' && data && (
        <div className="space-y-3">
          {data.opportunities.length === 0 ? (
            <p className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-xs text-[#5C6B62]">
              {isBn ? 'এখনো কোনো স্বেচ্ছাসেবক কার্যক্রম তৈরি করা হয়নি।' : 'No volunteer opportunities published yet.'}
            </p>
          ) : (
          data.opportunities.map((o) => (
            <div
              key={o.id}
              className="bg-white border border-[#E6E2D8] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div>
                <p className="text-sm font-bold text-[#1D2B24]">
                  {o.title}{' '}
                  <span className="text-xs font-normal text-[#5C6B62]">({o.category})</span>
                </p>
                <p className="text-xs text-[#5C6B62]">
                  {o.eventDate} ({o.startTime}–{o.endTime}) · {o.district} · Capacity:{' '}
                  {o.assignedCount}/{o.requiredVolunteers} · Status: <strong>{o.status}</strong>
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => openEditOpp(o)}
                  className="px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-[#FAF8F4] font-semibold cursor-pointer"
                >
                  Edit
                </button>
                {o.status !== 'published' && (
                  <button
                    type="button"
                    onClick={() => handleQuickOppStatus(o.id, 'published')}
                    className="px-3 py-1.5 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                  >
                    Publish
                  </button>
                )}
                {o.status === 'published' && (
                  <button
                    type="button"
                    onClick={() => handleQuickOppStatus(o.id, 'closed')}
                    className="px-3 py-1.5 rounded-lg bg-[#F4EBDD] text-[#1D2B24] font-semibold cursor-pointer"
                  >
                    Close Apps
                  </button>
                )}
                {o.status !== 'cancelled' && (
                  <button
                    type="button"
                    onClick={() => handleQuickOppStatus(o.id, 'cancelled')}
                    className="px-3 py-1.5 rounded-lg bg-red-50 text-red-800 border border-red-200 font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))
          )}
        </div>
      )}

      {/* APPLICATIONS & TEAM ASSIGNMENT */}
      {tab === 'applications' && data && (
        <div className="space-y-3">
          {data.applications.length === 0 ? (
            <p className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-xs text-[#5C6B62]">
              No applications received yet.
            </p>
          ) : (
            data.applications.map((ap) => (
              <div
                key={ap.id}
                className="bg-white border border-[#E6E2D8] rounded-2xl p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#1D2B24]">
                      {ap.volunteerCode} · {ap.volunteerName}{' '}
                      <span className="text-xs font-normal text-[#5C6B62]">
                        → {ap.opportunityTitle}
                      </span>
                    </p>
                    <p className="text-xs text-[#5C6B62]">
                      Shift: {ap.selectedShift || 'Standard'} · Skills: {ap.volunteerSkills || '—'} ·{' '}
                      Status: <strong>{ap.status}</strong>
                    </p>
                    {ap.message && <p className="text-xs text-[#43524A] mt-1">“{ap.message}”</p>}
                  </div>
                </div>

                {(ap.status === 'pending' || ap.status === 'approved') && (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center pt-2 border-t border-[#EFECE4] text-xs">
                    <input
                      placeholder="Team name (e.g. Registration Team)"
                      value={assignTeam[ap.id] ?? 'Registration Team'}
                      onChange={(e) => setAssignTeam((p) => ({ ...p, [ap.id]: e.target.value }))}
                      className="sm:col-span-4 px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-[#FAF8F4]"
                    />
                    <input
                      placeholder="Specific task / role notes"
                      value={assignNotes[ap.id] ?? ''}
                      onChange={(e) => setAssignNotes((p) => ({ ...p, [ap.id]: e.target.value }))}
                      className="sm:col-span-4 px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-[#FAF8F4]"
                    />
                    <div className="sm:col-span-4 flex flex-wrap gap-1.5 justify-end">
                      <button
                        type="button"
                        onClick={() => handleReviewApplication(ap.id, 'assigned')}
                        className="px-3 py-1.5 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                      >
                        Approve & Assign
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReviewApplication(ap.id, 'rejected')}
                        className="px-3 py-1.5 rounded-lg bg-red-50 text-red-800 border border-red-200 font-semibold cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* ATTENDANCE & HOURS VERIFICATION */}
      {tab === 'attendance' && data && (
        <div className="space-y-3">
          {data.attendance.length === 0 ? (
            <p className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-xs text-[#5C6B62]">
              No attendance records yet.
            </p>
          ) : (
            data.attendance.map((att) => (
              <div
                key={att.id}
                className="bg-white border border-[#E6E2D8] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="text-sm font-bold text-[#1D2B24]">
                    {att.volunteerCode} · {att.volunteerName} — {att.opportunityTitle}
                  </p>
                  <p className="text-[#5C6B62]">
                    Attendance: <strong>{att.attendanceStatus}</strong> · Review:{' '}
                    <strong>{att.reviewStatus}</strong> · Submitted: {att.submittedHours}h ·
                    Approved: {att.approvedHours}h
                  </p>
                  {att.completionReport && (
                    <p className="text-[#43524A] mt-1">Report: {att.completionReport}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="24"
                    aria-label={`Approved hours for ${att.volunteerName}`}
                    value={hoursInput[att.id] ?? String(att.submittedHours || 4)}
                    onChange={(e) => setHoursInput((p) => ({ ...p, [att.id]: e.target.value }))}
                    className="w-16 px-2 py-1.5 rounded-lg border border-[#DDD8CC] bg-[#FAF8F4] tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleReviewAttendance(att.id, {
                        attendanceStatus: 'present',
                        reviewDecision: 'approved',
                        approvedHours: Number(hoursInput[att.id] ?? att.submittedHours ?? 4),
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                  >
                    Approve Hours
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleReviewAttendance(att.id, {
                        attendanceStatus: 'late',
                        reviewDecision: 'approved',
                        approvedHours: Number(hoursInput[att.id] ?? att.submittedHours ?? 2),
                        note: 'Marked late arrival',
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-900 border border-amber-200 font-semibold cursor-pointer"
                  >
                    Late
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleReviewAttendance(att.id, {
                        attendanceStatus: 'absent',
                        reviewDecision: 'rejected',
                        approvedHours: 0,
                        note: 'Marked absent',
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-red-50 text-red-800 border border-red-200 font-semibold cursor-pointer"
                  >
                    Absent / Reject
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* CREATE / EDIT OPPORTUNITY MODAL */}
      {showOppModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="opp-modal-title"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="opp-modal-title" className="text-lg font-bold text-[#1D2B24]">
                {editingOppId ? 'Edit Volunteer Opportunity' : 'Create Volunteer Opportunity'}
              </h3>
              <button
                type="button"
                onClick={() => setShowOppModal(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveOpportunity} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Opportunity Title *</label>
                <input
                  required
                  value={oppForm.title}
                  onChange={(e) => setOppForm((p) => ({ ...p, title: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Category *</label>
                <select
                  value={oppForm.category}
                  onChange={(e) => setOppForm((p) => ({ ...p, category: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                >
                  {OPPORTUNITY_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Status</label>
                <select
                  value={oppForm.status}
                  onChange={(e) =>
                    setOppForm((p) => ({ ...p, status: e.target.value as OpportunityStatus }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                >
                  <option value="published">Published</option>
                  <option value="draft">Draft</option>
                  <option value="closed">Closed</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Description *</label>
                <textarea
                  required
                  rows={2}
                  value={oppForm.description}
                  onChange={(e) => setOppForm((p) => ({ ...p, description: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Event Location *</label>
                <input
                  required
                  value={oppForm.location}
                  onChange={(e) => setOppForm((p) => ({ ...p, location: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">District *</label>
                <input
                  required
                  value={oppForm.district}
                  onChange={(e) => setOppForm((p) => ({ ...p, district: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Event Date *</label>
                <input
                  type="date"
                  required
                  value={oppForm.eventDate}
                  onChange={(e) => setOppForm((p) => ({ ...p, eventDate: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Application Deadline *</label>
                <input
                  type="date"
                  required
                  value={oppForm.applicationDeadline}
                  onChange={(e) => setOppForm((p) => ({ ...p, applicationDeadline: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Start Time *</label>
                <input
                  type="time"
                  required
                  value={oppForm.startTime}
                  onChange={(e) => setOppForm((p) => ({ ...p, startTime: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">End Time *</label>
                <input
                  type="time"
                  required
                  value={oppForm.endTime}
                  onChange={(e) => setOppForm((p) => ({ ...p, endTime: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Required Volunteers *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={oppForm.requiredVolunteers}
                  onChange={(e) => setOppForm((p) => ({ ...p, requiredVolunteers: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Required Skills</label>
                <input
                  value={oppForm.requiredSkills}
                  onChange={(e) => setOppForm((p) => ({ ...p, requiredSkills: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Coordinator Name *</label>
                <input
                  required
                  value={oppForm.coordinatorName}
                  onChange={(e) => setOppForm((p) => ({ ...p, coordinatorName: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Coordinator Phone *</label>
                <input
                  required
                  value={oppForm.coordinatorPhone}
                  onChange={(e) => setOppForm((p) => ({ ...p, coordinatorPhone: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Responsibilities</label>
                <input
                  value={oppForm.responsibilities}
                  onChange={(e) => setOppForm((p) => ({ ...p, responsibilities: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Shifts (comma-separated)</label>
                <input
                  value={oppForm.shiftsCsv}
                  onChange={(e) => setOppForm((p) => ({ ...p, shiftsCsv: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Teams (TeamName:Count, comma-separated)</label>
                <input
                  value={oppForm.teamsCsv}
                  onChange={(e) => setOppForm((p) => ({ ...p, teamsCsv: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOppModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#DDD8CC] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                >
                  {editingOppId ? 'Save Changes' : 'Create Opportunity'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
