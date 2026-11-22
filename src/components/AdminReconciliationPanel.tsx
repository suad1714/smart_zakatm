import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  HardDriveDownload,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../services/api';
import { formatBdt, formatDate, formatNumber } from '../i18n/formatters';
import type { LanguageCode as Language } from '../domain/types';

interface AdminDonationRow {
  id: number;
  date: string;
  type: 'zakat' | 'donation';
  amountBdt: number;
  paymentMethod: string;
  status: 'pending' | 'succeeded' | 'failed' | 'cancelled' | 'refunded';
  providerReference: string | null;
  summaryLabel: string;
  isSandbox: boolean;
  reconciledAt: string | null;
  refundedAt: string | null;
  refundReason: string | null;
  donorName: string;
  donorEmail: string | null;
  receiptRef: string | null;
}

interface ReconciliationPayload {
  transactions: AdminDonationRow[];
  summaryByStatus: Record<string, { count: number; totalBdt: number }>;
}

interface SystemHealthPayload {
  readiness: {
    nodeEnv: string;
    paymentMode: 'sandbox' | 'live';
    sandboxOtpPreviewEnabled: boolean;
    aiAssistantLiveModelConfigured: boolean;
    livePaymentGateways: {
      bkashConfigured: boolean;
      nagadConfigured: boolean;
      sslcommerzConfigured: boolean;
    };
    rateLimitStore: string;
    databaseEngine: string;
  };
  databaseCounts: {
    users: number;
    donations: number;
    auditLogs: number;
    activeSessions: number;
  };
  checkedAt: string;
}

