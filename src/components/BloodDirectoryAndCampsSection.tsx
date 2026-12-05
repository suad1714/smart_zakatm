import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  MapPin,
  Phone,
  Search,
} from 'lucide-react';
import { apiRequest, ApiError } from '../services/api';
import { formatDate } from '../i18n/formatters';

interface PublicBloodReq {
  requestCode: string;
  bloodGroup: string;
  unitsNeeded: number;
  unitsConfirmed: number;
  hospitalName: string;
  district: string;
  requiredDate: string;
  requiredTime: string;
  urgency: 'emergency' | 'normal';
  status: string;
}

interface HospitalDirItem {
  id: number;
  name: string;
  division: string;
  district: string;
  address: string;
  contactPhone: string;
  hasBloodBank: boolean;
  bloodBankNotes: string;
}

interface BloodCampItem {
  id: number;
  campCode: string;
  title: string;
  description: string;
  organizer: string;
  venue: string;
  district: string;
  campDate: string;
  startTime: string;
  endTime: string;
  availableSlots: number;
  registeredCount: number;
  remainingSlots: number;
  eligibilityGuidance: string;
  isRegistered: boolean;
}

export function BloodDirectoryAndCampsSection({
  isSignedIn,
  language,
  onNavigate,
}: {
  isSignedIn: boolean;
  language: 'en' | 'bn';
  onNavigate: (path: string) => void;
}) {
  const [requests, setRequests] = useState<PublicBloodReq[]>([]);
  const [hospitals, setHospitals] = useState<HospitalDirItem[]>([]);
  const [camps, setCamps] = useState<BloodCampItem[]>([]);
  const [hospQuery, setHospQuery] = useState('');
  const [trackCode, setTrackCode] = useState('');
  const [campMsg, setCampMsg] = useState<string | null>(null);
  const [campErr, setCampErr] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const [reqRes, hospRes, campRes] = await Promise.all([
      apiRequest<{ requests: PublicBloodReq[] }>('/api/v1/blood/requests/public').catch(() => ({
        requests: [],
      })),
      apiRequest<{ hospitals: HospitalDirItem[] }>('/api/v1/blood/hospitals').catch(() => ({
        hospitals: [],
      })),
      apiRequest<{ camps: BloodCampItem[] }>('/api/v1/blood/camps').catch(() => ({
        camps: [],
      })),
    ]);
    setRequests(reqRes.requests);
    setHospitals(hospRes.hospitals);
    setCamps(campRes.camps);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleTrackSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = trackCode.trim().toUpperCase();
    if (!clean) return;
    onNavigate(`/verify/${encodeURIComponent(clean)}`);
  };

  const handleRegisterCamp = async (campId: number) => {
    if (!isSignedIn) {
      onNavigate('/login?redirect=/blood');
      return;
    }
    setCampMsg(null);
    setCampErr(null);
    try {
      await apiRequest(`/api/v1/blood/camps/${campId}/register`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setCampMsg('Your blood donation camp slot has been confirmed.');
      await loadAll();
    } catch (err) {
      setCampErr(err instanceof ApiError ? err.message : 'Unable to reserve camp slot.');
    }
  };

  const filteredHospitals = hospitals.filter((h) => {
    if (!hospQuery.trim()) return true;
    const q = hospQuery.toLowerCase();
    return (
      h.name.toLowerCase().includes(q) ||
      h.district.toLowerCase().includes(q) ||
      h.division.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-8 pt-4">
      {/* Verified Active Emergency Requests + Request Tracker */}
      <section className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9E2A2B]">
              Coordinator-Verified Appeals
            </p>
            <h2 className="text-lg font-bold text-[#1D2B24]">
              Verified Emergency Requests &amp; Request Tracker
            </h2>
          </div>
          <form onSubmit={handleTrackSubmit} className="flex gap-2 w-full sm:w-auto">
            <input
              type="text"
              value={trackCode}
              onChange={(e) => setTrackCode(e.target.value)}
              placeholder="Track ID (e.g. BR-XXXX)"
              aria-label="Track Blood Request ID"
              className="flex-1 sm:w-48 px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs font-mono uppercase"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
            >
              Track Request
            </button>
          </form>
        </div>

        {requests.length === 0 ? (
          <p className="text-xs text-[#5C6B62]">No active verified public blood appeals right now.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {requests.map((r) => (
              <div
                key={r.requestCode}
                className="p-4 rounded-xl bg-[#FAF8F4] border border-[#E6E2D8] space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-[#1D2B24]">{r.requestCode}</span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold ${
                      r.urgency === 'emergency'
                        ? 'bg-[#FBECEB] text-[#9E2A2B]'
                        : 'bg-[#EAF0EC] text-[#2F5241]'
                    }`}
                  >
                    {r.urgency === 'emergency' && <AlertTriangle className="w-3 h-3" aria-hidden="true" />}
                    <span>{r.bloodGroup}</span>
                  </span>
                </div>
                <div>
                  <p className="text-sm font-bold text-[#1D2B24]">{r.hospitalName}</p>
                  <p className="text-xs text-[#5C6B62]">
                    {r.district} · Needed {formatDate(r.requiredDate, language)} at {r.requiredTime}
                  </p>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-[#EFECE4]">
                  <span className="text-[#43524A] font-medium tabular-nums">
                    {r.unitsConfirmed}/{r.unitsNeeded} unit(s) confirmed
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/verify/${r.requestCode}`)}
                    className="font-semibold text-[#2F5241] hover:underline cursor-pointer"
                  >
                    View status
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Upcoming Voluntary Blood Donation Camps */}
      <section className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#2F5241]">
            Community Drives
          </p>
          <h2 className="text-lg font-bold text-[#1D2B24]">Upcoming Blood Donation Camps</h2>
        </div>

        {campMsg && (
          <div role="status" className="p-3 rounded-xl bg-[#EAF0EC] border border-[#C6D8CC] text-xs font-semibold text-[#2F5241] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{campMsg}</span>
          </div>
        )}
        {campErr && (
          <div role="alert" className="p-3 rounded-xl bg-[#FBECEB] border border-[#F0CDCA] text-xs font-semibold text-[#9E2A2B]">
            {campErr}
          </div>
        )}

        {camps.length === 0 ? (
          <p className="text-xs text-[#5C6B62]">No upcoming blood donation camps scheduled right now.</p>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {camps.map((c) => (
            <div
              key={c.id}
              className="p-5 rounded-2xl bg-[#FAF8F4] border border-[#E6E2D8] flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-md bg-white border border-[#E6E2D8] text-[#2F5241]">
                    {c.campCode}
                  </span>
                  <span className="text-xs font-semibold text-[#9E2A2B] tabular-nums">
                    {c.remainingSlots} of {c.availableSlots} slots open
                  </span>
                </div>
                <h3 className="text-base font-bold text-[#1D2B24]">{c.title}</h3>
                {c.description && <p className="text-xs text-[#5C6B62] leading-relaxed">{c.description}</p>}
                <div className="flex flex-wrap gap-3 text-xs text-[#43524A] pt-1">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-[#2F5241]" aria-hidden="true" />
                    {formatDate(c.campDate, language)} · {c.startTime}–{c.endTime}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#9E2A2B]" aria-hidden="true" />
                    {c.venue}, {c.district}
                  </span>
                </div>
                <p className="text-[11px] text-[#5C6B62]">{c.eligibilityGuidance}</p>
              </div>
              <div>
                {c.isRegistered ? (
                  <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EAF0EC] text-[#2F5241] text-xs font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Registered for this camp</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={c.remainingSlots <= 0}
                    onClick={() => handleRegisterCamp(c.id)}
                    className="px-4 py-2 rounded-xl bg-[#9E2A2B] text-white text-xs font-semibold hover:bg-[#822021] disabled:opacity-50 cursor-pointer"
                  >
                    {c.remainingSlots <= 0 ? 'Camp Full' : 'Reserve Donation Slot'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        )}
      </section>

      {/* Verified Hospital & Blood Bank Directory */}
      <section className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#2F5241]">
              Administrator-Verified Directory
            </p>
            <h2 className="text-lg font-bold text-[#1D2B24]">Hospital &amp; Blood Bank Directory</h2>
            <p className="text-xs text-[#5C6B62] mt-0.5">
              Call hospitals directly to confirm real-time blood bank stock and clinical crossmatch requirements.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search
              className="w-4 h-4 text-[#6B7971] absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={hospQuery}
              onChange={(e) => setHospQuery(e.target.value)}
              placeholder="Filter hospital or district..."
              aria-label="Filter hospitals"
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredHospitals.map((h) => (
            <div key={h.id} className="p-4 rounded-xl bg-[#FAF8F4] border border-[#E6E2D8] space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#2F5241] shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-[#1D2B24]">{h.name}</h3>
                </div>
              </div>
              <p className="text-xs text-[#5C6B62]">{h.address}</p>
              <p className="text-xs font-semibold text-[#1D2B24] inline-flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-[#2F5241]" aria-hidden="true" />
                <span>{h.contactPhone}</span>
              </p>
              {h.bloodBankNotes && (
                <p className="text-[11px] text-[#5C6B62] pt-1 border-t border-[#EFECE4]">
                  {h.bloodBankNotes}
                </p>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
