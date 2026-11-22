import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Droplets,
  MapPin,
  Search,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError } from '../services/api';
import {
  OPPORTUNITY_CATEGORIES,
  VolunteerApplication,
  VolunteerAssignment,
  VolunteerAttendance,
  VolunteerOpportunity,
  VolunteerProfile,
} from '../domain/volunteer';
import { VolunteerCredentialsSection } from '../components/VolunteerCredentialsSection';

interface VolunteerDashboardPayload {
  profile: VolunteerProfile | null;
  stats: {
    totalApplications: number;
    pendingApplications: number;
    upcomingAssignments: number;
    completedActivities: number;
    approvedHours: number;
  };
  applications: VolunteerApplication[];
  assignments: VolunteerAssignment[];
  attendance: VolunteerAttendance[];
  history: VolunteerAttendance[];
}

type MainTab = 'opportunities' | 'dashboard' | 'register';
type DashSubTab = 'applications' | 'assignments' | 'attendance' | 'history' | 'profile';

const STATUS_BADGE: Record<string, string> = {
  approved: 'bg-[#AFC8B4]/40 text-[#234131] border-[#6F8F7B]/40',
  published: 'bg-[#AFC8B4]/40 text-[#234131] border-[#6F8F7B]/40',
  assigned: 'bg-[#3E5F4D] text-white border-[#3E5F4D]',
  pending: 'bg-[#F4EBDD] text-[#6B4E21] border-[#D8C7A6]',
  pending_verification: 'bg-[#F4EBDD] text-[#6B4E21] border-[#D8C7A6]',
  pending_review: 'bg-[#F4EBDD] text-[#6B4E21] border-[#D8C7A6]',
  rejected: 'bg-red-50 text-red-800 border-red-200',
  suspended: 'bg-red-50 text-red-800 border-red-200',
  closed: 'bg-[#EFECE4] text-[#55645C] border-[#DDD8CC]',
  cancelled: 'bg-red-50 text-red-800 border-red-200',
  withdrawn: 'bg-[#EFECE4] text-[#55645C] border-[#DDD8CC]',
  checked_in: 'bg-[#AFC8B4]/50 text-[#1D2B24] border-[#6F8F7B]',
  checked_out: 'bg-[#F4EBDD] text-[#1D2B24] border-[#D8C7A6]',
  present: 'bg-[#AFC8B4]/50 text-[#1D2B24] border-[#6F8F7B]',
  scheduled: 'bg-[#FAF8F4] text-[#43524A] border-[#E6E2D8]',
  late: 'bg-amber-50 text-amber-900 border-amber-200',
  absent: 'bg-red-50 text-red-800 border-red-200',
};