export function AdminReconciliationPanel({
  language,
  onMutated,
}: {
  language: Language;
  onMutated?: () => void;
}) {
  const [recon, setRecon] = useState<ReconciliationPayload | null>(null);
  const [health, setHealth] = useState<SystemHealthPayload | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'succeeded' | 'pending' | 'failed' | 'refunded'>('all');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Accessible refund confirmation modal state
  const [refundTarget, setRefundTarget] = useState<AdminDonationRow | null>(null);
  const [refundReason, setRefundReason] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [reconRes, healthRes] = await Promise.all([
        apiRequest<ReconciliationPayload>('/api/v1/admin/reconciliation'),
        apiRequest<SystemHealthPayload>('/api/v1/admin/system/health').catch(() => null),
      ]);
      setRecon(reconRes);
      if (healthRes) setHealth(healthRes);
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load reconciliation data.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleMarkReconciled = async (donationId: number) => {
    setBusyId(donationId);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/admin/reconciliation/${donationId}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'reconcile' }),
      });
      setNotice({ type: 'ok', text: `Transaction #${donationId} marked as reconciled and logged.` });
      await loadData();
      onMutated?.();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to reconcile transaction.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRefund = async () => {
    if (!refundTarget) return;
    const cleanReason = refundReason.trim();
    if (cleanReason.length < 5) {
      setNotice({ type: 'err', text: 'Please enter a refund reason of at least 5 characters.' });
      return;
    }
    setBusyId(refundTarget.id);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/admin/reconciliation/${refundTarget.id}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'refund', reason: cleanReason }),
      });
      setNotice({
        type: 'ok',
        text: `Refund recorded for ${refundTarget.receiptRef || `TX-${refundTarget.id}`}. Campaign & case totals adjusted atomically.`,
      });
      setRefundTarget(null);
      setRefundReason('');
      await loadData();
      onMutated?.();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to record refund.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateBackup = async () => {
    setBackupBusy(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ backup: { filename: string; sizeBytes: number; mode: string } }>(
        '/api/v1/admin/system/backup',
        { method: 'POST' },
      );
      const kb = Math.max(1, Math.round(res.backup.sizeBytes / 1024));
      setNotice({
        type: 'ok',
        text: `SQLite snapshot created: ${res.backup.filename} (${kb} KB). Logged in platform audit trail.`,
      });
      onMutated?.();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to create database backup.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  if (loading && !recon) {
    return (
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-8 text-sm text-[#5C6B62]">
        Loading payment reconciliation ledger & system health...
      </div>
    );
  }

  const succeededStats = recon?.summaryByStatus?.succeeded ?? { count: 0, totalBdt: 0 };
  const pendingStats = recon?.summaryByStatus?.pending ?? { count: 0, totalBdt: 0 };
  const failedCount =
    (recon?.summaryByStatus?.failed?.count ?? 0) + (recon?.summaryByStatus?.cancelled?.count ?? 0);
  const refundedStats = recon?.summaryByStatus?.refunded ?? { count: 0, totalBdt: 0 };

  const filteredDonations = (recon?.transactions ?? []).filter((row) =>
    statusFilter === 'all'
      ? true
      : statusFilter === 'failed'
        ? row.status === 'failed' || row.status === 'cancelled'
        : row.status === statusFilter,
  );

  return (
    <div className="space-y-6">
      {notice && (
        <div
          role={notice.type === 'err' ? 'alert' : 'status'}
          className={`p-3.5 rounded-xl text-xs font-medium border flex items-center justify-between gap-3 ${
            notice.type === 'ok'
              ? 'bg-[#EAF0EC] border-[#C6D8CC] text-[#2F5241]'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="p-1 rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary KPIs */}
      {recon && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4">
            <p className="text-xs text-[#5C6B62]">Verified Succeeded</p>
            <p className="text-2xl font-bold text-[#2F5241] mt-1 tabular-nums">
              {formatNumber(succeededStats.count, language)}
            </p>
            <p className="text-[11px] text-[#5C6B62] mt-0.5 tabular-nums">
              {formatBdt(succeededStats.totalBdt, language)}
            </p>
          </div>
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4">
            <p className="text-xs text-[#5C6B62]">Pending Verification</p>
            <p className="text-2xl font-bold text-[#8C6429] mt-1 tabular-nums">
              {formatNumber(pendingStats.count, language)}
            </p>
          </div>
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4">
            <p className="text-xs text-[#5C6B62]">Failed / Cancelled</p>
            <p className="text-2xl font-bold text-[#9E2A2B] mt-1 tabular-nums">
              {formatNumber(failedCount, language)}
            </p>
          </div>
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4">
            <p className="text-xs text-[#5C6B62]">Refunded</p>
            <p className="text-2xl font-bold text-[#1D2B24] mt-1 tabular-nums">
              {formatNumber(refundedStats.count, language)}
            </p>
          </div>
        </div>
      )}

      {/* Payment Reconciliation Ledger */}
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#1D2B24]">
              Payment Reconciliation & Refund Control
            </h2>
            <p className="text-xs text-[#5C6B62] mt-0.5">
              Audit every payment reference, mark verified bank/MFS settlements reconciled, or record atomic refunds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filter transactions by status"
              className="inline-flex items-center p-1 rounded-xl bg-[#F3F0E8] border border-[#E6E2D8]"
            >
              {(['all', 'succeeded', 'pending', 'failed', 'refunded'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  aria-pressed={statusFilter === st}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                    statusFilter === st
                      ? 'bg-white text-[#1D2B24] shadow-xs'
                      : 'text-[#55645C] hover:text-[#1D2B24]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={loadData}
              className="p-2 rounded-xl border border-[#DDD8CC] bg-white text-[#43524A] hover:bg-[#FAF8F4] cursor-pointer"
              aria-label="Refresh reconciliation ledger"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#EFECE4] text-[#5C6B62]">
                <th className="py-2.5 pr-3 font-semibold">Reference</th>
                <th className="py-2.5 pr-3 font-semibold">Donor</th>
                <th className="py-2.5 pr-3 font-semibold">Type & Method</th>
                <th className="py-2.5 pr-3 font-semibold">Status</th>
                <th className="py-2.5 pr-3 font-semibold text-right">Amount</th>
                <th className="py-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4]">
              {filteredDonations.map((row) => (
                <tr key={row.id} className="hover:bg-[#FAF8F4]/80">
                  <td className="py-3 pr-3">
                    <p className="font-mono font-semibold text-[#1D2B24]">
                      {row.receiptRef || `TX-${row.id}`}
                    </p>
                    {row.providerReference && (
                      <p className="text-[11px] text-[#6B7971] font-mono">{row.providerReference}</p>
                    )}
                    <p className="text-[11px] text-[#6B7971]">{formatDate(row.date, language)}</p>
                  </td>
                  <td className="py-3 pr-3">
                    <p className="font-semibold text-[#1D2B24]">{row.donorName}</p>
                    {row.donorEmail && <p className="text-[11px] text-[#5C6B62]">{row.donorEmail}</p>}
                  </td>
                  <td className="py-3 pr-3">
                    <span className="inline-block px-2 py-0.5 rounded bg-[#EAF0EC] text-[#2F5241] font-semibold uppercase text-[10px]">
                      {row.type}
                    </span>
                    <p className="text-[11px] text-[#5C6B62] mt-1 uppercase">
                      {row.paymentMethod.replace(/_/g, ' ')} {row.isSandbox ? '· Sandbox' : ''}
                    </p>
                  </td>
                  <td className="py-3 pr-3">
                    <span
                      className={`inline-block px-2 py-0.5 rounded font-semibold capitalize ${
                        row.status === 'succeeded'
                          ? 'bg-[#EAF0EC] text-[#2F5241]'
                          : row.status === 'pending'
                            ? 'bg-amber-50 text-amber-800'
                            : row.status === 'refunded'
                              ? 'bg-[#F3F0E8] text-[#43524A]'
                              : 'bg-red-50 text-red-800'
                      }`}
                    >
                      {row.status}
                    </span>
                    {row.reconciledAt && (
                      <p className="text-[10px] text-[#2F5241] mt-1">
                        Reconciled {formatDate(row.reconciledAt, language)}
                      </p>
                    )}
                    {row.refundReason && (
                      <p className="text-[10px] text-[#9E2A2B] mt-1 max-w-[180px] truncate" title={row.refundReason}>
                        Reason: {row.refundReason}
                      </p>
                    )}
                  </td>
                  <td className="py-3 pr-3 text-right font-bold text-[#1D2B24] tabular-nums">
                    {formatBdt(row.amountBdt, language)}
                  </td>
                  <td className="py-3 text-right">
                    {row.status === 'succeeded' ? (
                      <div className="inline-flex items-center gap-1.5">
                        {!row.reconciledAt && (
                          <button
                            type="button"
                            disabled={busyId === row.id}
                            onClick={() => handleMarkReconciled(row.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EAF0EC] text-[#2F5241] font-semibold hover:bg-[#DCE5DE] disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Reconcile</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() => {
                            setRefundTarget(row);
                            setRefundReason('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-800 font-semibold hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Refund</span>
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-[#6B7971]">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {filteredDonations.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#5C6B62]">
                    No transactions match the selected status filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* System Readiness & SQLite Backup */}
      {health && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#2F5241]" aria-hidden="true" />
              <h2 className="text-base font-bold text-[#1D2B24]">
                Production Readiness & Gateway Status
              </h2>
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <dt className="text-[#5C6B62]">Payment Mode</dt>
                <dd className="font-bold text-[#1D2B24] uppercase mt-0.5">
                  {health.readiness.paymentMode}
                </dd>
              </div>
              <div className="p-3 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <dt className="text-[#5C6B62]">Database Engine</dt>
                <dd className="font-bold text-[#2F5241] mt-0.5 uppercase">
                  {health.readiness.databaseEngine.replace(/_/g, ' ')}
                </dd>
              </div>
              <div className="p-3 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <dt className="text-[#5C6B62]">Rate Limiting</dt>
                <dd className="font-bold text-[#2F5241] mt-0.5">
                  Persistent SQLite Buckets
                </dd>
              </div>
              <div className="p-3 rounded-xl bg-[#FAF8F4] border border-[#EFECE4]">
                <dt className="text-[#5C6B62]">AI Assistant</dt>
                <dd className="font-bold text-[#1D2B24] mt-0.5">
                  {health.readiness.aiAssistantLiveModelConfigured
                    ? 'Live Model Configured'
                    : 'Deterministic Guidance Fallback'}
                </dd>
              </div>
            </dl>
            <div className="pt-2 border-t border-[#EFECE4]">
              <p className="text-xs font-semibold text-[#1D2B24] mb-2">
                Live Payment Gateway Credentials (Awaiting Merchant Keys)
              </p>
              <div className="flex flex-wrap gap-2 text-xs">
                {(
                  [
                    ['bKash', health.readiness.livePaymentGateways.bkashConfigured],
                    ['Nagad', health.readiness.livePaymentGateways.nagadConfigured],
                    ['SSLCommerz', health.readiness.livePaymentGateways.sslcommerzConfigured],
                  ] as const
                ).map(([name, ready]) => (
                  <span
                    key={name}
                    className={`px-3 py-1 rounded-lg font-semibold ${
                      ready
                        ? 'bg-[#EAF0EC] text-[#2F5241]'
                        : 'bg-[#F4EBDD] text-[#6B4E21]'
                    }`}
                  >
                    {name}: {ready ? 'Configured' : 'Sandbox / Awaiting Credentials'}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-[#E6E2D8] rounded-2xl p-6 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[#2F5241]" aria-hidden="true" />
                <h2 className="text-base font-bold text-[#1D2B24]">Database Integrity & Backup</h2>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div className="p-2.5 rounded-lg bg-[#FAF8F4] border border-[#EFECE4]">
                  <span className="text-[#5C6B62] block">Accounts</span>
                  <strong className="text-[#1D2B24] text-sm">{health.databaseCounts.users}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-[#FAF8F4] border border-[#EFECE4]">
                  <span className="text-[#5C6B62] block">Donations</span>
                  <strong className="text-[#1D2B24] text-sm">{health.databaseCounts.donations}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-[#FAF8F4] border border-[#EFECE4]">
                  <span className="text-[#5C6B62] block">Audit Logs</span>
                  <strong className="text-[#1D2B24] text-sm">{health.databaseCounts.auditLogs}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-[#FAF8F4] border border-[#EFECE4]">
                  <span className="text-[#5C6B62] block">Active Sessions</span>
                  <strong className="text-[#1D2B24] text-sm">{health.databaseCounts.activeSessions}</strong>
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={backupBusy}
              onClick={handleCreateBackup}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#2F5241] text-white text-xs font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
            >
              <HardDriveDownload className="w-4 h-4" aria-hidden="true" />
              <span>{backupBusy ? 'Creating snapshot...' : 'Create SQLite Backup Snapshot'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Refund Confirmation Modal */}
      {refundTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="refund-confirm-title"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-[#9E2A2B]">
                <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
                <h3 id="refund-confirm-title" className="text-base font-bold text-[#1D2B24]">
                  Confirm Atomic Refund
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                aria-label="Close refund dialog"
                className="p-1.5 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-[#43524A] space-y-1.5 bg-[#FAF8F4] p-3.5 rounded-xl border border-[#EFECE4]">
              <p>
                Receipt: <strong className="font-mono">{refundTarget.receiptRef || `TX-${refundTarget.id}`}</strong>
              </p>
              <p>
                Donor: <strong>{refundTarget.donorName}</strong>
              </p>
              <p>
                Amount: <strong className="tabular-nums">{formatBdt(refundTarget.amountBdt, language)}</strong>
              </p>
              <p className="text-[#9E2A2B] pt-1">
                This action marks the donation refunded, deducts its allocated amounts from campaign/patient totals inside a database transaction, and writes an immutable audit log entry.
              </p>
            </div>

            <div>
              <label htmlFor="refund-reason-input" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                Refund Reason (required, min 5 characters)
              </label>
              <textarea
                id="refund-reason-input"
                rows={3}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="e.g. Duplicate bKash charge confirmed with gateway settlement report"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-xs focus:outline-none focus:ring-2 focus:ring-[#9E2A2B]"
              />
            </div>

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="flex-1 py-2.5 rounded-xl border border-[#DDD8CC] bg-white text-xs font-semibold text-[#1D2B24] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === refundTarget.id || refundReason.trim().length < 5}
                onClick={handleConfirmRefund}
                className="flex-1 py-2.5 rounded-xl bg-[#9E2A2B] text-white text-xs font-semibold hover:bg-[#822021] disabled:opacity-50 cursor-pointer"
              >
                {busyId === refundTarget.id ? 'Processing...' : 'Confirm Refund'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
