import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Droplets,
  Hospital,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError } from '../services/api';
import {
  BD_DIVISIONS,
  BLOOD_GROUPS,
  BloodDonationRecord,
  BloodDonorProfile,
  BloodGroup,
  BloodRequest,
  computeBloodRequestProgress,
  DonorAvailabilityStatus,
  DonorContactRequest,
} from '../domain/blood';
import { BloodDirectoryAndCampsSection } from '../components/BloodDirectoryAndCampsSection';

interface DonorDashboardPayload {
  profile: BloodDonorProfile | null;
  stats: {
    totalVerifiedDonations: number;
    pendingRequests: number;
    acceptedRequests: number;
  };
  incomingRequests: DonorContactRequest[];
  donationHistory: BloodDonationRecord[];
}

type BloodTab = 'search' | 'requests' | 'donor' | 'directory';

const REQ_BADGE: Record<string, string> = {
  pending_review: 'bg-[#F4EBDD] text-[#6B4E21] border-[#D8C7A6]',
  approved: 'bg-[#AFC8B4]/40 text-[#1D2B24] border-[#6F8F7B]',
  searching: 'bg-[#AFC8B4]/40 text-[#1D2B24] border-[#6F8F7B]',
  donor_contacted: 'bg-[#F4EBDD] text-[#3E5F4D] border-[#D8C7A6]',
  donor_confirmed: 'bg-[#6F8F7B] text-white border-[#6F8F7B]',
  partially_fulfilled: 'bg-[#6F8F7B] text-white border-[#6F8F7B]',
  fulfilled: 'bg-[#3E5F4D] text-white border-[#3E5F4D]',
  cancelled: 'bg-[#EFECE4] text-[#55645C] border-[#DDD8CC]',
  rejected: 'bg-red-50 text-red-800 border-red-200',
  verified: 'bg-[#AFC8B4]/40 text-[#1D2B24] border-[#6F8F7B]',
  available: 'bg-[#AFC8B4]/40 text-[#1D2B24] border-[#6F8F7B]',
  temporarily_unavailable: 'bg-[#F4EBDD] text-[#6B4E21] border-[#D8C7A6]',
  inactive: 'bg-[#EFECE4] text-[#55645C] border-[#DDD8CC]',
  pending: 'bg-[#F4EBDD] text-[#6B4E21] border-[#D8C7A6]',
  accepted: 'bg-[#3E5F4D] text-white border-[#3E5F4D]',
  declined: 'bg-red-50 text-red-800 border-red-200',
  completed: 'bg-[#3E5F4D] text-white border-[#3E5F4D]',
};

