import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Award, CheckCircle2, Download, ExternalLink, QrCode, ShieldCheck } from 'lucide-react';
import { apiRequest, ApiError, downloadAuthenticatedPdf } from '../services/api';
import { VolunteerProfile } from '../domain/volunteer';
import { formatDate } from '../i18n/formatters';

interface VolunteerCert {
  id: number;
  certificateCode: string;
  certificateType: string;
  title: string;
  verifiedHours: number;
  issuedAt: string;
}

export function VolunteerCredentialsSection({
  profile,
  approvedHours,
  language,
  onNavigate,
  onAttendanceUpdated,
}: {
  profile: VolunteerProfile;
  approvedHours: number;
  language: 'en' | 'bn';
  onNavigate: (path: string) => void;
  onAttendanceUpdated: () => void;
}) {
  const [certs, setCerts] = useState<VolunteerCert[]>([]);
  const [qrCodeInput, setQrCodeInput] = useState('');
  const [qrMsg, setQrMsg] = useState<string | null>(null);
  const [qrErr, setQrErr] = useState<string | null>(null);
  const [submittingQr, setSubmittingQr] = useState(false);

  const loadCerts = useCallback(async () => {
    try {
      const res = await apiRequest<{ certificates: VolunteerCert[] }>('/api/v1/volunteers/certificates/mine');
      setCerts(res.certificates);
    } catch {
      setCerts([]);
    }
  }, []);

  useEffect(() => {
    loadCerts();
  }, [loadCerts]);

  const handleRedeemQr = async (e: FormEvent) => {
    e.preventDefault();
    if (!qrCodeInput.trim()) return;
    setSubmittingQr(true);
    setQrMsg(null);
    setQrErr(null);
    try {
      const res = await apiRequest<{
        attendance: { opportunityTitle: string; actionType: string; submittedHours: number };
      }>('/api/v1/volunteers/attendance/qr-redeem', {
        method: 'POST',
        body: JSON.stringify({ tokenCode: qrCodeInput.trim() }),
      });
      setQrCodeInput('');
      setQrMsg(
        res.attendance.actionType === 'check_in'
          ? `Checked in successfully for "${res.attendance.opportunityTitle}".`
          : `Checked out of "${res.attendance.opportunityTitle}" (${res.attendance.submittedHours}h submitted for coordinator review).`,
      );
      onAttendanceUpdated();
    } catch (err) {
      setQrErr(err instanceof ApiError ? err.message : 'Unable to verify attendance QR code.');
    } finally {
      setSubmittingQr(false);
    }
  };

  const milestones = [
    { label: 'Verified Member', unlocked: profile.status === 'approved' },
    { label: '5+ Verified Hours', unlocked: approvedHours >= 5 },
    { label: '25+ Verified Hours', unlocked: approvedHours >= 25 },
    { label: 'Certificate Holder', unlocked: certs.length > 0 },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Digital Volunteer ID Card */}
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#2F5241]">
              Digital Identity
            </p>
            <h3 className="text-base font-bold text-[#1D2B24]">My Volunteer ID Card</h3>
          </div>
          {profile.status === 'approved' && (
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedPdf(
                  '/api/v1/volunteers/id-card/pdf',
                  `Manobshetu-Volunteer-ID-${profile.volunteerCode}.pdf`,
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download ID PDF</span>
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-[#2F5241]/25 bg-gradient-to-br from-[#2F5241] to-[#1D2B24] text-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-bold tracking-wide">মানবসেতু · MANOBSHETU</p>
              <p className="text-[10px] text-[#AFC8B4] uppercase tracking-wider">
                Official Volunteer Credential
              </p>
            </div>
            <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-lg bg-white/15">
              {profile.volunteerCode}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-lg font-bold">{profile.fullName}</p>
              <p className="text-xs text-[#D8E5DD]">
                {profile.district} · {profile.workingArea}
              </p>
              <p className="text-xs text-[#AFC8B4] capitalize">
                Status: {profile.status.replace(/_/g, ' ')} · {approvedHours.toFixed(1)} verified hrs
              </p>
            </div>

            <button
              type="button"
              onClick={() => onNavigate(`/verify/${profile.volunteerCode}`)}
              title="Open public privacy-safe verification page"
              className="shrink-0 w-16 h-16 rounded-xl bg-white p-2 flex flex-col items-center justify-center text-[#1D2B24] hover:bg-[#FAF8F4] cursor-pointer"
            >
              <QrCode className="w-9 h-9 text-[#2F5241]" aria-hidden="true" />
              <span className="text-[8px] font-bold uppercase tracking-wider mt-0.5">Verify</span>
            </button>
          </div>

          <div className="pt-2 border-t border-white/15 flex items-center justify-between text-[11px] text-[#D8E5DD]">
            <span>Public verification hides phone &amp; emergency contacts</span>
            <button
              type="button"
              onClick={() => onNavigate(`/verify/${profile.volunteerCode}`)}
              className="inline-flex items-center gap-1 underline hover:text-white cursor-pointer"
            >
              <span>/verify/{profile.volunteerCode}</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* QR Attendance Check-In / Check-Out */}
        <div className="pt-2 border-t border-[#EFECE4] space-y-2.5">
          <div className="flex items-center gap-2 text-[#2F5241]">
            <QrCode className="w-4 h-4" aria-hidden="true" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#1D2B24]">
              Event QR Attendance Check-In / Check-Out
            </h4>
          </div>
          <form onSubmit={handleRedeemQr} className="flex gap-2">
            <input
              type="text"
              value={qrCodeInput}
              onChange={(e) => setQrCodeInput(e.target.value)}
              placeholder="Enter event QR code (e.g. QR-1-A9B2C3D4)"
              aria-label="Event QR attendance code"
              className="flex-1 px-3 py-2 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs font-mono uppercase"
            />
            <button
              type="submit"
              disabled={submittingQr}
              className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
            >
              {submittingQr ? 'Verifying...' : 'Redeem QR'}
            </button>
          </form>
          {qrMsg && (
            <p role="status" className="text-xs font-medium text-[#2F5241] flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{qrMsg}</span>
            </p>
          )}
          {qrErr && (
            <p role="alert" className="text-xs font-medium text-[#9E2A2B]">
              {qrErr}
            </p>
          )}
        </div>
      </div>

      {/* Verified Certificates & Milestones */}
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-[#2F5241]">
          <Award className="w-4 h-4" aria-hidden="true" />
          <div>
            <h3 className="text-base font-bold text-[#1D2B24]">Verified Certificates &amp; Milestones</h3>
            <p className="text-xs text-[#5C6B62]">
              Issued strictly from coordinator-approved participation and verified hours.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {milestones.map((m) => (
            <span
              key={m.label}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold ${
                m.unlocked
                  ? 'bg-[#EAF0EC] text-[#2F5241]'
                  : 'bg-[#FAF8F4] border border-[#E6E2D8] text-[#8B968F]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{m.label}</span>
            </span>
          ))}
        </div>

        {certs.length === 0 ? (
          <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#EFECE4] text-xs text-[#5C6B62]">
            No verified certificates issued yet. Complete an assigned volunteer event and have your
            coordinator approve your hours to receive a downloadable verified PDF certificate.
          </div>
        ) : (
          <div className="space-y-2.5">
            {certs.map((c) => (
              <div
                key={c.id}
                className="p-4 rounded-xl bg-[#FAF8F4] border border-[#E6E2D8] flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-0.5">
                  <p className="text-xs font-mono font-bold text-[#2F5241]">{c.certificateCode}</p>
                  <p className="text-sm font-bold text-[#1D2B24]">{c.title}</p>
                  <p className="text-xs text-[#5C6B62]">
                    {c.certificateType} · {c.verifiedHours.toFixed(1)} verified hrs ·{' '}
                    {formatDate(c.issuedAt, language)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate(`/verify/${c.certificateCode}`)}
                    className="px-3 py-1.5 rounded-lg border border-[#DDD8CC] bg-white text-xs font-semibold text-[#43524A] hover:bg-[#FAF8F4] cursor-pointer"
                  >
                    Verify
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadAuthenticatedPdf(
                        `/api/v1/volunteers/certificates/${c.id}/pdf`,
                        `Manobshetu-Certificate-${c.certificateCode}.pdf`,
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>PDF</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