function labelStatus(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function VolunteersPage() {
  const { user, language, navigate } = useApp();
  const isBn = language === 'bn';

  const initialTab = (() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'dashboard' || t === 'register' || t === 'opportunities') return t;
    return 'opportunities';
  })();

  const [activeTab, setActiveTab] = useState<MainTab>(initialTab);
  const [subTab, setSubTab] = useState<DashSubTab>('assignments');

  // Opportunities state
  const [opportunities, setOpportunities] = useState<VolunteerOpportunity[]>([]);
  const [oppLoading, setOppLoading] = useState(true);
  const [oppError, setOppError] = useState<string | null>(null);
  const [locationFilter, setLocationFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [selectedOpp, setSelectedOpp] = useState<VolunteerOpportunity | null>(null);
  const [applyShift, setApplyShift] = useState('');
  const [applyMsg, setApplyMsg] = useState('');
  const [applyFeedback, setApplyFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submittingApply, setSubmittingApply] = useState(false);

  // Dashboard state
  const [dash, setDash] = useState<VolunteerDashboardPayload | null>(null);
  const [dashLoading, setDashLoading] = useState(false);
  const [dashFeedback, setDashFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Hours submission drafts keyed by assignmentId
  const [hoursDraft, setHoursDraft] = useState<Record<number, { hours: string; report: string }>>({});

  // Registration & Profile form state
  const [regForm, setRegForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    district: 'Dhaka',
    workingArea: '',
    skills: '',
    interests: 'Food Distribution, Medical Camp',
    availableDays: 'Friday, Saturday',
    availableTimes: '09:00 AM - 05:00 PM',
    emergencyContact: '',
    intro: '',
    profilePictureUrl: '',
  });
  const [savingProfile, setSavingProfile] = useState(false);

  const loadOpportunities = useCallback(async () => {
    setOppLoading(true);
    setOppError(null);
    try {
      const qs = new URLSearchParams();
      if (locationFilter.trim()) qs.set('location', locationFilter.trim());
      if (categoryFilter !== 'all') qs.set('category', categoryFilter);
      if (dateFilter.trim()) qs.set('date', dateFilter.trim());
      qs.set('page', String(page));
      qs.set('limit', '9');
      const res = await apiRequest<{
        opportunities: VolunteerOpportunity[];
        totalPages: number;
      }>(`/api/v1/volunteers/opportunities?${qs.toString()}`);
      setOpportunities(res.opportunities);
      setTotalPages(res.totalPages);
    } catch (err) {
      setOppError(err instanceof ApiError ? err.message : 'Unable to load opportunities.');
    } finally {
      setOppLoading(false);
    }
  }, [locationFilter, categoryFilter, dateFilter, page]);

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    setDashLoading(true);
    try {
      const res = await apiRequest<VolunteerDashboardPayload>('/api/v1/volunteers/dashboard');
      setDash(res);
      if (res.profile) {
        setRegForm({
          fullName: res.profile.fullName,
          phone: res.profile.phone,
          email: res.profile.email,
          district: res.profile.district,
          workingArea: res.profile.workingArea,
          skills: res.profile.skills,
          interests: res.profile.interests,
          availableDays: res.profile.availableDays,
          availableTimes: res.profile.availableTimes,
          emergencyContact: res.profile.emergencyContact,
          intro: res.profile.intro,
          profilePictureUrl: res.profile.profilePictureUrl ?? '',
        });
      } else {
        setRegForm((prev) => ({
          ...prev,
          fullName: prev.fullName || user.name,
          email: prev.email || user.email,
          phone: prev.phone || user.phone || '',
        }));
      }
    } catch (err) {
      setDashFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load volunteer dashboard.',
      });
    } finally {
      setDashLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadOpportunities();
  }, [loadOpportunities]);

  useEffect(() => {
    if (user) loadDashboard();
  }, [user, loadDashboard]);

  const handleRegisterOrUpdate = async (e: React.FormEvent, isUpdate: boolean) => {
    e.preventDefault();
    if (!user) {
      navigate('/login?redirect=/volunteers?tab=register');
      return;
    }
    setSavingProfile(true);
    setDashFeedback(null);
    try {
      await apiRequest(isUpdate ? '/api/v1/volunteers/profile' : '/api/v1/volunteers/register', {
        method: isUpdate ? 'PATCH' : 'POST',
        body: JSON.stringify(regForm),
      });
      await loadDashboard();
      setDashFeedback({
        type: 'ok',
        text: isUpdate
          ? isBn
            ? 'স্বেচ্ছাসেবক প্রোফাইল হালনাগাদ হয়েছে।'
            : 'Volunteer profile and availability updated.'
          : isBn
          ? 'নিবন্ধন সম্পন্ন হয়েছে! অ্যাডমিন অনুমোদনের পর আপনি কার্যক্রমে আবেদন করতে পারবেন।'
          : 'Volunteer registration submitted! Once approved by an administrator, you can apply for opportunities.',
      });
      if (!isUpdate) setActiveTab('dashboard');
    } catch (err) {
      setDashFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to save volunteer profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOpp) return;
    if (!user) {
      navigate('/login?redirect=/volunteers');
      return;
    }
    setSubmittingApply(true);
    setApplyFeedback(null);
    try {
      await apiRequest(`/api/v1/volunteers/opportunities/${selectedOpp.id}/apply`, {
        method: 'POST',
        body: JSON.stringify({
          message: applyMsg,
          selectedShift: applyShift || (selectedOpp.shifts[0] ?? null),
        }),
      });
      setApplyFeedback({
        type: 'ok',
        text: isBn
          ? 'আপনার আবেদন সফলভাবে জমা হয়েছে।'
          : 'Application submitted! Track its status in My Volunteer Dashboard.',
      });
      setApplyMsg('');
      await Promise.all([loadOpportunities(), loadDashboard()]);
    } catch (err) {
      setApplyFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to submit application.',
      });
    } finally {
      setSubmittingApply(false);
    }
  };

  const handleWithdraw = async (applicationId: number) => {
    setDashFeedback(null);
    try {
      await apiRequest(`/api/v1/volunteers/applications/${applicationId}/withdraw`, {
        method: 'POST',
      });
      setDashFeedback({
        type: 'ok',
        text: isBn ? 'আবেদন প্রত্যাহার করা হয়েছে।' : 'Application withdrawn.',
      });
      await loadDashboard();
    } catch (err) {
      setDashFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to withdraw application.',
      });
    }
  };

  const handleAttendanceAction = async (
    assignmentId: number,
    action: 'check_in' | 'check_out' | 'submit_hours',
  ) => {
    setDashFeedback(null);
    const draft = hoursDraft[assignmentId] ?? { hours: '4', report: '' };
    try {
      await apiRequest(`/api/v1/volunteers/assignments/${assignmentId}/attendance`, {
        method: 'POST',
        body: JSON.stringify(
          action === 'submit_hours'
            ? {
                action,
                submittedHours: Number(draft.hours),
                completionReport: draft.report,
              }
            : { action },
        ),
      });
      setDashFeedback({
        type: 'ok',
        text:
          action === 'check_in'
            ? isBn
              ? 'চেক-ইন রেকর্ড হয়েছে।'
              : 'Checked in successfully.'
            : action === 'check_out'
            ? isBn
              ? 'চেক-আউট রেকর্ড হয়েছে।'
              : 'Checked out successfully.'
            : isBn
            ? 'কাজের ঘণ্টা ও প্রতিবেদন সমন্বয়কের অনুমোদনের জন্য জমা হয়েছে।'
            : 'Completed hours and report submitted for coordinator verification.',
      });
      await loadDashboard();
    } catch (err) {
      setDashFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to update attendance.',
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header & Tab Navigation */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#3E5F4D]">
            {isBn ? 'মানবসেতু · স্বেচ্ছাসেবক নেটওয়ার্ক' : 'Community Action · Volunteer Management'}
          </p>
          <h1 className="text-3xl font-bold text-[#1D2B24] mt-1">
            {isBn ? 'স্বেচ্ছাসেবক কার্যক্রম ও ড্যাশবোর্ড' : 'Volunteer Opportunities & Hub'}
          </h1>
          <p className="text-sm text-[#5C6B62] mt-1 max-w-2xl">
            {isBn
              ? 'স্বেচ্ছাসেবক হিসেবে নিবন্ধন করুন, মানবিক কার্যক্রমে আবেদন করুন, অ্যাসাইনমেন্ট দেখুন এবং যাচাইকৃত স্বেচ্ছাসেবা ঘণ্টা সংরক্ষণ করুন।'
              : 'Register as a verified volunteer, apply to field activities, coordinate assignments, and track verified volunteering hours.'}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Volunteer workspace tabs"
          className="inline-flex flex-wrap gap-1.5 bg-white border border-[#E6E2D8] rounded-2xl p-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'opportunities'}
            onClick={() => setActiveTab('opportunities')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'opportunities'
                ? 'bg-[#3E5F4D] text-white'
                : 'text-[#43524A] hover:bg-[#F4EBDD]'
            }`}
          >
            {isBn ? 'কার্যক্রমসমূহ' : 'Opportunities'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'dashboard'}
            onClick={() => setActiveTab('dashboard')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'dashboard'
                ? 'bg-[#3E5F4D] text-white'
                : 'text-[#43524A] hover:bg-[#F4EBDD]'
            }`}
          >
            {isBn ? 'আমার ড্যাশবোর্ড' : 'My Volunteer Dashboard'}
          </button>
          {!dash?.profile && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'register'}
              onClick={() => setActiveTab('register')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'register'
                  ? 'bg-[#3E5F4D] text-white'
                  : 'text-[#43524A] hover:bg-[#F4EBDD]'
              }`}
            >
              {isBn ? 'স্বেচ্ছাসেবক নিবন্ধন' : 'Become a Volunteer'}
            </button>
          )}
        </div>
      </div>

      {dashFeedback && (
        <div
          role={dashFeedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl px-4 py-3 text-sm border ${
            dashFeedback.type === 'ok'
              ? 'bg-[#AFC8B4]/30 border-[#6F8F7B] text-[#1D2B24]'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {dashFeedback.text}
        </div>
      )}

      {/* TAB 1: OPPORTUNITIES DISCOVERY */}
      {activeTab === 'opportunities' && (
        <div className="space-y-6">
          {/* Search & Filter Bar */}
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <div>
              <label htmlFor="vol-loc" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                {isBn ? 'এলাকা বা জেলা খুঁজুন' : 'Search location / district'}
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-[#6B7971] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="vol-loc"
                  type="text"
                  placeholder={isBn ? 'যেমন: মিরপুর, ঢাকা, সিলেট' : 'e.g. Mirpur, Dhaka, Sylhet'}
                  value={locationFilter}
                  onChange={(e) => {
                    setLocationFilter(e.target.value);
                    setPage(1);
                  }}
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="vol-cat" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                {isBn ? 'ক্যাটাগরি' : 'Category'}
              </label>
              <select
                id="vol-cat"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
              >
                <option value="all">{isBn ? 'সব ক্যাটাগরি' : 'All categories'}</option>
                {OPPORTUNITY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="vol-date" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                {isBn ? 'ইভেন্টের তারিখ' : 'Event date'}
              </label>
              <input
                id="vol-date"
                type="date"
                value={dateFilter}
                onChange={(e) => {
                  setDateFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setLocationFilter('');
                setCategoryFilter('all');
                setDateFilter('');
                setPage(1);
              }}
              className="px-4 py-2 rounded-xl border border-[#D8C7A6] bg-[#F4EBDD] text-[#1D2B24] text-xs font-semibold hover:bg-[#EADDC6] transition-colors cursor-pointer h-[38px]"
            >
              {isBn ? 'ফিল্টার রিসেট করুন' : 'Reset filters'}
            </button>
          </div>

          {oppError && (
            <div role="alert" className="bg-red-50 border border-red-200 rounded-2xl p-4 text-sm text-red-800">
              {oppError}
            </div>
          )}

          {oppLoading ? (
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
              {isBn ? 'কার্যক্রম লোড হচ্ছে...' : 'Loading volunteer opportunities...'}
            </div>
          ) : opportunities.length === 0 ? (
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-[#1D2B24]">
                {isBn ? 'কোনো কার্যক্রম পাওয়া যায়নি।' : 'No matching volunteer opportunities found.'}
              </p>
              <p className="text-xs text-[#5C6B62]">
                {isBn
                  ? 'অন্য জেলা, ক্যাটাগরি বা তারিখ দিয়ে চেষ্টা করুন।'
                  : 'Try adjusting your location, category, or date filter.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {opportunities.map((opp) => {
                const spotsLeft = Math.max(0, opp.requiredVolunteers - opp.assignedCount);
                return (
                  <article
                    key={opp.id}
                    className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-[#F4EBDD] text-[#3E5F4D]">
                          {opp.category}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg border ${
                            STATUS_BADGE[opp.status] || 'bg-[#FAF8F4] text-[#43524A] border-[#E6E2D8]'
                          }`}
                        >
                          {labelStatus(opp.status)}
                        </span>
                      </div>

                      <div>
                        <h2 className="text-base font-bold text-[#1D2B24] leading-snug">{opp.title}</h2>
                        <p className="text-xs text-[#55645C] mt-1.5 line-clamp-3 leading-relaxed">
                          {opp.description}
                        </p>
                      </div>

                      <div className="space-y-1.5 text-xs text-[#43524A]">
                        <p className="flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#6F8F7B] shrink-0" />
                          <span>
                            {opp.location}, {opp.district}
                          </span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-[#6F8F7B] shrink-0" />
                          <span>
                            {opp.eventDate} · {opp.startTime}–{opp.endTime}
                          </span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-[#6F8F7B] shrink-0" />
                          <span className="tabular-nums">
                            {opp.assignedCount}/{opp.requiredVolunteers}{' '}
                            {isBn ? 'নিযুক্ত' : 'assigned'} ({spotsLeft}{' '}
                            {isBn ? 'আসন খালি' : 'spots open'})
                          </span>
                        </p>
                      </div>

                      {opp.relatedBloodCamp && (
                        <div className="rounded-xl bg-[#FAF8F4] border border-[#D8C7A6] p-2.5 flex items-center justify-between gap-2 text-[11px]">
                          <span className="flex items-center gap-1.5 font-medium text-[#3E5F4D]">
                            <Droplets className="w-3.5 h-3.5 text-red-700" />
                            {isBn ? 'রক্তদান ক্যাম্প যুক্ত' : 'Integrated Blood Donation Camp'}
                          </span>
                          <button
                            type="button"
                            onClick={() => navigate('/blood?tab=donor')}
                            className="font-semibold text-[#3E5F4D] underline cursor-pointer"
                          >
                            {isBn ? 'রক্তদাতা হোন' : 'Donate blood'}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-[#EFECE4] flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#6B7971]">
                        {isBn ? 'শেষ তারিখ:' : 'Deadline:'} {opp.applicationDeadline}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOpp(opp);
                          setApplyShift(opp.shifts[0] ?? '');
                          setApplyFeedback(null);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold hover:bg-[#2F5241] transition-colors cursor-pointer"
                      >
                        {isBn ? 'বিস্তারিত ও আবেদন' : 'Details & Apply'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                {isBn ? 'পূর্ববর্তী' : 'Previous'}
              </button>
              <span className="text-xs text-[#55645C] tabular-nums">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                {isBn ? 'পরবর্তী' : 'Next'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: VOLUNTEER DASHBOARD */}
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          {!user ? (
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-center space-y-3">
              <h2 className="text-lg font-bold text-[#1D2B24]">
                {isBn ? 'আপনার স্বেচ্ছাসেবক ড্যাশবোর্ড দেখতে সাইন ইন করুন' : 'Sign in to open your Volunteer Dashboard'}
              </h2>
              <button
                type="button"
                onClick={() => navigate('/login?redirect=/volunteers?tab=dashboard')}
                className="px-5 py-2.5 rounded-xl bg-[#3E5F4D] text-white text-sm font-semibold cursor-pointer"
              >
                {isBn ? 'সাইন ইন করুন' : 'Sign in'}
              </button>
            </div>
          ) : dashLoading && !dash ? (
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
              {isBn ? 'ড্যাশবোর্ড লোড হচ্ছে...' : 'Loading volunteer dashboard...'}
            </div>
          ) : !dash?.profile ? (
            <div className="bg-[#F4EBDD]/60 border border-[#D8C7A6] rounded-2xl p-8 text-center space-y-3">
              <h2 className="text-lg font-bold text-[#1D2B24]">
                {isBn ? 'এখনো স্বেচ্ছাসেবক প্রোফাইল তৈরি হয়নি' : 'You have not registered as a volunteer yet'}
              </h2>
              <p className="text-sm text-[#43524A] max-w-md mx-auto">
                {isBn
                  ? 'স্বেচ্ছাসেবক হিসেবে নিবন্ধন করলে আপনি অনন্য Volunteer ID পাবেন এবং অনুমোদনের পর মানবিক কার্যক্রমে অংশ নিতে পারবেন।'
                  : 'Complete your volunteer profile to receive a unique Volunteer ID, get verified, and apply to community opportunities.'}
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('register')}
                className="px-5 py-2.5 rounded-xl bg-[#3E5F4D] text-white text-sm font-semibold cursor-pointer"
              >
                {isBn ? 'স্বেচ্ছাসেবক নিবন্ধন করুন' : 'Register as a Volunteer'}
              </button>
            </div>
          ) : (
            <>
              {/* Identity Banner & 5 KPI Cards */}
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-[#3E5F4D] text-white">
                      {dash.profile.volunteerCode}
                    </span>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                        STATUS_BADGE[dash.profile.status] || 'bg-[#FAF8F4]'
                      }`}
                    >
                      {labelStatus(dash.profile.status)}
                    </span>
                  </div>
                  <h2 className="text-xl font-bold text-[#1D2B24] mt-2">{dash.profile.fullName}</h2>
                  <p className="text-xs text-[#5C6B62]">
                    {dash.profile.district} · {dash.profile.workingArea} · {dash.profile.availableDays}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('opportunities')}
                    className="px-4 py-2 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold cursor-pointer"
                  >
                    {isBn ? 'কার্যক্রম খুঁজুন' : 'Browse Opportunities'}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/blood?tab=donor')}
                    className="px-4 py-2 rounded-xl border border-[#D8C7A6] bg-[#F4EBDD] text-[#1D2B24] text-xs font-semibold cursor-pointer"
                  >
                    {isBn ? 'রক্তদান নেটওয়ার্ক' : 'Blood Donor Hub'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {[
                  {
                    label: isBn ? 'মোট আবেদন' : 'Total Applications',
                    val: dash.stats.totalApplications,
                  },
                  {
                    label: isBn ? 'অপেক্ষমাণ আবেদন' : 'Pending Applications',
                    val: dash.stats.pendingApplications,
                  },
                  {
                    label: isBn ? 'আসন্ন অ্যাসাইনমেন্ট' : 'Upcoming Assignments',
                    val: dash.stats.upcomingAssignments,
                  },
                  {
                    label: isBn ? 'সম্পন্ন কার্যক্রম' : 'Completed Activities',
                    val: dash.stats.completedActivities,
                  },
                  {
                    label: isBn ? 'অনুমোদিত ঘণ্টা' : 'Approved Hours',
                    val: `${dash.stats.approvedHours}h`,
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-white border border-[#E6E2D8] rounded-2xl p-4"
                  >
                    <p className="text-xs text-[#5C6B62]">{kpi.label}</p>
                    <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">{kpi.val}</p>
                  </div>
                ))}
              </div>

              {/* Dashboard Sub-tabs */}
              <div className="flex flex-wrap gap-2 border-b border-[#E6E2D8] pb-2">
                {(
                  [
                    ['assignments', isBn ? 'আমার অ্যাসাইনমেন্ট' : 'My Assignments'],
                    ['attendance', isBn ? 'আমার উপস্থিতি ও ঘণ্টা' : 'My Attendance'],
                    ['applications', isBn ? 'আমার আবেদনসমূহ' : 'My Applications'],
                    ['history', isBn ? 'কার্যক্রম ইতিহাস' : 'My History'],
                    ['profile', isBn ? 'আমার প্রোফাইল' : 'My Profile'],
                  ] as [DashSubTab, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSubTab(id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                      subTab === id
                        ? 'bg-[#AFC8B4]/50 text-[#1D2B24]'
                        : 'text-[#55645C] hover:bg-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* MY ASSIGNMENTS */}
              {subTab === 'assignments' && (
                <div className="space-y-4">
                  {dash.assignments.length === 0 ? (
                    <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-sm text-[#5C6B62]">
                      {isBn
                        ? 'কোনো নির্ধারিত অ্যাসাইনমেন্ট নেই। কার্যক্রম ট্যাব থেকে আবেদন করুন।'
                        : 'No assignments yet. Apply to published opportunities to receive an assignment.'}
                    </div>
                  ) : (
                    dash.assignments.map((a) => (
                      <div
                        key={a.id}
                        className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-lg bg-[#3E5F4D] text-white">
                              {a.teamName}
                            </span>
                            <h3 className="text-base font-bold text-[#1D2B24] mt-1.5">
                              {a.opportunityTitle}
                            </h3>
                            <p className="text-xs text-[#55645C] mt-0.5">
                              {a.eventDate} · {a.startTime}–{a.endTime} · {a.location}, {a.district}
                            </p>
                          </div>
                          {a.attendance && (
                            <span
                              className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                                STATUS_BADGE[a.attendance.attendanceStatus] || 'bg-[#FAF8F4]'
                              }`}
                            >
                              {labelStatus(a.attendance.attendanceStatus)}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <div className="bg-[#FAF8F4] border border-[#E6E2D8] rounded-xl p-3">
                            <p className="font-semibold text-[#1D2B24] mb-1">
                              {isBn ? 'দায়িত্বসমূহ' : 'Assigned Responsibilities'}
                            </p>
                            <p className="text-[#43524A]">{a.roleNotes || a.responsibilities}</p>
                          </div>
                          <div className="bg-[#F4EBDD]/60 border border-[#D8C7A6] rounded-xl p-3">
                            <p className="font-semibold text-[#1D2B24] mb-1">
                              {isBn ? 'অনুমোদিত সমন্বয়কের যোগাযোগ' : 'Authorized Coordinator Contact'}
                            </p>
                            <p className="text-[#43524A]">
                              {a.coordinatorName} · {a.coordinatorPhone}
                              {a.coordinatorEmail ? ` · ${a.coordinatorEmail}` : ''}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* MY ATTENDANCE */}
              {subTab === 'attendance' && (
                <div className="space-y-4">
                  {dash.assignments.length === 0 ? (
                    <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-sm text-[#5C6B62]">
                      {isBn ? 'উপস্থিতি রেকর্ড করার মতো কোনো অ্যাসাইনমেন্ট নেই।' : 'No assigned activities to record attendance for yet.'}
                    </div>
                  ) : (
                    dash.assignments.map((a) => {
                      const att = a.attendance;
                      const draft = hoursDraft[a.id] ?? {
                        hours: String(att?.submittedHours || 4),
                        report: att?.completionReport || '',
                      };
                      const locked = att?.reviewStatus === 'approved';
                      return (
                        <div
                          key={a.id}
                          className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h3 className="text-sm font-bold text-[#1D2B24]">{a.opportunityTitle}</h3>
                              <p className="text-xs text-[#5C6B62]">
                                {a.teamName} · {a.eventDate} ({a.startTime}–{a.endTime})
                              </p>
                            </div>
                            <div className="flex items-center gap-2 text-xs">
                              <span
                                className={`px-2.5 py-1 rounded-lg border font-semibold ${
                                  STATUS_BADGE[att?.attendanceStatus || 'scheduled'] || 'bg-[#FAF8F4]'
                                }`}
                              >
                                {labelStatus(att?.attendanceStatus || 'scheduled')}
                              </span>
                              <span
                                className={`px-2.5 py-1 rounded-lg border font-semibold ${
                                  STATUS_BADGE[att?.reviewStatus || 'not_submitted'] || 'bg-[#FAF8F4]'
                                }`}
                              >
                                {isBn ? 'ঘণ্টা যাচাই:' : 'Hours:'}{' '}
                                {labelStatus(att?.reviewStatus || 'not_submitted')}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={locked}
                              onClick={() => handleAttendanceAction(a.id, 'check_in')}
                              className="px-3.5 py-2 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                            >
                              {isBn ? 'চেক-ইন করুন' : 'Check In'}
                            </button>
                            <button
                              type="button"
                              disabled={locked}
                              onClick={() => handleAttendanceAction(a.id, 'check_out')}
                              className="px-3.5 py-2 rounded-xl border border-[#3E5F4D] text-[#3E5F4D] bg-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                            >
                              {isBn ? 'চেক-আউট করুন' : 'Check Out'}
                            </button>
                            {att?.checkInAt && (
                              <span className="inline-flex items-center gap-1 text-xs text-[#55645C] px-2">
                                <Clock className="w-3.5 h-3.5" />
                                In: {new Date(att.checkInAt).toLocaleTimeString()}
                                {att.checkOutAt
                                  ? ` · Out: ${new Date(att.checkOutAt).toLocaleTimeString()}`
                                  : ''}
                              </span>
                            )}
                          </div>

                          {!locked ? (
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-[#EFECE4]">
                              <div className="md:col-span-3">
                                <label
                                  htmlFor={`hrs-${a.id}`}
                                  className="block text-xs font-semibold text-[#3C4B42] mb-1"
                                >
                                  {isBn ? 'সম্পন্ন ঘণ্টা' : 'Completed hours'}
                                </label>
                                <input
                                  id={`hrs-${a.id}`}
                                  type="number"
                                  step="0.5"
                                  min="0.5"
                                  max="24"
                                  value={draft.hours}
                                  onChange={(e) =>
                                    setHoursDraft((prev) => ({
                                      ...prev,
                                      [a.id]: { ...draft, hours: e.target.value },
                                    }))
                                  }
                                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm tabular-nums"
                                />
                              </div>
                              <div className="md:col-span-6">
                                <label
                                  htmlFor={`rep-${a.id}`}
                                  className="block text-xs font-semibold text-[#3C4B42] mb-1"
                                >
                                  {isBn ? 'কার্যক্রম সমাপ্তি প্রতিবেদন' : 'Completion report'}
                                </label>
                                <input
                                  id={`rep-${a.id}`}
                                  type="text"
                                  placeholder={
                                    isBn
                                      ? 'সম্পন্ন কাজের সংক্ষিপ্ত বিবরণ লিখুন'
                                      : 'Brief summary of tasks completed on site'
                                  }
                                  value={draft.report}
                                  onChange={(e) =>
                                    setHoursDraft((prev) => ({
                                      ...prev,
                                      [a.id]: { ...draft, report: e.target.value },
                                    }))
                                  }
                                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                                />
                              </div>
                              <div className="md:col-span-3">
                                <button
                                  type="button"
                                  onClick={() => handleAttendanceAction(a.id, 'submit_hours')}
                                  className="w-full py-2 px-3 rounded-xl bg-[#6F8F7B] text-white text-xs font-semibold hover:bg-[#3E5F4D] cursor-pointer"
                                >
                                  {isBn ? 'ঘণ্টা জমা দিন' : 'Submit Hours'}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs font-semibold text-[#234131] flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4 text-[#3E5F4D]" />
                              {isBn
                                ? `সমন্বয়ক কর্তৃক ${att.approvedHours} ঘণ্টা অনুমোদিত হয়েছে।`
                                : `Verified & approved by coordinator: ${att.approvedHours} hours.`}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* MY APPLICATIONS */}
              {subTab === 'applications' && (
                <div className="bg-white border border-[#E6E2D8] rounded-2xl overflow-hidden">
                  {dash.applications.length === 0 ? (
                    <p className="p-6 text-sm text-[#5C6B62]">
                      {isBn ? 'এখনো কোনো আবেদন জমা হয়নি।' : 'No volunteer applications submitted yet.'}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm border-collapse">
                        <thead>
                          <tr className="bg-[#F4EBDD]/70 text-xs uppercase text-[#43524A]">
                            <th className="py-3 px-4">{isBn ? 'কার্যক্রম' : 'Opportunity'}</th>
                            <th className="py-3 px-4">{isBn ? 'শিফট' : 'Shift'}</th>
                            <th className="py-3 px-4">{isBn ? 'অবস্থা' : 'Status'}</th>
                            <th className="py-3 px-4 text-right">{isBn ? 'অ্যাকশন' : 'Action'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFECE4]">
                          {dash.applications.map((app) => (
                            <tr key={app.id}>
                              <td className="py-3 px-4">
                                <p className="font-semibold text-[#1D2B24]">{app.opportunityTitle}</p>
                                <p className="text-xs text-[#5C6B62]">
                                  {app.eventDate} · {app.district}
                                </p>
                              </td>
                              <td className="py-3 px-4 text-xs text-[#43524A]">
                                {app.selectedShift || 'Standard'}
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                                    STATUS_BADGE[app.status] || 'bg-[#FAF8F4]'
                                  }`}
                                >
                                  {labelStatus(app.status)}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right">
                                {(app.status === 'pending' || app.status === 'approved') && (
                                  <button
                                    type="button"
                                    onClick={() => handleWithdraw(app.id)}
                                    className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-800 text-xs font-semibold cursor-pointer"
                                  >
                                    {isBn ? 'প্রত্যাহার' : 'Withdraw'}
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* MY HISTORY */}
              {subTab === 'history' && (
                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-3">
                  <h3 className="text-base font-bold text-[#1D2B24]">
                    {isBn ? 'যাচাইকৃত স্বেচ্ছাসেবা ইতিহাস' : 'Verified Volunteering History'}
                  </h3>
                  {dash.history.length === 0 ? (
                    <p className="text-sm text-[#5C6B62]">
                      {isBn
                        ? 'সমন্বয়ক কর্তৃক ঘণ্টা অনুমোদনের পর সম্পন্ন কার্যক্রম এখানে দেখা যাবে।'
                        : 'Completed activities appear here once your coordinator verifies your hours.'}
                    </p>
                  ) : (
                    <div className="divide-y divide-[#EFECE4]">
                      {dash.history.map((h) => (
                        <div key={h.id} className="py-3 flex items-center justify-between gap-4">
                          <div>
                            <p className="text-sm font-semibold text-[#1D2B24]">{h.opportunityTitle}</p>
                            <p className="text-xs text-[#5C6B62]">
                              {h.eventDate} · {h.completionReport || 'Completed'}
                            </p>
                          </div>
                          <span className="text-sm font-bold text-[#3E5F4D] tabular-nums">
                            {h.approvedHours}h
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* MY PROFILE */}
              {subTab === 'profile' && (
                <form
                  onSubmit={(e) => handleRegisterOrUpdate(e, true)}
                  className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4"
                >
                  <h3 className="text-base font-bold text-[#1D2B24]">
                    {isBn ? 'স্বেচ্ছাসেবক প্রোফাইল ও প্রাপ্যতা হালনাগাদ' : 'Update Volunteer Profile & Availability'}
                  </h3>
                  <VolunteerProfileFields form={regForm} setForm={setRegForm} isBn={isBn} />
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="px-5 py-2.5 rounded-xl bg-[#3E5F4D] text-white text-sm font-semibold hover:bg-[#2F5241] disabled:opacity-50 cursor-pointer"
                  >
                    {savingProfile
                      ? isBn
                        ? 'সংরক্ষণ হচ্ছে...'
                        : 'Saving...'
                      : isBn
                      ? 'পরিবর্তন সংরক্ষণ করুন'
                      : 'Save Profile Changes'}
                  </button>
                </form>
              )}

              {/* DIGITAL VOLUNTEER ID, QR ATTENDANCE CHECK-IN/OUT & VERIFIED CERTIFICATES */}
              <VolunteerCredentialsSection
                profile={dash.profile}
                approvedHours={dash.stats.approvedHours}
                language={language}
                onNavigate={navigate}
                onAttendanceUpdated={loadDashboard}
              />
            </>
          )}
        </div>
      )}

      {/* TAB 3: VOLUNTEER REGISTRATION */}
      {activeTab === 'register' && (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 max-w-3xl space-y-5">
          <div>
            <h2 className="text-xl font-bold text-[#1D2B24]">
              {isBn ? 'স্বেচ্ছাসেবক নিবন্ধন ফর্ম' : 'Volunteer Registration'}
            </h2>
            <p className="text-xs text-[#5C6B62] mt-1">
              {isBn
                ? 'আপনার তথ্য যাচাইয়ের পর অনন্য Volunteer ID সক্রিয় হবে এবং আপনি কার্যক্রমে যোগ দিতে পারবেন।'
                : 'Submit your details to generate your Volunteer ID. Only administrator-approved volunteers can be assigned to activities.'}
            </p>
          </div>
          {!user ? (
            <div className="p-4 rounded-xl bg-[#F4EBDD] text-sm text-[#1D2B24] space-y-2">
              <p>{isBn ? 'নিবন্ধনের আগে অ্যাকাউন্টে সাইন ইন করুন।' : 'Please sign in or create an account before registering as a volunteer.'}</p>
              <button
                type="button"
                onClick={() => navigate('/login?redirect=/volunteers?tab=register')}
                className="px-4 py-2 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold cursor-pointer"
              >
                {isBn ? 'সাইন ইন করুন' : 'Sign in'}
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => handleRegisterOrUpdate(e, false)} className="space-y-4">
              <VolunteerProfileFields form={regForm} setForm={setRegForm} isBn={isBn} />
              <button
                type="submit"
                disabled={savingProfile}
                className="px-6 py-3 rounded-xl bg-[#3E5F4D] text-white text-sm font-semibold hover:bg-[#2F5241] disabled:opacity-50 cursor-pointer"
              >
                {savingProfile
                  ? isBn
                    ? 'জমা হচ্ছে...'
                    : 'Submitting...'
                  : isBn
                  ? 'স্বেচ্ছাসেবক হিসেবে নিবন্ধন করুন'
                  : 'Submit Volunteer Registration'}
              </button>
            </form>
          )}
        </div>
      )}

      {/* OPPORTUNITY DETAILS & APPLY MODAL */}
      {selectedOpp && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="opp-detail-title"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-lg bg-[#F4EBDD] text-[#3E5F4D]">
                  {selectedOpp.category}
                </span>
                <h2 id="opp-detail-title" className="text-xl font-bold text-[#1D2B24] mt-1.5">
                  {selectedOpp.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOpp(null)}
                aria-label="Close opportunity dialog"
                className="p-2 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-[#43524A] leading-relaxed">{selectedOpp.description}</p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#FAF8F4] border border-[#E6E2D8] rounded-xl p-4">
              <p>
                <strong>{isBn ? 'স্থান:' : 'Location:'}</strong> {selectedOpp.location},{' '}
                {selectedOpp.area ? `${selectedOpp.area}, ` : ''}
                {selectedOpp.district}
              </p>
              <p>
                <strong>{isBn ? 'সময়সূচী:' : 'Schedule:'}</strong> {selectedOpp.eventDate} (
                {selectedOpp.startTime}–{selectedOpp.endTime})
              </p>
              <p>
                <strong>{isBn ? 'প্রয়োজনীয় দক্ষতা:' : 'Required Skills:'}</strong>{' '}
                {selectedOpp.requiredSkills || 'Open to all'}
              </p>
              <p>
                <strong>{isBn ? 'যোগ্যতা:' : 'Eligibility:'}</strong>{' '}
                {selectedOpp.eligibility || 'Approved volunteers'}
              </p>
              <p>
                <strong>{isBn ? 'সমন্বয়ক:' : 'Coordinator:'}</strong> {selectedOpp.coordinatorName}
              </p>
              <p>
                <strong>{isBn ? 'ধারণক্ষমতা:' : 'Capacity:'}</strong> {selectedOpp.assignedCount}/
                {selectedOpp.requiredVolunteers} {isBn ? 'নিযুক্ত' : 'assigned'}
              </p>
            </div>

            {selectedOpp.responsibilities && (
              <div className="text-xs text-[#43524A]">
                <p className="font-semibold text-[#1D2B24] mb-1">
                  {isBn ? 'দায়িত্বসমূহ' : 'Responsibilities'}
                </p>
                <p>{selectedOpp.responsibilities}</p>
              </div>
            )}

            {selectedOpp.teams.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#1D2B24]">
                  {isBn ? 'টিম বিভাজন' : 'Team Structure'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {selectedOpp.teams.map((tm) => (
                    <span
                      key={tm.teamName}
                      className="text-xs px-2.5 py-1 rounded-lg bg-[#AFC8B4]/30 text-[#1D2B24]"
                    >
                      {tm.teamName}: {tm.requiredCount}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleApply} className="space-y-3 pt-3 border-t border-[#EFECE4]">
              {selectedOpp.shifts.length > 0 && (
                <div>
                  <label htmlFor="apply-shift" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                    {isBn ? 'পছন্দের শিফট নির্বাচন করুন' : 'Select preferred shift'}
                  </label>
                  <select
                    id="apply-shift"
                    value={applyShift}
                    onChange={(e) => setApplyShift(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                  >
                    {selectedOpp.shifts.map((sh) => (
                      <option key={sh} value={sh}>
                        {sh}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label htmlFor="apply-msg" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  {isBn ? 'আপনার অভিজ্ঞতা বা আবেদন বার্তা' : 'Experience / Application message'}
                </label>
                <textarea
                  id="apply-msg"
                  rows={3}
                  value={applyMsg}
                  onChange={(e) => setApplyMsg(e.target.value)}
                  placeholder={
                    isBn
                      ? 'আপনার পূর্ববর্তী অভিজ্ঞতা বা কেন যোগ দিতে চান তা লিখুন...'
                      : 'Share relevant experience or preferred role...'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                />
              </div>

              {applyFeedback && (
                <p
                  role={applyFeedback.type === 'err' ? 'alert' : 'status'}
                  className={`text-xs p-3 rounded-xl ${
                    applyFeedback.type === 'ok'
                      ? 'bg-[#AFC8B4]/35 text-[#1D2B24]'
                      : 'bg-red-50 text-red-800'
                  }`}
                >
                  {applyFeedback.text}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedOpp(null)}
                  className="px-4 py-2 rounded-xl border border-[#DDD8CC] text-xs font-semibold text-[#43524A] cursor-pointer"
                >
                  {isBn ? 'বন্ধ করুন' : 'Close'}
                </button>
                <button
                  type="submit"
                  disabled={submittingApply || selectedOpp.status !== 'published'}
                  className="px-5 py-2 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold hover:bg-[#2F5241] disabled:opacity-50 cursor-pointer"
                >
                  {submittingApply
                    ? isBn
                      ? 'জমা হচ্ছে...'
                      : 'Submitting...'
                    : isBn
                    ? 'আবেদন জমা দিন'
                    : 'Submit Application'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function VolunteerProfileFields({
  form,
  setForm,
  isBn,
}: {
  form: {
    fullName: string;
    phone: string;
    email: string;
    district: string;
    workingArea: string;
    skills: string;
    interests: string;
    availableDays: string;
    availableTimes: string;
    emergencyContact: string;
    intro: string;
    profilePictureUrl: string;
  };
  setForm: React.Dispatch<React.SetStateAction<typeof form>>;
  isBn: boolean;
}) {
  const upd = (key: keyof typeof form, val: string) =>
    setForm((prev) => ({ ...prev, [key]: val }));

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
      <div>
        <label htmlFor="vf-name" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'পূর্ণ নাম *' : 'Full name *'}
        </label>
        <input
          id="vf-name"
          required
          value={form.fullName}
          onChange={(e) => upd('fullName', e.target.value)}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="vf-phone" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'ফোন নম্বর *' : 'Phone number *'}
        </label>
        <input
          id="vf-phone"
          required
          value={form.phone}
          onChange={(e) => upd('phone', e.target.value)}
          placeholder="+88017..."
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="vf-email" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'ইমেইল *' : 'Email address *'}
        </label>
        <input
          id="vf-email"
          type="email"
          required
          value={form.email}
          onChange={(e) => upd('email', e.target.value)}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="vf-district" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'জেলা *' : 'District *'}
        </label>
        <input
          id="vf-district"
          required
          value={form.district}
          onChange={(e) => upd('district', e.target.value)}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="vf-area" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'পছন্দের কাজের এলাকা *' : 'Preferred working area *'}
        </label>
        <input
          id="vf-area"
          required
          value={form.workingArea}
          onChange={(e) => upd('workingArea', e.target.value)}
          placeholder="e.g. Mirpur, Dhanmondi"
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="vf-emergency" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'জরুরি যোগাযোগ' : 'Emergency contact'}
        </label>
        <input
          id="vf-emergency"
          value={form.emergencyContact}
          onChange={(e) => upd('emergencyContact', e.target.value)}
          placeholder="+88017... (Relation)"
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="vf-skills" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'দক্ষতা ও অভিজ্ঞতা' : 'Skills & experience'}
        </label>
        <input
          id="vf-skills"
          value={form.skills}
          onChange={(e) => upd('skills', e.target.value)}
          placeholder="First Aid, Logistics, Teaching"
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="vf-interests" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'আগ্রহের ক্ষেত্র' : 'Areas of interest'}
        </label>
        <input
          id="vf-interests"
          value={form.interests}
          onChange={(e) => upd('interests', e.target.value)}
          placeholder="Food Distribution, Medical Camp"
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="vf-days" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'উপলব্ধ দিন' : 'Available days'}
        </label>
        <input
          id="vf-days"
          value={form.availableDays}
          onChange={(e) => upd('availableDays', e.target.value)}
          placeholder="Friday, Saturday"
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="vf-times" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'উপলব্ধ সময়' : 'Available times'}
        </label>
        <input
          id="vf-times"
          value={form.availableTimes}
          onChange={(e) => upd('availableTimes', e.target.value)}
          placeholder="09:00 AM - 05:00 PM"
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="vf-intro" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'সংক্ষিপ্ত পরিচিতি' : 'Short introduction'}
        </label>
        <textarea
          id="vf-intro"
          rows={2}
          value={form.intro}
          onChange={(e) => upd('intro', e.target.value)}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="vf-pic" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'প্রোফাইল ছবির লিংক (ঐচ্ছিক)' : 'Profile picture URL (optional)'}
        </label>
        <input
          id="vf-pic"
          type="url"
          value={form.profilePictureUrl}
          onChange={(e) => upd('profilePictureUrl', e.target.value)}
          placeholder="https://..."
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
    </div>
  );
}
