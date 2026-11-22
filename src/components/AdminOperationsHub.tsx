import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Award,
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  Plus,
  QrCode,
  Shield,
  Tag,
  Users,
} from 'lucide-react';
import { apiRequest, ApiError, downloadAuthenticatedPdf } from '../services/api';
import { formatDate } from '../i18n/formatters';

interface CategoryItem {
  id: number;
  name: string;
  nameBn: string;
  description: string;
  isActive: boolean;
}

interface TeamItem {
  id: number;
  name: string;
  description: string;
  objective: string;
  leaderName: string | null;
  members: {
    id: number;
    volunteerId: number;
    volunteerCode: string;
    fullName: string;
    roleTitle: string;
  }[];
}

interface QrTokenItem {
  id: number;
  opportunityId: number;
  opportunityTitle: string;
  tokenCode: string;
  actionType: 'check_in' | 'check_out';
  expiresAt: string;
}

interface CertificateItem {
  id: number;
  certificateCode: string;
  volunteerId: number;
  volunteerCode: string;
  volunteerName: string;
  certificateType: string;
  title: string;
  verifiedHours: number;
  issuedAt: string;
}

interface HospitalItem {
  id: number;
  name: string;
  division: string;
  district: string;
  address: string;
  contactPhone: string;
  hasBloodBank: boolean;
  bloodBankNotes: string;
  verificationStatus: string;
}

interface CampItem {
  id: number;
  campCode: string;
  title: string;
  organizer: string;
  venue: string;
  district: string;
  campDate: string;
  startTime: string;
  endTime: string;
  availableSlots: number;
  registeredCount: number;
}

interface PlatformUserItem {
  id: number;
  name: string;
  email: string;
  role: string;
  status: string;
  capabilities: string[];
}

interface VolunteerLite {
  id: number;
  volunteerCode: string;
  fullName: string;
  status: string;
}

interface OppLite {
  id: number;
  title: string;
  eventDate: string;
}

type HubTab = 'categories' | 'teams' | 'qr_certs' | 'hospitals_camps' | 'access';