function labelText(s: string): string {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function BloodDonationPage() {
  const { user, language, navigate } = useApp();
  const isBn = language === 'bn';

  const initialTab = (() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'search' || t === 'requests' || t === 'donor' || t === 'directory') return t;
    return 'search';
  })();

  const [activeTab, setActiveTab] = useState<BloodTab>(initialTab);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Search Donors state
  const [bloodGroupFilter, setBloodGroupFilter] = useState('');
  const [includeCompatible, setIncludeCompatible] = useState(false);
  const [divisionFilter, setDivisionFilter] = useState('all');
  const [districtFilter, setDistrictFilter] = useState('');
  const [upazilaFilter, setUpazilaFilter] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState('available');
  const [searchPage, setSearchPage] = useState(1);
  const [searchTotalPages, setSearchTotalPages] = useState(1);
  const [donors, setDonors] = useState<BloodDonorProfile[]>([]);
  const [searchLoading, setSearchLoading] = useState(true);
  const [disclaimer, setDisclaimer] = useState('');

  // Contact Donor modal state
  const [contactTarget, setContactTarget] = useState<BloodDonorProfile | null>(null);
  const [contactReqId, setContactReqId] = useState('');
  const [contactNote, setContactNote] = useState('');

  // My Blood Requests state
  const [myRequests, setMyRequests] = useState<BloodRequest[]>([]);
  const [contactsByReq, setContactsByReq] = useState<Record<number, DonorContactRequest[]>>({});
  const [reqForm, setReqForm] = useState({
    bloodGroup: 'B+' as BloodGroup,
    unitsNeeded: '1',
    patientName: '',
    hospitalName: '',
    hospitalAddress: '',
    district: 'Dhaka',
    requiredDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    requiredTime: '10:00',
    contactName: '',
    contactPhone: '',
    urgency: 'emergency' as 'emergency' | 'normal',
    notes: '',
  });
  const [submittingReq, setSubmittingReq] = useState(false);

  // Donor Dashboard state
  const [donorDash, setDonorDash] = useState<DonorDashboardPayload | null>(null);
  const [donorForm, setDonorForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    bloodGroup: 'B+' as BloodGroup,
    division: 'Dhaka',
    district: 'Dhaka',
    upazila: '',
    area: '',
    lastDonationDate: '',
    availabilityStatus: 'available' as DonorAvailabilityStatus,
    allowRequests: true,
    notifyInApp: true,
    emergencyContact: '',
  });
  const [savingDonor, setSavingDonor] = useState(false);
  const [responseNote, setResponseNote] = useState<Record<number, string>>({});

  const loadDonors = useCallback(async () => {
    setSearchLoading(true);
    try {
      const qs = new URLSearchParams();
      if (bloodGroupFilter) qs.set('bloodGroup', bloodGroupFilter);
      if (includeCompatible) qs.set('includeCompatible', 'true');
      if (divisionFilter !== 'all') qs.set('division', divisionFilter);
      if (districtFilter.trim()) qs.set('district', districtFilter.trim());
      if (upazilaFilter.trim()) qs.set('upazila', upazilaFilter.trim());
      if (areaFilter.trim()) qs.set('area', areaFilter.trim());
      if (availabilityFilter !== 'all') qs.set('availability', availabilityFilter);
      qs.set('page', String(searchPage));
      qs.set('limit', '9');

      const res = await apiRequest<{
        donors: BloodDonorProfile[];
        totalPages: number;
        medicalDisclaimer: string;
      }>(`/api/v1/blood/donors/search?${qs.toString()}`);
      setDonors(res.donors);
      setSearchTotalPages(res.totalPages);
      setDisclaimer(res.medicalDisclaimer);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to search blood donors.',
      });
    } finally {
      setSearchLoading(false);
    }
  }, [
    bloodGroupFilter,
    includeCompatible,
    divisionFilter,
    districtFilter,
    upazilaFilter,
    areaFilter,
    availabilityFilter,
    searchPage,
  ]);

  const loadMyRequests = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<{
        requests: BloodRequest[];
        contactsByRequestId: Record<number, DonorContactRequest[]>;
      }>('/api/v1/blood/requests/mine');
      setMyRequests(res.requests);
      setContactsByReq(res.contactsByRequestId);
      setReqForm((prev) => ({
        ...prev,
        contactName: prev.contactName || user.name,
        contactPhone: prev.contactPhone || user.phone || '',
      }));
    } catch {
      // handled on action
    }
  }, [user]);

  const loadDonorDash = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<DonorDashboardPayload>('/api/v1/blood/donor/dashboard');
      setDonorDash(res);
      if (res.profile) {
        setDonorForm({
          fullName: res.profile.fullName,
          phone: res.profile.phone || '',
          email: res.profile.email || '',
          bloodGroup: res.profile.bloodGroup,
          division: res.profile.division,
          district: res.profile.district,
          upazila: res.profile.upazila,
          area: res.profile.area,
          lastDonationDate: res.profile.lastDonationDate || '',
          availabilityStatus: res.profile.availabilityStatus,
          allowRequests: res.profile.allowRequests,
          notifyInApp: res.profile.notifyInApp,
          emergencyContact: res.profile.emergencyContact || '',
        });
      } else {
        setDonorForm((prev) => ({
          ...prev,
          fullName: prev.fullName || user.name,
          email: prev.email || user.email,
          phone: prev.phone || user.phone || '',
        }));
      }
    } catch {
      // ignore initial
    }
  }, [user]);

  useEffect(() => {
    loadDonors();
  }, [loadDonors]);

  useEffect(() => {
    if (user) {
      loadMyRequests();
      loadDonorDash();
    }
  }, [user, loadMyRequests, loadDonorDash]);

  const handleCreateBloodRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      navigate('/login?redirect=/blood?tab=requests');
      return;
    }
    setSubmittingReq(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ request: BloodRequest }>('/api/v1/blood/requests', {
        method: 'POST',
        body: JSON.stringify({
          ...reqForm,
          unitsNeeded: Number(reqForm.unitsNeeded),
        }),
      });
      setFeedback({
        type: 'ok',
        text: isBn
          ? `রক্তের অনুরোধ (${res.request.requestCode}) জমা হয়েছে এবং সমন্বয়ক দলের পর্যালোচনার জন্য পাঠানো হয়েছে।`
          : `Blood request ${res.request.requestCode} submitted and sent to the coordination team for review.`,
      });
      setReqForm((prev) => ({
        ...prev,
        patientName: '',
        hospitalName: '',
        hospitalAddress: '',
        notes: '',
      }));
      await loadMyRequests();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to submit blood request.',
      });
    } finally {
      setSubmittingReq(false);
    }
  };

  const handleSendContactRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactTarget) return;
    if (!user) {
      navigate('/login?redirect=/blood');
      return;
    }
    setFeedback(null);
    try {
      await apiRequest('/api/v1/blood/contact-requests', {
        method: 'POST',
        body: JSON.stringify({
          bloodRequestId: Number(contactReqId),
          donorId: contactTarget.id,
          note: contactNote,
        }),
      });
      setFeedback({
        type: 'ok',
        text: isBn
          ? `${contactTarget.donorCode} এর কাছে যোগাযোগের অনুরোধ পাঠানো হয়েছে। দাতা সম্মতি দিলে অনুমোদিত যোগাযোগ নম্বর দেখা যাবে।`
          : `Consent-based contact request sent to ${contactTarget.donorCode}. Once the donor accepts, authorized contact info will appear on your Blood Request Tracker.`,
      });
      setContactTarget(null);
      setContactNote('');
      await loadMyRequests();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to send contact request.',
      });
    }
  };

  const handleRequesterUpdate = async (
    requestId: number,
    action: 'cancel' | 'close' | 'update_received',
    unitsConfirmed?: number,
  ) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/v1/blood/requests/${requestId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action, unitsConfirmed }),
      });
      setFeedback({
        type: 'ok',
        text: isBn ? 'রক্তের অনুরোধ হালনাগাদ হয়েছে।' : 'Blood request status updated.',
      });
      await loadMyRequests();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to update blood request.',
      });
    }
  };

  const handleSaveDonorProfile = async (e: React.FormEvent, isUpdate: boolean) => {
    e.preventDefault();
    if (!user) {
      navigate('/login?redirect=/blood?tab=donor');
      return;
    }
    setSavingDonor(true);
    setFeedback(null);
    try {
      await apiRequest(isUpdate ? '/api/v1/blood/donor/profile' : '/api/v1/blood/donor/register', {
        method: isUpdate ? 'PATCH' : 'POST',
        body: JSON.stringify(donorForm),
      });
      await Promise.all([loadDonorDash(), loadDonors()]);
      setFeedback({
        type: 'ok',
        text: isUpdate
          ? isBn
            ? 'রক্তদাতা প্রোফাইল ও প্রাপ্যতা সংরক্ষিত হয়েছে।'
            : 'Blood donor profile and availability preferences saved.'
          : isBn
          ? 'রক্তদাতা হিসেবে নিবন্ধন সম্পন্ন হয়েছে! সমন্বয়ক যাচাইয়ের পর আপনার প্রোফাইল অনুসন্ধানে যুক্ত হবে।'
          : 'Blood donor registration completed! Once verified by a coordinator, your Donor ID will appear in privacy-safe search.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to save donor profile.',
      });
    } finally {
      setSavingDonor(false);
    }
  };

  const handleDonorRespond = async (contactRequestId: number, response: 'accepted' | 'declined') => {
    setFeedback(null);
    try {
      await apiRequest(`/api/v1/blood/contact-requests/${contactRequestId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ response, note: responseNote[contactRequestId] || '' }),
      });
      setFeedback({
        type: 'ok',
        text:
          response === 'accepted'
            ? isBn
              ? 'অনুরোধ গ্রহণ করা হয়েছে ও অনুমোদিত যোগাযোগ শেয়ার করার সম্মতি রেকর্ড হয়েছে। মনে রাখবেন: এটি রক্তদান সম্পন্ন হওয়ার প্রমাণ নয়।'
              : 'Request accepted and contact sharing consent recorded. Note: accepting does not automatically mark blood as donated.'
            : isBn
            ? 'অনুরোধ প্রত্যাখ্যান করা হয়েছে।'
            : 'Donation request declined.',
      });
      await loadDonorDash();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to record response.',
      });
    }
  };

  const activeApprovedRequests = myRequests.filter(
    (r) => !['pending_review', 'rejected', 'cancelled', 'fulfilled'].includes(r.status),
  );

  return (
    <div className="space-y-6">
      {/* Page Header & Tabs */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#3E5F4D]">
            {isBn ? 'মানবসেতু · রক্তদান নেটওয়ার্ক' : 'Community Health · Blood Donation Network'}
          </p>
          <h1 className="text-3xl font-bold text-[#1D2B24] mt-1">
            {isBn ? 'রক্তদাতা খুঁজুন ও রক্তের অনুরোধ করুন' : 'Find Blood Donors & Coordinate Requests'}
          </h1>
          <p className="text-sm text-[#5C6B62] mt-1 max-w-2xl">
            {isBn
              ? 'দাতার ব্যক্তিগত নম্বর গোপন রেখে নিরাপদ ও সম্মতি-ভিত্তিক প্রক্রিয়ায় উপযুক্ত রক্তদাতা খুঁজুন, রক্তের অনুরোধ ট্র্যাক করুন বা রক্তদাতা হিসেবে নিবন্ধন করুন।'
              : 'Search verified donors by blood group and location without exposing private phone numbers, submit and track blood requests, or manage your blood donor dashboard independently.'}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Blood donation workspace tabs"
          className="inline-flex flex-wrap xl:flex-nowrap shrink-0 gap-1 bg-white border border-[#E6E2D8] rounded-2xl p-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'search'}
            onClick={() => setActiveTab('search')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'search' ? 'bg-[#3E5F4D] text-white' : 'text-[#43524A] hover:bg-[#F4EBDD]'
            }`}
          >
            {isBn ? 'রক্তদাতা খুঁজুন' : 'Find Blood Donors'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'requests'}
            onClick={() => setActiveTab('requests')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'requests' ? 'bg-[#3E5F4D] text-white' : 'text-[#43524A] hover:bg-[#F4EBDD]'
            }`}
          >
            {isBn ? 'রক্তের অনুরোধ ও ট্র্যাকিং' : 'Request Blood & Track'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'donor'}
            onClick={() => setActiveTab('donor')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'donor' ? 'bg-[#3E5F4D] text-white' : 'text-[#43524A] hover:bg-[#F4EBDD]'
            }`}
          >
            {isBn ? 'আমার রক্তদাতা ড্যাশবোর্ড' : 'My Donor Dashboard'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'directory'}
            onClick={() => setActiveTab('directory')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'directory' ? 'bg-[#9E2A2B] text-white' : 'text-[#43524A] hover:bg-[#F4EBDD]'
            }`}
          >
            {isBn ? 'ক্যাম্প ও হাসপাতাল ডিরেক্টরি' : 'Camps & Hospitals'}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl px-4 py-3 text-sm border ${
            feedback.type === 'ok'
              ? 'bg-[#AFC8B4]/30 border-[#6F8F7B] text-[#1D2B24]'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB 1: PRIVACY-SAFE DONOR SEARCH */}
      {activeTab === 'search' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div>
                <label htmlFor="bd-group" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  {isBn ? 'রক্তের গ্রুপ' : 'Blood group'}
                </label>
                <select
                  id="bd-group"
                  value={bloodGroupFilter}
                  onChange={(e) => {
                    setBloodGroupFilter(e.target.value);
                    setSearchPage(1);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-semibold"
                >
                  <option value="">{isBn ? 'সব গ্রুপ' : 'All groups'}</option>
                  {BLOOD_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="bd-div" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  {isBn ? 'বিভাগ' : 'Division'}
                </label>
                <select
                  id="bd-div"
                  value={divisionFilter}
                  onChange={(e) => {
                    setDivisionFilter(e.target.value);
                    setSearchPage(1);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                >
                  <option value="all">{isBn ? 'সব বিভাগ' : 'All divisions'}</option>
                  {BD_DIVISIONS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="bd-dist" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  {isBn ? 'জেলা' : 'District'}
                </label>
                <input
                  id="bd-dist"
                  type="text"
                  placeholder="Dhaka"
                  value={districtFilter}
                  onChange={(e) => {
                    setDistrictFilter(e.target.value);
                    setSearchPage(1);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                />
              </div>

              <div>
                <label htmlFor="bd-upa" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  {isBn ? 'উপজেলা / থানা' : 'Upazila'}
                </label>
                <input
                  id="bd-upa"
                  type="text"
                  placeholder="Mirpur"
                  value={upazilaFilter}
                  onChange={(e) => {
                    setUpazilaFilter(e.target.value);
                    setSearchPage(1);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                />
              </div>

              <div>
                <label htmlFor="bd-area" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  {isBn ? 'এলাকা' : 'Area'}
                </label>
                <input
                  id="bd-area"
                  type="text"
                  placeholder="Mirpur 10"
                  value={areaFilter}
                  onChange={(e) => {
                    setAreaFilter(e.target.value);
                    setSearchPage(1);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                />
              </div>

              <div>
                <label htmlFor="bd-avail" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                  {isBn ? 'প্রাপ্যতা' : 'Availability'}
                </label>
                <select
                  id="bd-avail"
                  value={availabilityFilter}
                  onChange={(e) => {
                    setAvailabilityFilter(e.target.value);
                    setSearchPage(1);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                >
                  <option value="available">{isBn ? 'উপলব্ধ' : 'Available'}</option>
                  <option value="all">{isBn ? 'সব অবস্থা' : 'All statuses'}</option>
                  <option value="temporarily_unavailable">
                    {isBn ? 'সাময়িকভাবে অনুপলব্ধ' : 'Temporarily Unavailable'}
                  </option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-[#3C4B42] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCompatible}
                  onChange={(e) => {
                    setIncludeCompatible(e.target.checked);
                    setSearchPage(1);
                  }}
                  className="w-4 h-4 accent-[#3E5F4D]"
                />
                <span>
                  {isBn
                    ? 'সামঞ্জস্যপূর্ণ রক্তের গ্রুপ অন্তর্ভুক্ত করুন (হাসপাতাল ক্রসম্যাচ আবশ্যক)'
                    : 'Include ABO/Rh compatible donor groups (hospital crossmatch required)'}
                </span>
              </label>

              <p className="text-[11px] text-[#5C6B62] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#3E5F4D]" />
                <span>
                  {isBn
                    ? 'দাতার ফোন নম্বর গোপন রাখা হয় — সম্মতির পরই অনুমোদিত যোগাযোগ শেয়ার করা হয়।'
                    : 'Private phone numbers are never publicly exposed; contact is shared only with donor consent.'}
                </span>
              </p>
            </div>
          </div>

          {disclaimer && (
            <div className="bg-[#F4EBDD]/70 border border-[#D8C7A6] rounded-xl px-4 py-2.5 text-xs text-[#43524A] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-[#8C6429] shrink-0 mt-0.5" />
              <span>{disclaimer}</span>
            </div>
          )}

          {searchLoading ? (
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
              {isBn ? 'রক্তদাতা খোঁজা হচ্ছে...' : 'Searching verified blood donors...'}
            </div>
          ) : donors.length === 0 ? (
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-center space-y-2">
              <Search className="w-6 h-6 text-[#6F8F7B] mx-auto" />
              <p className="text-sm font-semibold text-[#1D2B24]">
                {isBn ? 'এই ফিল্টারে কোনো রক্তদাতা পাওয়া যায়নি।' : 'No matching verified donors found.'}
              </p>
              <p className="text-xs text-[#5C6B62]">
                {isBn
                  ? 'উপযুক্ত রক্তদাতা পেতে রক্তের অনুরোধ জমা দিন অথবা ফিল্টার পরিবর্তন করুন।'
                  : 'Try enabling compatible groups, widening location, or submit a Blood Request for coordinator matching.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {donors.map((d) => (
                <div
                  key={d.id}
                  className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-red-50 border border-red-200 text-red-900 font-bold text-sm">
                        <Droplets className="w-4 h-4 text-red-700" />
                        {d.bloodGroup}
                      </span>
                      <span className="font-mono text-xs font-semibold text-[#43524A]">
                        {d.donorCode}
                      </span>
                    </div>

                    <div className="space-y-1 text-xs text-[#43524A]">
                      <p className="flex items-center gap-1.5 font-medium text-[#1D2B24]">
                        <MapPin className="w-3.5 h-3.5 text-[#6F8F7B]" />
                        <span>
                          {[d.area, d.upazila, d.district, d.division].filter(Boolean).join(', ')}
                        </span>
                      </p>
                      <p>
                        {isBn ? 'শেষ রক্তদান:' : 'Last donation:'}{' '}
                        {d.lastDonationDate || (isBn ? 'উল্লেখ নেই' : 'Not recorded')}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg border ${
                          REQ_BADGE[d.availabilityStatus] || 'bg-[#FAF8F4]'
                        }`}
                      >
                        {labelText(d.availabilityStatus)}
                      </span>
                      {d.intervalGuidance && (
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-lg border ${
                            d.intervalGuidance.eligibleByInterval
                              ? 'bg-[#AFC8B4]/25 border-[#6F8F7B]/40 text-[#234131]'
                              : 'bg-amber-50 border-amber-200 text-amber-900'
                          }`}
                        >
                          {d.intervalGuidance.eligibleByInterval
                            ? isBn
                              ? '৯০ দিনের বিরতি পূর্ণ'
                              : '90-day guidance met'
                            : `${d.intervalGuidance.daysRemaining}d wait guidance`}
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={d.availabilityStatus !== 'available'}
                    onClick={() => {
                      if (!user) {
                        navigate('/login?redirect=/blood');
                        return;
                      }
                      setContactTarget(d);
                      setContactReqId(
                        activeApprovedRequests[0] ? String(activeApprovedRequests[0].id) : '',
                      );
                    }}
                    className="w-full py-2.5 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold hover:bg-[#2F5241] disabled:opacity-40 cursor-pointer"
                  >
                    {isBn ? 'যোগাযোগের অনুরোধ পাঠান' : 'Request Contact (Consent-Based)'}
                  </button>
                </div>
              ))}
            </div>
          )}

          {searchTotalPages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                disabled={searchPage <= 1}
                onClick={() => setSearchPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                {isBn ? 'পূর্ববর্তী' : 'Previous'}
              </button>
              <span className="text-xs text-[#55645C] tabular-nums">
                {searchPage} / {searchTotalPages}
              </span>
              <button
                type="button"
                disabled={searchPage >= searchTotalPages}
                onClick={() => setSearchPage((p) => Math.min(searchTotalPages, p + 1))}
                className="px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                {isBn ? 'পরবর্তী' : 'Next'}
              </button>
            </div>
          )}

          {/* Public Verified Emergency Requests, Blood Donation Camps & Verified Hospital Directory */}
          <div className="pt-4 border-t border-[#E6E2D8]">
            <BloodDirectoryAndCampsSection
              isSignedIn={Boolean(user)}
              language={language}
              onNavigate={navigate}
            />
          </div>
        </div>
      )}

      {/* TAB 4: DEDICATED CAMPS, EMERGENCY FEED & HOSPITAL DIRECTORY */}
      {activeTab === 'directory' && (
        <BloodDirectoryAndCampsSection
          isSignedIn={Boolean(user)}
          language={language}
          onNavigate={navigate}
        />
      )}

      {/* TAB 2: REQUEST BLOOD & TRACK PROGRESS */}
      {activeTab === 'requests' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Submit Blood Request Form */}
          <div className="lg:col-span-5 bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-lg font-bold text-[#1D2B24]">
                {isBn ? 'রক্তের অনুরোধ জমা দিন' : 'Submit Blood Request'}
              </h2>
              <p className="text-xs text-[#5C6B62] mt-0.5">
                {isBn
                  ? 'অনুরোধ জমা দিলে অনন্য Blood Request ID তৈরি হবে এবং সমন্বয়ক দল উপযুক্ত রক্তদাতা খুঁজবে।'
                  : 'Generates a unique Blood Request ID and routes to the Blood Donation Coordination team for review and donor matching.'}
              </p>
            </div>

            {!user ? (
              <button
                type="button"
                onClick={() => navigate('/login?redirect=/blood?tab=requests')}
                className="w-full py-2.5 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold cursor-pointer"
              >
                {isBn ? 'অনুরোধ করতে সাইন ইন করুন' : 'Sign in to submit a blood request'}
              </button>
            ) : (
              <form onSubmit={handleCreateBloodRequest} className="space-y-3 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="br-group" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'প্রয়োজনীয় রক্তের গ্রুপ *' : 'Required blood group *'}
                    </label>
                    <select
                      id="br-group"
                      value={reqForm.bloodGroup}
                      onChange={(e) =>
                        setReqForm((p) => ({ ...p, bloodGroup: e.target.value as BloodGroup }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] font-semibold"
                    >
                      {BLOOD_GROUPS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="br-units" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'ব্যাগ / ইউনিট সংখ্যা *' : 'Units / bags needed *'}
                    </label>
                    <input
                      id="br-units"
                      type="number"
                      min={1}
                      max={20}
                      required
                      value={reqForm.unitsNeeded}
                      onChange={(e) => setReqForm((p) => ({ ...p, unitsNeeded: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="br-urg" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'জরুরি অবস্থা' : 'Urgency'}
                    </label>
                    <select
                      id="br-urg"
                      value={reqForm.urgency}
                      onChange={(e) =>
                        setReqForm((p) => ({
                          ...p,
                          urgency: e.target.value as 'emergency' | 'normal',
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                    >
                      <option value="emergency">{isBn ? 'জরুরি' : 'Emergency'}</option>
                      <option value="normal">{isBn ? 'সাধারণ' : 'Normal'}</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="br-pat" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'রোগীর নাম (ঐচ্ছিক)' : 'Patient name (optional)'}
                    </label>
                    <input
                      id="br-pat"
                      value={reqForm.patientName}
                      onChange={(e) => setReqForm((p) => ({ ...p, patientName: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="br-hosp" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                    {isBn ? 'হাসপাতালের নাম *' : 'Hospital name *'}
                  </label>
                  <input
                    id="br-hosp"
                    required
                    value={reqForm.hospitalName}
                    onChange={(e) => setReqForm((p) => ({ ...p, hospitalName: e.target.value }))}
                    placeholder="Dhaka Medical College Hospital"
                    className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="br-addr" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'হাসপাতালের ঠিকানা *' : 'Hospital address *'}
                    </label>
                    <input
                      id="br-addr"
                      required
                      value={reqForm.hospitalAddress}
                      onChange={(e) =>
                        setReqForm((p) => ({ ...p, hospitalAddress: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                    />
                  </div>
                  <div>
                    <label htmlFor="br-dist" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'জেলা *' : 'District *'}
                    </label>
                    <input
                      id="br-dist"
                      required
                      value={reqForm.district}
                      onChange={(e) => setReqForm((p) => ({ ...p, district: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="br-date" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'প্রয়োজনের তারিখ *' : 'Required date *'}
                    </label>
                    <input
                      id="br-date"
                      type="date"
                      required
                      value={reqForm.requiredDate}
                      onChange={(e) => setReqForm((p) => ({ ...p, requiredDate: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                    />
                  </div>
                  <div>
                    <label htmlFor="br-time" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'সময় *' : 'Required time *'}
                    </label>
                    <input
                      id="br-time"
                      type="time"
                      required
                      value={reqForm.requiredTime}
                      onChange={(e) => setReqForm((p) => ({ ...p, requiredTime: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="br-cname" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'যোগাযোগকারীর নাম *' : 'Contact person *'}
                    </label>
                    <input
                      id="br-cname"
                      required
                      value={reqForm.contactName}
                      onChange={(e) => setReqForm((p) => ({ ...p, contactName: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                    />
                  </div>
                  <div>
                    <label htmlFor="br-cphone" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                      {isBn ? 'ফোন নম্বর *' : 'Contact phone *'}
                    </label>
                    <input
                      id="br-cphone"
                      required
                      value={reqForm.contactPhone}
                      onChange={(e) => setReqForm((p) => ({ ...p, contactPhone: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="br-notes" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                    {isBn ? 'অতিরিক্ত তথ্য' : 'Additional information'}
                  </label>
                  <textarea
                    id="br-notes"
                    rows={2}
                    value={reqForm.notes}
                    onChange={(e) => setReqForm((p) => ({ ...p, notes: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submittingReq}
                  className="w-full py-2.5 rounded-xl bg-[#3E5F4D] text-white text-sm font-semibold hover:bg-[#2F5241] disabled:opacity-50 cursor-pointer"
                >
                  {submittingReq
                    ? isBn
                      ? 'জমা হচ্ছে...'
                      : 'Submitting...'
                    : isBn
                    ? 'রক্তের অনুরোধ জমা দিন'
                    : 'Submit Blood Request'}
                </button>
              </form>
            )}
          </div>

          {/* Track My Blood Requests */}
          <div className="lg:col-span-7 space-y-4">
            <h2 className="text-lg font-bold text-[#1D2B24]">
              {isBn ? 'আমার রক্তের অনুরোধ ট্র্যাকিং' : 'Track My Blood Requests'}
            </h2>
            {!user ? (
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-sm text-[#5C6B62]">
                {isBn ? 'আপনার অনুরোধ ট্র্যাক করতে সাইন ইন করুন।' : 'Sign in to view and track your submitted blood requests.'}
              </div>
            ) : myRequests.length === 0 ? (
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 text-sm text-[#5C6B62]">
                {isBn ? 'এখনো কোনো রক্তের অনুরোধ জমা দেওয়া হয়নি।' : 'You have not submitted any blood requests yet.'}
              </div>
            ) : (
              myRequests.map((r) => {
                const progress = computeBloodRequestProgress({
                  unitsNeeded: r.unitsNeeded,
                  unitsConfirmed: r.unitsConfirmed,
                  donorsContacted: r.donorsContactedCount ?? 0,
                  donorsAccepted: r.donorsAcceptedCount ?? 0,
                });
                const contacts = contactsByReq[r.id] || [];
                const canModify = !['fulfilled', 'cancelled', 'rejected'].includes(r.status);

                return (
                  <div
                    key={r.id}
                    className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-[#3E5F4D] text-white">
                            {r.requestCode}
                          </span>
                          <span className="text-xs font-bold px-2 py-0.5 rounded-lg bg-red-50 text-red-900 border border-red-200">
                            {r.bloodGroup}
                          </span>
                          {r.urgency === 'emergency' && (
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-red-700 text-white">
                              {isBn ? 'জরুরি' : 'EMERGENCY'}
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-bold text-[#1D2B24] mt-1.5 flex items-center gap-1.5">
                          <Hospital className="w-4 h-4 text-[#6F8F7B]" />
                          {r.hospitalName}
                        </h3>
                        <p className="text-xs text-[#5C6B62]">
                          {r.hospitalAddress}, {r.district} · Needed: {r.requiredDate} at{' '}
                          {r.requiredTime}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                          REQ_BADGE[r.status] || 'bg-[#FAF8F4]'
                        }`}
                      >
                        {labelText(r.status)}
                      </span>
                    </div>

                    {/* Progress Breakdown */}
                    <div className="bg-[#FAF8F4] border border-[#E6E2D8] rounded-xl p-3.5 space-y-2">
                      <div className="flex justify-between text-xs font-semibold text-[#1D2B24]">
                        <span>{isBn ? 'অগ্রগতি' : 'Donation Progress'}</span>
                        <span className="tabular-nums">{progress.percentFulfilled}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-[#EFECE4] overflow-hidden">
                        <div
                          className="h-full bg-[#3E5F4D] rounded-full transition-all"
                          style={{ width: `${progress.percentFulfilled}%` }}
                        />
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] text-[#43524A] pt-1 tabular-nums">
                        <span>{progress.unitsNeeded} requested</span>
                        <span>{progress.donorsContacted} contacted</span>
                        <span>{progress.donorsAccepted} accepted</span>
                        <span className="font-semibold text-[#3E5F4D]">
                          {progress.unitsConfirmed} confirmed
                        </span>
                        <span>{progress.unitsRemaining} remaining</span>
                      </div>
                    </div>

                    {/* Consented Donor Contacts (ONLY shown if donor explicitly accepted) */}
                    {contacts.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-[#1D2B24]">
                          {isBn ? 'যোগাযোগকৃত রক্তদাতা' : 'Contacted Donors'}
                        </p>
                        <div className="space-y-2">
                          {contacts.map((c) => (
                            <div
                              key={c.id}
                              className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#F4EBDD]/50 border border-[#D8C7A6] rounded-xl px-3 py-2"
                            >
                              <div>
                                <span className="font-mono font-bold text-[#1D2B24]">
                                  {c.donorCode}
                                </span>{' '}
                                ({c.donorBloodGroup}) · {c.donorLocation}
                                {c.consentGranted && c.authorizedDonorPhone && (
                                  <p className="text-[#234131] font-semibold mt-0.5 flex items-center gap-1">
                                    <Phone className="w-3.5 h-3.5" />
                                    {isBn ? 'অনুমোদিত ফোন:' : 'Authorized contact:'}{' '}
                                    {c.authorizedDonorPhone}
                                    {c.donorResponseNote ? ` — "${c.donorResponseNote}"` : ''}
                                  </p>
                                )}
                              </div>
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg border ${
                                  REQ_BADGE[c.status] || 'bg-white'
                                }`}
                              >
                                {labelText(c.status)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Requester Actions */}
                    {canModify && (
                      <div className="flex flex-wrap gap-2 pt-2 border-t border-[#EFECE4]">
                        {r.status !== 'pending_review' && progress.unitsConfirmed < r.unitsNeeded && (
                          <button
                            type="button"
                            onClick={() =>
                              handleRequesterUpdate(r.id, 'update_received', r.unitsConfirmed + 1)
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#AFC8B4]/50 text-[#1D2B24] text-xs font-semibold cursor-pointer"
                          >
                            {isBn ? '+১ ব্যাগ প্রাপ্তি রেকর্ড করুন' : '+1 Unit Received'}
                          </button>
                        )}
                        {progress.unitsConfirmed >= r.unitsNeeded && (
                          <button
                            type="button"
                            onClick={() => handleRequesterUpdate(r.id, 'close')}
                            className="px-3 py-1.5 rounded-lg bg-[#3E5F4D] text-white text-xs font-semibold cursor-pointer"
                          >
                            {isBn ? 'সম্পন্ন হিসেবে বন্ধ করুন' : 'Close as Fulfilled'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRequesterUpdate(r.id, 'cancel')}
                          className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-800 text-xs font-semibold cursor-pointer"
                        >
                          {isBn ? 'অনুরোধ বাতিল করুন' : 'Cancel Request'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 3: PERSONAL BLOOD DONOR DASHBOARD / REGISTRATION */}
      {activeTab === 'donor' && (
        <div className="space-y-6">
          {!user ? (
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-center space-y-3">
              <h2 className="text-lg font-bold text-[#1D2B24]">
                {isBn ? 'রক্তদাতা ড্যাশবোর্ডে প্রবেশ করতে সাইন ইন করুন' : 'Sign in to register or manage your Blood Donor Dashboard'}
              </h2>
              <p className="text-xs text-[#5C6B62]">
                {isBn
                  ? 'স্বেচ্ছাসেবক না হয়েও সরাসরি রক্তদাতা হিসেবে নিবন্ধন করা যায়।'
                  : 'You do not need to be a volunteer to register as a blood donor.'}
              </p>
              <button
                type="button"
                onClick={() => navigate('/login?redirect=/blood?tab=donor')}
                className="px-5 py-2.5 rounded-xl bg-[#3E5F4D] text-white text-sm font-semibold cursor-pointer"
              >
                {isBn ? 'সাইন ইন করুন' : 'Sign in'}
              </button>
            </div>
          ) : !donorDash?.profile ? (
            <form
              onSubmit={(e) => handleSaveDonorProfile(e, false)}
              className="bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 max-w-3xl space-y-5"
            >
              <div>
                <h2 className="text-xl font-bold text-[#1D2B24]">
                  {isBn ? 'রক্তদাতা নিবন্ধন' : 'Register as a Blood Donor'}
                </h2>
                <p className="text-xs text-[#5C6B62] mt-1">
                  {isBn
                    ? 'আপনার ফোন নম্বর কখনোই জনসমক্ষে প্রকাশ করা হবে না। কেবল আপনি কোনো অনুরোধ গ্রহণ করলে অনুমোদিত যোগাযোগ শেয়ার হবে।'
                    : 'Receive a unique Donor ID and control your availability. Your phone number is never shown publicly and is shared only when you accept a request.'}
                </p>
              </div>
              <DonorProfileFields form={donorForm} setForm={setDonorForm} isBn={isBn} />
              <button
                type="submit"
                disabled={savingDonor}
                className="px-6 py-3 rounded-xl bg-[#3E5F4D] text-white text-sm font-semibold hover:bg-[#2F5241] disabled:opacity-50 cursor-pointer"
              >
                {savingDonor
                  ? isBn
                    ? 'সংরক্ষণ হচ্ছে...'
                    : 'Registering...'
                  : isBn
                  ? 'রক্তদাতা হিসেবে নিবন্ধন করুন'
                  : 'Complete Blood Donor Registration'}
              </button>
            </form>
          ) : (
            <>
              {/* Donor Status Header & KPI Cards */}
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-[#3E5F4D] text-white">
                      {donorDash.profile.donorCode}
                    </span>
                    <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-red-50 text-red-900 border border-red-200">
                      {donorDash.profile.bloodGroup}
                    </span>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                        REQ_BADGE[donorDash.profile.verificationStatus] || 'bg-[#FAF8F4]'
                      }`}
                    >
                      {labelText(donorDash.profile.verificationStatus)}
                    </span>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                        REQ_BADGE[donorDash.profile.availabilityStatus] || 'bg-[#FAF8F4]'
                      }`}
                    >
                      {labelText(donorDash.profile.availabilityStatus)}
                    </span>
                  </div>
                  <h2 className="text-xl font-bold text-[#1D2B24]">{donorDash.profile.fullName}</h2>
                  <p className="text-xs text-[#5C6B62]">
                    {donorDash.profile.area}, {donorDash.profile.upazila},{' '}
                    {donorDash.profile.district} ·{' '}
                    {isBn ? 'শেষ রক্তদান:' : 'Last donation:'}{' '}
                    {donorDash.profile.lastDonationDate || (isBn ? 'উল্লেখ নেই' : 'Not recorded')}
                  </p>
                </div>
              </div>

              {donorDash.profile.intervalGuidance && (
                <div className="bg-[#F4EBDD]/70 border border-[#D8C7A6] rounded-2xl p-4 text-xs text-[#3C4B42]">
                  <p className="font-semibold text-[#1D2B24]">
                    {isBn ? 'পরবর্তী রক্তদান নির্দেশনা (চিকিৎসা ছাড়পত্র নয়)' : 'Next Donation Interval Guidance (Not Automatic Medical Clearance)'}
                  </p>
                  <p className="mt-1">{donorDash.profile.intervalGuidance.guidanceNote}</p>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4">
                  <p className="text-xs text-[#5C6B62]">
                    {isBn ? 'মোট যাচাইকৃত রক্তদান' : 'Total Verified Donations'}
                  </p>
                  <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                    {donorDash.stats.totalVerifiedDonations}
                  </p>
                </div>
                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4">
                  <p className="text-xs text-[#5C6B62]">
                    {isBn ? 'অপেক্ষমাণ রক্তদানের অনুরোধ' : 'Pending Donation Requests'}
                  </p>
                  <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                    {donorDash.stats.pendingRequests}
                  </p>
                </div>
                <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4">
                  <p className="text-xs text-[#5C6B62]">
                    {isBn ? 'গৃহীত অনুরোধ' : 'Accepted Requests'}
                  </p>
                  <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
                    {donorDash.stats.acceptedRequests}
                  </p>
                </div>
              </div>

              {/* Incoming Blood Donation Requests */}
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
                <h3 className="text-base font-bold text-[#1D2B24]">
                  {isBn ? 'প্রাপ্ত রক্তদানের অনুরোধসমূহ' : 'Incoming Blood Donation Requests'}
                </h3>
                {donorDash.incomingRequests.length === 0 ? (
                  <p className="text-sm text-[#5C6B62]">
                    {isBn ? 'বর্তমানে কোনো রক্তদানের অনুরোধ নেই।' : 'No blood donation requests received yet.'}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {donorDash.incomingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="border border-[#E6E2D8] bg-[#FAF8F4] rounded-2xl p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-bold text-[#3E5F4D]">
                                {req.requestCode}
                              </span>
                              <span className="text-xs font-bold px-2 py-0.5 rounded bg-red-50 text-red-900 border border-red-200">
                                {req.bloodGroup} · {req.unitsNeeded} unit(s)
                              </span>
                            </div>
                            <p className="text-sm font-bold text-[#1D2B24] mt-1">
                              {req.hospitalName} ({req.district})
                            </p>
                            <p className="text-xs text-[#5C6B62]">
                              {req.hospitalAddress} · Needed: {req.requiredDate} at {req.requiredTime}
                            </p>
                            {req.requesterNote && (
                              <p className="text-xs text-[#43524A] mt-1">Note: {req.requesterNote}</p>
                            )}
                          </div>
                          <span
                            className={`text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                              REQ_BADGE[req.status] || 'bg-white'
                            }`}
                          >
                            {labelText(req.status)}
                          </span>
                        </div>

                        {req.status === 'pending' ? (
                          <div className="space-y-2 pt-2 border-t border-[#E6E2D8]">
                            <input
                              type="text"
                              placeholder={
                                isBn
                                  ? 'ঐচ্ছিক বার্তা (যেমন: সকাল ১০টায় আসতে পারব)'
                                  : 'Optional note (e.g. Available at 10:30 AM)'
                              }
                              value={responseNote[req.id] || ''}
                              onChange={(e) =>
                                setResponseNote((p) => ({ ...p, [req.id]: e.target.value }))
                              }
                              className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-white text-xs"
                            />
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => handleDonorRespond(req.id, 'accepted')}
                                className="px-4 py-2 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold hover:bg-[#2F5241] cursor-pointer"
                              >
                                {isBn ? 'অনুরোধ গ্রহণ করুন' : 'Accept Donation Request'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDonorRespond(req.id, 'declined')}
                                className="px-4 py-2 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-semibold cursor-pointer"
                              >
                                {isBn ? 'প্রত্যাখ্যান করুন' : 'Decline Donation Request'}
                              </button>
                            </div>
                          </div>
                        ) : req.consentGranted && req.authorizedRequesterPhone ? (
                          <p className="text-xs font-semibold text-[#234131] bg-[#AFC8B4]/30 rounded-xl p-2.5 flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-[#3E5F4D] shrink-0" />
                            <span>
                              {isBn ? 'অনুমোদিত রোগী/সমন্বয়ক যোগাযোগ:' : 'Authorized requester contact:'}{' '}
                              {req.authorizedRequesterContactName} ({req.authorizedRequesterPhone}).{' '}
                              {isBn
                                ? 'হাসপাতালে রক্তদান শেষে সমন্বয়ক তা যাচাই করবেন।'
                                : 'Coordinator will confirm completed donation after hospital verification.'}
                            </span>
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Verified Blood Donation History */}
              <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-3">
                <h3 className="text-base font-bold text-[#1D2B24]">
                  {isBn ? 'যাচাইকৃত রক্তদানের ইতিহাস' : 'Verified Blood Donation History'}
                </h3>
                {donorDash.donationHistory.length === 0 ? (
                  <p className="text-sm text-[#5C6B62]">
                    {isBn
                      ? 'সমন্বয়ক কর্তৃক নিশ্চিতকৃত রক্তদানের রেকর্ড এখানে প্রদর্শিত হবে।'
                      : 'Completed donations confirmed by a coordinator appear here.'}
                  </p>
                ) : (
                  <div className="divide-y divide-[#EFECE4]">
                    {donorDash.donationHistory.map((h) => (
                      <div key={h.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                        <div>
                          <p className="font-semibold text-[#1D2B24]">
                            {h.hospitalLocation} ({h.bloodGroup} · {h.units} unit)
                          </p>
                          <p className="text-xs text-[#5C6B62]">
                            {h.donationDate} {h.requestCode ? `· Request ${h.requestCode}` : ''}
                            {h.notes ? ` · ${h.notes}` : ''}
                          </p>
                        </div>
                        <span className="text-xs font-semibold px-2.5 py-0.5 rounded-lg bg-[#AFC8B4]/40 text-[#234131]">
                          {labelText(h.verifiedStatus)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Edit Donor Profile, Availability & Notification Preferences */}
              <form
                onSubmit={(e) => handleSaveDonorProfile(e, true)}
                className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4"
              >
                <h3 className="text-base font-bold text-[#1D2B24]">
                  {isBn ? 'রক্তদাতা প্রোফাইল, প্রাপ্যতা ও বিজ্ঞপ্তি সেটিংস' : 'Edit Donor Profile, Availability & Preferences'}
                </h3>
                <DonorProfileFields form={donorForm} setForm={setDonorForm} isBn={isBn} />
                <button
                  type="submit"
                  disabled={savingDonor}
                  className="px-5 py-2.5 rounded-xl bg-[#3E5F4D] text-white text-sm font-semibold hover:bg-[#2F5241] disabled:opacity-50 cursor-pointer"
                >
                  {savingDonor
                    ? isBn
                      ? 'সংরক্ষণ হচ্ছে...'
                      : 'Saving...'
                    : isBn
                    ? 'সেটিংস সংরক্ষণ করুন'
                    : 'Save Donor Settings'}
                </button>
              </form>
            </>
          )}
        </div>
      )}

      {/* CONSENT-BASED CONTACT REQUEST MODAL */}
      {contactTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="contact-donor-title"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="contact-donor-title" className="text-lg font-bold text-[#1D2B24]">
                {isBn ? 'যোগাযোগের অনুরোধ পাঠান' : 'Request Authorized Donor Contact'}
              </h2>
              <button
                type="button"
                onClick={() => setContactTarget(null)}
                aria-label="Close contact dialog"
                className="p-2 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#43524A]">
              Donor <strong>{contactTarget.donorCode}</strong> ({contactTarget.bloodGroup}) in{' '}
              {contactTarget.area}, {contactTarget.district}. Their phone number remains private
              until they accept your request.
            </p>
            {activeApprovedRequests.length === 0 ? (
              <div className="p-3.5 rounded-xl bg-[#F4EBDD] text-xs text-[#1D2B24] space-y-2">
                <p>
                  {isBn
                    ? 'দাতার সাথে যোগাযোগের জন্য আপনার একটি অনুমোদিত রক্তের অনুরোধ থাকতে হবে।'
                    : 'You need an approved Blood Request before requesting contact with a donor.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setContactTarget(null);
                    setActiveTab('requests');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#3E5F4D] text-white font-semibold cursor-pointer"
                >
                  {isBn ? 'রক্তের অনুরোধ তৈরি করুন' : 'Go to Request Blood'}
                </button>
              </div>
            ) : (
              <form onSubmit={handleSendContactRequest} className="space-y-3">
                <div>
                  <label htmlFor="cr-sel" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                    {isBn ? 'অনুমোদিত রক্তের অনুরোধ নির্বাচন করুন' : 'Select your approved Blood Request'}
                  </label>
                  <select
                    id="cr-sel"
                    required
                    value={contactReqId}
                    onChange={(e) => setContactReqId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                  >
                    {activeApprovedRequests.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.requestCode} — {r.bloodGroup} at {r.hospitalName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="cr-note" className="block text-xs font-semibold text-[#3C4B42] mb-1">
                    {isBn ? 'বার্তা' : 'Message for donor'}
                  </label>
                  <textarea
                    id="cr-note"
                    rows={2}
                    value={contactNote}
                    onChange={(e) => setContactNote(e.target.value)}
                    placeholder="Hospital ward & timing details..."
                    className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setContactTarget(null)}
                    className="px-4 py-2 rounded-xl border border-[#DDD8CC] text-xs font-semibold cursor-pointer"
                  >
                    {isBn ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-[#3E5F4D] text-white text-xs font-semibold cursor-pointer"
                  >
                    {isBn ? 'অনুরোধ পাঠান' : 'Send Contact Request'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function DonorProfileFields({
  form,
  setForm,
  isBn,
}: {
  form: {
    fullName: string;
    phone: string;
    email: string;
    bloodGroup: BloodGroup;
    division: string;
    district: string;
    upazila: string;
    area: string;
    lastDonationDate: string;
    availabilityStatus: DonorAvailabilityStatus;
    allowRequests: boolean;
    notifyInApp: boolean;
    emergencyContact: string;
  };
  setForm: React.Dispatch<React.SetStateAction<typeof form>>;
  isBn: boolean;
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
      <div>
        <label htmlFor="df-name" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'পূর্ণ নাম *' : 'Full name *'}
        </label>
        <input
          id="df-name"
          required
          value={form.fullName}
          onChange={(e) => setForm((p) => ({ ...p, fullName: e.target.value }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="df-phone" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'ফোন নম্বর * (গোপন থাকবে)' : 'Phone number * (kept private)'}
        </label>
        <input
          id="df-phone"
          required
          value={form.phone}
          onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="df-email" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'ইমেইল (ঐচ্ছিক)' : 'Email (optional)'}
        </label>
        <input
          id="df-email"
          type="email"
          value={form.email}
          onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="df-group" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'রক্তের গ্রুপ *' : 'Blood group *'}
        </label>
        <select
          id="df-group"
          value={form.bloodGroup}
          onChange={(e) => setForm((p) => ({ ...p, bloodGroup: e.target.value as BloodGroup }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] font-semibold"
        >
          {BLOOD_GROUPS.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="df-div" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'বিভাগ *' : 'Division *'}
        </label>
        <select
          id="df-div"
          value={form.division}
          onChange={(e) => setForm((p) => ({ ...p, division: e.target.value }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        >
          {BD_DIVISIONS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="df-dist" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'জেলা *' : 'District *'}
        </label>
        <input
          id="df-dist"
          required
          value={form.district}
          onChange={(e) => setForm((p) => ({ ...p, district: e.target.value }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="df-upa" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'উপজেলা / থানা' : 'Upazila'}
        </label>
        <input
          id="df-upa"
          value={form.upazila}
          onChange={(e) => setForm((p) => ({ ...p, upazila: e.target.value }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="df-area" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'এলাকা / অবস্থান' : 'Area / location'}
        </label>
        <input
          id="df-area"
          value={form.area}
          onChange={(e) => setForm((p) => ({ ...p, area: e.target.value }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="df-last" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'সর্বশেষ রক্তদানের তারিখ' : 'Last blood donation date'}
        </label>
        <input
          id="df-last"
          type="date"
          value={form.lastDonationDate}
          onChange={(e) => setForm((p) => ({ ...p, lastDonationDate: e.target.value }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div>
        <label htmlFor="df-avail" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'প্রাপ্যতার অবস্থা' : 'Availability status'}
        </label>
        <select
          id="df-avail"
          value={form.availabilityStatus}
          onChange={(e) =>
            setForm((p) => ({ ...p, availabilityStatus: e.target.value as DonorAvailabilityStatus }))
          }
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        >
          <option value="available">{isBn ? 'উপলব্ধ' : 'Available'}</option>
          <option value="temporarily_unavailable">
            {isBn ? 'সাময়িকভাবে অনুপলব্ধ' : 'Temporarily Unavailable'}
          </option>
          <option value="inactive">{isBn ? 'নিষ্ক্রিয় (প্রোফাইল বিরতি)' : 'Inactive (Paused)'}</option>
        </select>
      </div>
      <div>
        <label htmlFor="df-emer" className="block text-xs font-semibold text-[#3C4B42] mb-1">
          {isBn ? 'জরুরি যোগাযোগ (ঐচ্ছিক)' : 'Emergency contact (optional)'}
        </label>
        <input
          id="df-emer"
          value={form.emergencyContact}
          onChange={(e) => setForm((p) => ({ ...p, emergencyContact: e.target.value }))}
          className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4]"
        />
      </div>
      <div className="flex flex-col justify-center gap-2 text-xs">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.allowRequests}
            onChange={(e) => setForm((p) => ({ ...p, allowRequests: e.target.checked }))}
            className="w-4 h-4 accent-[#3E5F4D]"
          />
          <span>
            {isBn ? 'রক্তদানের অনুরোধ গ্রহণ করতে চাই' : 'Allow receiving blood donation requests'}
          </span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.notifyInApp}
            onChange={(e) => setForm((p) => ({ ...p, notifyInApp: e.target.checked }))}
            className="w-4 h-4 accent-[#3E5F4D]"
          />
          <span>{isBn ? 'ইন-অ্যাপ বিজ্ঞপ্তি চালু রাখুন' : 'Enable in-app blood request notifications'}</span>
        </label>
      </div>
    </div>
  );
}