export function AdminOperationsHub({
  mode,
  canVolunteer,
  canBlood,
  isSuperAdmin,
  language,
}: {
  mode: 'operations' | 'access';
  canVolunteer: boolean;
  canBlood: boolean;
  isSuperAdmin: boolean;
  language: 'en' | 'bn';
}) {
  const defaultTab: HubTab =
    mode === 'access'
      ? 'access'
      : canVolunteer
        ? 'categories'
        : 'hospitals_camps';

  const [tab, setTab] = useState<HubTab>(defaultTab);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [teams, setTeams] = useState<TeamItem[]>([]);
  const [qrTokens, setQrTokens] = useState<QrTokenItem[]>([]);
  const [certs, setCerts] = useState<CertificateItem[]>([]);
  const [hospitals, setHospitals] = useState<HospitalItem[]>([]);
  const [camps, setCamps] = useState<CampItem[]>([]);
  const [users, setUsers] = useState<PlatformUserItem[]>([]);
  const [volunteers, setVolunteers] = useState<VolunteerLite[]>([]);
  const [opportunities, setOpportunities] = useState<OppLite[]>([]);

  // Forms
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamObjective, setTeamObjective] = useState('');
  const [teamLeaderId, setTeamLeaderId] = useState('');
  const [qrOppId, setQrOppId] = useState('');
  const [qrAction, setQrAction] = useState<'check_in' | 'check_out'>('check_in');
  const [certVolId, setCertVolId] = useState('');
  const [certType, setCertType] = useState('Volunteer Participation Certificate');
  const [certTitle, setCertTitle] = useState('');

  const [hospName, setHospName] = useState('');
  const [hospDistrict, setHospDistrict] = useState('Dhaka');
  const [hospAddress, setHospAddress] = useState('');
  const [hospPhone, setHospPhone] = useState('');
  const [hospNotes, setHospNotes] = useState('');

  const [campTitle, setCampTitle] = useState('');
  const [campVenue, setCampVenue] = useState('');
  const [campDistrict, setCampDistrict] = useState('Dhaka');
  const [campDate, setCampDate] = useState('2026-12-28');
  const [campSlots, setCampSlots] = useState('50');

  useEffect(() => {
    if (mode === 'access') setTab('access');
    else if (tab === 'access') setTab(canVolunteer ? 'categories' : 'hospitals_camps');
  }, [mode, canVolunteer, tab]);

  const loadData = useCallback(async () => {
    setErrMsg(null);
    try {
      if (canVolunteer) {
        const [catRes, teamRes, qrRes, certRes, volOv] = await Promise.all([
          apiRequest<{ categories: CategoryItem[] }>('/api/v1/volunteers/categories?all=true'),
          apiRequest<{ teams: TeamItem[] }>('/api/v1/volunteers/teams'),
          apiRequest<{ tokens: QrTokenItem[] }>('/api/v1/volunteers/admin/qr-tokens'),
          apiRequest<{ certificates: CertificateItem[] }>('/api/v1/volunteers/admin/certificates'),
          apiRequest<{ volunteers: VolunteerLite[]; opportunities: OppLite[] }>(
            '/api/v1/volunteers/admin/overview?limit=50',
          ),
        ]);
        setCategories(catRes.categories);
        setTeams(teamRes.teams);
        setQrTokens(qrRes.tokens);
        setCerts(certRes.certificates);
        setVolunteers(volOv.volunteers);
        setOpportunities(volOv.opportunities);
        if (!qrOppId && volOv.opportunities[0]) setQrOppId(String(volOv.opportunities[0].id));
        const firstApproved = volOv.volunteers.find((v) => v.status === 'approved');
        if (!certVolId && firstApproved) setCertVolId(String(firstApproved.id));
      }
      if (canBlood) {
        const [hospRes, campRes] = await Promise.all([
          apiRequest<{ hospitals: HospitalItem[] }>('/api/v1/blood/hospitals?all=true'),
          apiRequest<{ camps: CampItem[] }>('/api/v1/blood/camps?all=true'),
        ]);
        setHospitals(hospRes.hospitals);
        setCamps(campRes.camps);
      }
      if (isSuperAdmin) {
        const userRes = await apiRequest<{ users: PlatformUserItem[] }>('/api/v1/admin/users');
        setUsers(userRes.users);
      }
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Unable to load operations data.');
    }
  }, [canVolunteer, canBlood, isSuperAdmin, qrOppId, certVolId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const flash = (msg: string) => {
    setErrMsg(null);
    setStatusMsg(msg);
  };

  const handleAddCategory = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/volunteers/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName, description: catDesc }),
      });
      setCatName('');
      setCatDesc('');
      flash('Volunteer category added.');
      await loadData();
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Unable to create category.');
    }
  };

  const handleToggleCategory = async (cat: CategoryItem) => {
    try {
      await apiRequest(`/api/v1/volunteers/admin/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !cat.isActive }),
      });
      flash(`Category "${cat.name}" ${cat.isActive ? 'deactivated' : 'activated'}.`);
      await loadData();
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Unable to toggle category.');
    }
  };

  const handleCreateTeam = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/volunteers/admin/teams', {
        method: 'POST',
        body: JSON.stringify({
          name: teamName,
          objective: teamObjective,
          leaderVolunteerId: teamLeaderId ? Number(teamLeaderId) : null,
        }),
      });
      setTeamName('');
      setTeamObjective('');
      flash('Volunteer team created.');
      await loadData();
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Unable to create team.');
    }
  };

  const handleGenerateQr = async (e: FormEvent) => {
    e.preventDefault();
    if (!qrOppId) return;
    try {
      const res = await apiRequest<{ token: QrTokenItem }>(
        `/api/v1/volunteers/admin/opportunities/${qrOppId}/qr-token`,
        {
          method: 'POST',
          body: JSON.stringify({ actionType: qrAction, ttlMinutes: 180 }),
        },
      );
      flash(`Active ${qrAction.replace('_', ' ')} QR code generated: ${res.token.tokenCode}`);
      await loadData();
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Unable to generate QR token.');
    }
  };

  const handleIssueCert = async (e: FormEvent) => {
    e.preventDefault();
    if (!certVolId) return;
    try {
      const res = await apiRequest<{ certificate: CertificateItem }>('/api/v1/volunteers/admin/certificates', {
        method: 'POST',
        body: JSON.stringify({
          volunteerId: Number(certVolId),
          certificateType: certType,
          title: certTitle || 'Verified Humanitarian Volunteer Service',
        }),
      });
      setCertTitle('');
      flash(`Verified certificate issued: ${res.certificate.certificateCode}`);
      await loadData();
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Unable to issue certificate.');
    }
  };

  const handleAddHospital = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/blood/admin/hospitals', {
        method: 'POST',
        body: JSON.stringify({
          name: hospName,
          division: hospDistrict === 'Chattogram' ? 'Chattogram' : 'Dhaka',
          district: hospDistrict,
          address: hospAddress,
          contactPhone: hospPhone,
          hasBloodBank: true,
          bloodBankNotes: hospNotes,
        }),
      });
      setHospName('');
      setHospAddress('');
      setHospPhone('');
      setHospNotes('');
      flash('Verified hospital added to directory.');
      await loadData();
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Unable to add hospital.');
    }
  };

  const handleCreateCamp = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/blood/admin/camps', {
        method: 'POST',
        body: JSON.stringify({
          title: campTitle,
          venue: campVenue,
          district: campDistrict,
          campDate,
          availableSlots: Number(campSlots) || 50,
        }),
      });
      setCampTitle('');
      setCampVenue('');
      flash('Blood donation camp published.');
      await loadData();
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Unable to publish camp.');
    }
  };

  const handleToggleCapability = async (target: PlatformUserItem, cap: string) => {
    const nextCaps = target.capabilities.includes(cap)
      ? target.capabilities.filter((c) => c !== cap)
      : [...target.capabilities, cap];
    try {
      await apiRequest(`/api/v1/admin/users/${target.id}/roles`, {
        method: 'PATCH',
        body: JSON.stringify({ capabilities: nextCaps }),
      });
      flash(`Updated permissions for ${target.name}.`);
      await loadData();
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Unable to update user permissions.');
    }
  };

  const approvedVols = volunteers.filter((v) => v.status === 'approved');

  return (
    <div className="space-y-5">
      {mode === 'operations' && (
        <div className="flex flex-wrap gap-2">
          {canVolunteer && (
            <>
              <button
                type="button"
                onClick={() => setTab('categories')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                  tab === 'categories'
                    ? 'bg-[#2F5241] text-white'
                    : 'bg-white border border-[#E6E2D8] text-[#43524A] hover:bg-[#FAF8F4]'
                }`}
              >
                <Tag className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Volunteer Categories ({categories.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('teams')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                  tab === 'teams'
                    ? 'bg-[#2F5241] text-white'
                    : 'bg-white border border-[#E6E2D8] text-[#43524A] hover:bg-[#FAF8F4]'
                }`}
              >
                <Users className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Teams ({teams.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('qr_certs')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                  tab === 'qr_certs'
                    ? 'bg-[#2F5241] text-white'
                    : 'bg-white border border-[#E6E2D8] text-[#43524A] hover:bg-[#FAF8F4]'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                <span>QR Attendance &amp; Certificates</span>
              </button>
            </>
          )}
          {canBlood && (
            <button
              type="button"
              onClick={() => setTab('hospitals_camps')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                tab === 'hospitals_camps'
                  ? 'bg-[#9E2A2B] text-white'
                  : 'bg-white border border-[#E6E2D8] text-[#43524A] hover:bg-[#FAF8F4]'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hospitals ({hospitals.length}) &amp; Camps ({camps.length})</span>
            </button>
          )}
        </div>
      )}

      {statusMsg && (
        <div role="status" className="p-3.5 rounded-xl bg-[#EAF0EC] border border-[#C6D8CC] text-xs font-semibold text-[#2F5241] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errMsg && (
        <div role="alert" className="p-3.5 rounded-xl bg-[#FBECEB] border border-[#F0CDCA] text-xs font-semibold text-[#9E2A2B]">
          {errMsg}
        </div>
      )}

      {/* VOLUNTEER CATEGORIES */}
      {tab === 'categories' && canVolunteer && (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-[#1D2B24]">Administrator-Managed Volunteer Categories</h2>
            <p className="text-xs text-[#5C6B62] mt-0.5">
              Active categories appear in opportunity creation and public discovery filters.
            </p>
          </div>
          <form onSubmit={handleAddCategory} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="New category name"
              className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
            />
            <input
              type="text"
              value={catDesc}
              onChange={(e) => setCatDesc(e.target.value)}
              placeholder="Short operational description"
              className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add Category</span>
            </button>
          </form>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]"
              >
                <div>
                  <p className="text-sm font-semibold text-[#1D2B24]">{cat.name}</p>
                  {cat.description && <p className="text-xs text-[#5C6B62] mt-0.5">{cat.description}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleCategory(cat)}
                  className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    cat.isActive
                      ? 'bg-[#EAF0EC] text-[#2F5241]'
                      : 'bg-[#EFECE4] text-[#5C6B62]'
                  }`}
                >
                  {cat.isActive ? 'Active' : 'Inactive'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* VOLUNTEER TEAMS */}
      {tab === 'teams' && canVolunteer && (
        <div className="space-y-5">
          <form onSubmit={handleCreateTeam} className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#1D2B24]">Create Operational Volunteer Team</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="Team name (e.g. Sylhet Flood Response)"
                className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              />
              <input
                type="text"
                value={teamObjective}
                onChange={(e) => setTeamObjective(e.target.value)}
                placeholder="Team objective"
                className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              />
              <select
                value={teamLeaderId}
                onChange={(e) => setTeamLeaderId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              >
                <option value="">Assign Team Leader (optional)</option>
                {approvedVols.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.volunteerCode} · {v.fullName}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
            >
              Create Team
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {teams.map((t) => (
              <div key={t.id} className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#1D2B24]">{t.name}</h3>
                    {t.objective && <p className="text-xs text-[#5C6B62] mt-0.5">{t.objective}</p>}
                  </div>
                  <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-[#EAF0EC] text-[#2F5241]">
                    {t.members.length} member(s)
                  </span>
                </div>
                {t.leaderName && (
                  <p className="text-xs text-[#43524A]">
                    Team Leader: <strong className="text-[#1D2B24]">{t.leaderName}</strong>
                  </p>
                )}
                {t.members.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-[#EFECE4]">
                    {t.members.map((m) => (
                      <div key={m.id} className="flex items-center justify-between text-xs">
                        <span className="text-[#1D2B24] font-medium">
                          {m.volunteerCode} · {m.fullName}
                        </span>
                        <span className="text-[#5C6B62]">{m.roleTitle}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* QR ATTENDANCE & VERIFIED CERTIFICATES */}
      {tab === 'qr_certs' && canVolunteer && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#2F5241]">
              <QrCode className="w-4 h-4" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#1D2B24]">Event QR Attendance Tokens</h2>
            </div>
            <p className="text-xs text-[#5C6B62]">
              Generate time-limited check-in or check-out codes. Only volunteers assigned to that event can redeem them; hours remain pending coordinator review.
            </p>
            <form onSubmit={handleGenerateQr} className="space-y-3">
              <select
                value={qrOppId}
                onChange={(e) => setQrOppId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              >
                {opportunities.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title} ({o.eventDate})
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <select
                  value={qrAction}
                  onChange={(e) => setQrAction(e.target.value as 'check_in' | 'check_out')}
                  className="flex-1 px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
                >
                  <option value="check_in">Check-In QR Token</option>
                  <option value="check_out">Check-Out QR Token</option>
                </select>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                >
                  Generate QR Code
                </button>
              </div>
            </form>

            <div className="space-y-2 pt-2 border-t border-[#EFECE4]">
              <p className="text-xs font-semibold text-[#43524A]">Active Valid Tokens ({qrTokens.length})</p>
              {qrTokens.length === 0 ? (
                <p className="text-xs text-[#5C6B62]">No active attendance QR codes right now.</p>
              ) : (
                qrTokens.map((tk) => (
                  <div
                    key={tk.id}
                    className="p-3 rounded-xl bg-[#FAF8F4] border border-[#E6E2D8] flex items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-mono text-sm font-bold text-[#2F5241]">{tk.tokenCode}</p>
                      <p className="text-[11px] text-[#5C6B62]">{tk.opportunityTitle}</p>
                    </div>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#EAF0EC] text-[#2F5241] uppercase">
                      {tk.actionType.replace('_', ' ')}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#2F5241]">
              <Award className="w-4 h-4" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#1D2B24]">Issue Verified Volunteer Certificate</h2>
            </div>
            <p className="text-xs text-[#5C6B62]">
              Certificates are generated strictly from coordinator-approved volunteer hours with a public verification code.
            </p>
            <form onSubmit={handleIssueCert} className="space-y-3">
              <select
                value={certVolId}
                onChange={(e) => setCertVolId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              >
                {approvedVols.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.volunteerCode} · {v.fullName}
                  </option>
                ))}
              </select>
              <select
                value={certType}
                onChange={(e) => setCertType(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              >
                <option value="Volunteer Participation Certificate">Volunteer Participation Certificate</option>
                <option value="Event Participation Certificate">Event Participation Certificate</option>
                <option value="Long-Term Volunteer Certificate">Long-Term Volunteer Certificate</option>
                <option value="Outstanding Volunteer Recognition">Outstanding Volunteer Recognition</option>
                <option value="Volunteer Leadership Certificate">Volunteer Leadership Certificate</option>
              </select>
              <input
                type="text"
                value={certTitle}
                onChange={(e) => setCertTitle(e.target.value)}
                placeholder="Activity / Milestone title (e.g. Dhaka Food Distribution Drive)"
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
              >
                Issue Verified Certificate
              </button>
            </form>

            <div className="space-y-2 pt-2 border-t border-[#EFECE4]">
              <p className="text-xs font-semibold text-[#43524A]">Issued Certificates ({certs.length})</p>
              {certs.map((c) => (
                <div
                  key={c.id}
                  className="p-3 rounded-xl bg-[#FAF8F4] border border-[#E6E2D8] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-bold text-[#2F5241]">{c.certificateCode}</p>
                    <p className="text-xs font-semibold text-[#1D2B24] truncate">
                      {c.volunteerName} · {c.verifiedHours}h
                    </p>
                    <p className="text-[11px] text-[#5C6B62] truncate">{c.title}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      downloadAuthenticatedPdf(
                        `/api/v1/volunteers/certificates/${c.id}/pdf`,
                        `Manobshetu-Certificate-${c.certificateCode}.pdf`,
                      )
                    }
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EAF0EC] text-[#2F5241] text-[11px] font-semibold hover:bg-[#DCE7DF] cursor-pointer"
                  >
                    <Download className="w-3 h-3" aria-hidden="true" />
                    <span>PDF</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* HOSPITALS & BLOOD DONATION CAMPS */}
      {tab === 'hospitals_camps' && canBlood && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#9E2A2B]">
              <Building2 className="w-4 h-4" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#1D2B24]">Verified Hospital &amp; Blood Bank Directory</h2>
            </div>
            <form onSubmit={handleAddHospital} className="space-y-2.5">
              <input
                type="text"
                required
                value={hospName}
                onChange={(e) => setHospName(e.target.value)}
                placeholder="Hospital or Blood Bank name"
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={hospDistrict}
                  onChange={(e) => setHospDistrict(e.target.value)}
                  placeholder="District"
                  className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
                />
                <input
                  type="text"
                  required
                  value={hospPhone}
                  onChange={(e) => setHospPhone(e.target.value)}
                  placeholder="Official contact phone"
                  className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
                />
              </div>
              <input
                type="text"
                required
                value={hospAddress}
                onChange={(e) => setHospAddress(e.target.value)}
                placeholder="Hospital street address"
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              />
              <input
                type="text"
                value={hospNotes}
                onChange={(e) => setHospNotes(e.target.value)}
                placeholder="Blood bank verification note (optional)"
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
              >
                Add Verified Hospital
              </button>
            </form>
            <div className="space-y-2 pt-2 border-t border-[#EFECE4] max-h-64 overflow-y-auto">
              {hospitals.map((h) => (
                <div key={h.id} className="p-3 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                  <p className="text-xs font-bold text-[#1D2B24]">{h.name}</p>
                  <p className="text-[11px] text-[#5C6B62]">
                    {h.district} · {h.contactPhone}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#9E2A2B]">
              <Calendar className="w-4 h-4" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#1D2B24]">Blood Donation Camps</h2>
            </div>
            <form onSubmit={handleCreateCamp} className="space-y-2.5">
              <input
                type="text"
                required
                value={campTitle}
                onChange={(e) => setCampTitle(e.target.value)}
                placeholder="Camp title (e.g. Mirpur Voluntary Blood Camp)"
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              />
              <input
                type="text"
                required
                value={campVenue}
                onChange={(e) => setCampVenue(e.target.value)}
                placeholder="Venue / Hospital hall"
                className="w-full px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={campDistrict}
                  onChange={(e) => setCampDistrict(e.target.value)}
                  placeholder="District"
                  className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
                />
                <input
                  type="date"
                  required
                  value={campDate}
                  onChange={(e) => setCampDate(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
                />
                <input
                  type="number"
                  min={5}
                  max={1000}
                  value={campSlots}
                  onChange={(e) => setCampSlots(e.target.value)}
                  placeholder="Slots"
                  className="px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#9E2A2B] text-white text-xs font-semibold hover:bg-[#822021] cursor-pointer"
              >
                Publish Blood Camp
              </button>
            </form>
            <div className="space-y-2 pt-2 border-t border-[#EFECE4] max-h-64 overflow-y-auto">
              {camps.map((c) => (
                <div key={c.id} className="p-3 rounded-xl bg-[#FAF8F4] border border-[#EFECE4] flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#1D2B24]">{c.title}</p>
                    <p className="text-[11px] text-[#5C6B62]">
                      {c.campCode} · {c.district} · {formatDate(c.campDate, language)}
                    </p>
                  </div>
                  <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-[#FBECEB] text-[#9E2A2B] tabular-nums">
                    {c.registeredCount}/{c.availableSlots} slots
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SYSTEM ADMINISTRATION: ROLES & ACCESS */}
      {tab === 'access' && isSuperAdmin && (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-[#2F5241]">
            <Shield className="w-4 h-4" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-[#1D2B24]">Role-Based Access Control (RBAC)</h2>
              <p className="text-xs text-[#5C6B62]">
                Permissions are enforced server-side on every protected API endpoint and logged in the platform audit trail.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-[#EEF2EE] text-[#43524A] text-xs uppercase">
                  <th className="py-2.5 px-3 rounded-l-lg">Account</th>
                  <th className="py-2.5 px-3">Primary Role</th>
                  <th className="py-2.5 px-3">Operational Capabilities</th>
                  <th className="py-2.5 px-3 rounded-r-lg text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE4]">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-[#1D2B24]">{u.name}</p>
                      <p className="text-xs text-[#5C6B62]">{u.email}</p>
                    </td>
                    <td className="py-3 px-3">
                      <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-[#EAF0EC] text-[#2F5241] capitalize">
                        {u.role.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex flex-wrap gap-1.5">
                        {(['volunteer_coordinator', 'blood_coordinator'] as const).map((cap) => {
                          const has = u.capabilities.includes(cap) || u.role === 'admin';
                          return (
                            <button
                              key={cap}
                              type="button"
                              disabled={u.role === 'admin'}
                              onClick={() => handleToggleCapability(u, cap)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer disabled:opacity-60 ${
                                has
                                  ? 'bg-[#2F5241] text-white'
                                  : 'bg-[#FAF8F4] border border-[#DDD8CC] text-[#5C6B62]'
                              }`}
                            >
                              {cap === 'volunteer_coordinator' ? 'Volunteer Coord' : 'Blood Coord'}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <span className="text-xs font-semibold text-[#2F5241] capitalize">{u.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
