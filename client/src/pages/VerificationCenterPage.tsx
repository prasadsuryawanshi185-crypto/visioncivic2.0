import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, RefreshCw, ShieldCheck, Upload, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  decideVerificationApi,
  fetchVerificationQueue,
  submitCitizenConfirmationApi,
  submitVerificationEvidence,
} from '../services/accountabilityApi';

const STATUS_STYLE: Record<string, string> = {
  PENDING_VERIFICATION: 'bg-blue-50 text-blue-700 border-blue-200',
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-red-50 text-red-700 border-red-200',
  SUSPICIOUS_EVIDENCE: 'bg-rose-50 text-rose-800 border-rose-300',
  MANUAL_REVIEW_REQUIRED: 'bg-amber-50 text-amber-800 border-amber-200',
};

export const VerificationCenterPage: React.FC = () => {
  const { user } = useAuth();
  const isAuthority = user?.role === 'AUTHORITY';
  const isStaff = user?.role === 'AUTHORITY' || user?.role === 'CONTRACTOR';

  const [queue, setQueue] = useState<any>(null);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  // Evidence submission form
  const [issueId, setIssueId] = useState('CIV-1042');
  const [afterImageUrl, setAfterImageUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [claimedLat, setClaimedLat] = useState('');
  const [claimedLng, setClaimedLng] = useState('');
  const [claimedCaptureAt, setClaimedCaptureAt] = useState('');
  const [repairDescription, setRepairDescription] = useState('');

  // Citizen confirmation form
  const [citIssueId, setCitIssueId] = useState('CIV-1042');
  const [citConfirmed, setCitConfirmed] = useState(false);
  const [citComment, setCitComment] = useState('');
  const [citRating, setCitRating] = useState(3);

  const load = async () => {
    if (!isStaff) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetchVerificationQueue(statusFilter);
      setQueue(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load verification center.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [isStaff, statusFilter]);

  const handleSubmitEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setToast(null);
    try {
      const fd = new FormData();
      fd.append('issueId', issueId.trim());
      if (file) fd.append('image', file);
      if (afterImageUrl.trim()) fd.append('afterImageUrl', afterImageUrl.trim());
      if (claimedLat.trim()) fd.append('claimedLat', claimedLat.trim());
      if (claimedLng.trim()) fd.append('claimedLng', claimedLng.trim());
      if (claimedCaptureAt.trim()) fd.append('claimedCaptureAt', new Date(claimedCaptureAt).toISOString());
      fd.append('repairDescription', repairDescription);
      const res = await submitVerificationEvidence(fd);
      setToast(`Evidence ${res.evidenceId} evaluated → Status: ${res.status} (Confidence ${res.confidenceScore}/100, AI Used: ${res.aiUsed ? 'Yes' : 'No / Fallback'}).`);
      setRepairDescription('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed.');
    }
  };

  const handleDecision = async (resultId: string, decision: 'VERIFIED' | 'REJECTED' | 'SUSPICIOUS_EVIDENCE') => {
    try {
      await decideVerificationApi(resultId, decision, decisionNotes[resultId] || `Official review: ${decision}`);
      setToast(`Verification ${resultId} updated to ${decision}. Audit trail recorded.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed.');
    }
  };

  const handleCitizenConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await submitCitizenConfirmationApi({
        issueId: citIssueId.trim(),
        confirmedResolved: citConfirmed,
        requestReinspection: !citConfirmed,
        rating: citRating,
        comment: citComment,
      });
      setToast(
        citConfirmed
          ? `Confirmation saved for ${res.issueId}.`
          : `Reinspection requested for ${res.issueId}. Issue flagged for neutral manual review.`
      );
      setCitComment('');
      if (isStaff) await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirmation failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#172B2A] text-white rounded-2xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#0D9488]/25 text-[#43D6C2] border border-[#0D9488]/40">
            <ShieldCheck className="h-3.5 w-3.5" /> Authenticity-Based Repair Verification Engine
          </span>
          <h1 className="text-2xl font-extrabold mt-2">Multi-Layer Evidence Validation & Human Approval</h1>
          <p className="text-sm text-[#DCEFEA]/85 mt-1">
            Validates file integrity, GPS proximity, server-anchored timestamps, Gemini Vision (when available), and citizen confirmation.
            AI fallback never certifies repairs automatically.
          </p>
        </div>
        {isStaff && (
          <button
            onClick={load}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-sm font-semibold self-start md:self-auto"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        )}
      </div>

      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
        <span>
          <strong>Evidence Caveat:</strong> Metadata, GPS coordinates, and AI visual comparison are supporting evidence only — NOT absolute proof of physical repair authenticity. Final approval requires authorized official review.
        </span>
      </div>

      {toast && <div className="p-3 rounded-xl bg-[#DCEFEA] border border-[#0D9488]/30 text-[#172B2A] text-sm font-medium">{toast}</div>}
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}

      {/* Citizen confirmation form (available to citizens & authority) */}
      {user && ['CITIZEN', 'AUTHORITY'].includes(user.role) && (
        <form onSubmit={handleCitizenConfirm} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5 space-y-3">
          <h2 className="text-base font-bold text-[#172B2A] dark:text-white">Citizen Repair Confirmation / Request Reinspection</h2>
          <p className="text-xs text-[#52766B]">
            Reporting an incomplete repair flags the ticket for neutral manual review without accusing anyone of fraud.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <input
              value={citIssueId}
              onChange={(e) => setCitIssueId(e.target.value)}
              placeholder="Issue ID"
              className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
            />
            <select
              value={citConfirmed ? 'YES' : 'NO'}
              onChange={(e) => setCitConfirmed(e.target.value === 'YES')}
              className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
            >
              <option value="NO">Issue Persists — Request Reinspection</option>
              <option value="YES">Confirm Repair Resolved</option>
            </select>
            <select
              value={citRating}
              onChange={(e) => setCitRating(Number(e.target.value))}
              className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
            >
              {[5, 4, 3, 2, 1].map((r) => (
                <option key={r} value={r}>Rating: {r}/5</option>
              ))}
            </select>
            <input
              value={citComment}
              onChange={(e) => setCitComment(e.target.value)}
              placeholder="Details / observation"
              className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#172B2A] text-white text-xs font-semibold hover:bg-[#24403E]"
          >
            Submit Citizen Confirmation
          </button>
        </form>
      )}

      {/* Evidence Submission Form (Contractor / Authority) */}
      {isStaff && (
        <form onSubmit={handleSubmitEvidence} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5 space-y-3">
          <h2 className="text-base font-bold text-[#172B2A] dark:text-white flex items-center gap-2">
            <Upload className="h-4 w-4 text-[#0D9488]" /> Submit Repair Evidence Package
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <input
              value={issueId}
              onChange={(e) => setIssueId(e.target.value)}
              placeholder="Issue ID (e.g. CIV-1042)"
              required
              className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
            />
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="px-3 py-1.5 rounded border border-[#C8DED6] bg-white"
            />
            <input
              value={afterImageUrl}
              onChange={(e) => setAfterImageUrl(e.target.value)}
              placeholder="Or HTTPS after-image URL"
              className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
            />
            <input
              value={claimedLat}
              onChange={(e) => setClaimedLat(e.target.value)}
              placeholder="Claimed Latitude (e.g. 12.9746)"
              className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
            />
            <input
              value={claimedLng}
              onChange={(e) => setClaimedLng(e.target.value)}
              placeholder="Claimed Longitude (e.g. 77.6062)"
              className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
            />
            <input
              type="datetime-local"
              value={claimedCaptureAt}
              onChange={(e) => setClaimedCaptureAt(e.target.value)}
              className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
            />
          </div>
          <input
            value={repairDescription}
            onChange={(e) => setRepairDescription(e.target.value)}
            placeholder="Describe repair work completed (materials, compaction, clearance...)"
            className="w-full px-3 py-2 rounded border border-[#C8DED6] text-xs bg-white"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E]"
          >
            Validate & Queue for Official Review
          </button>
        </form>
      )}

      {/* Verification Queue */}
      {!isStaff ? (
        <div className="p-8 bg-white rounded-xl border border-[#C8DED6] text-center text-sm text-[#52766B]">
          Sign in as an Authority officer or Contractor to view the evidence verification queue.
          <div>
            <Link to="/login" className="inline-block mt-3 px-4 py-2 rounded-lg bg-[#0D9488] text-white text-xs font-semibold">
              Sign In
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-[#172B2A] dark:text-white">
              Verification Queue ({queue?.items?.length || 0})
            </h2>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-[#C8DED6] text-xs bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="PENDING_VERIFICATION">Pending Verification</option>
              <option value="MANUAL_REVIEW_REQUIRED">Manual Review Required</option>
              <option value="SUSPICIOUS_EVIDENCE">Suspicious Evidence</option>
              <option value="VERIFIED">Verified</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>

          {(queue?.items || []).length === 0 ? (
            <div className="p-8 bg-white rounded-xl border border-[#C8DED6] text-center text-sm text-[#52766B]">
              No repair evidence packages submitted yet. Use the form above to submit and validate one.
            </div>
          ) : (
            queue.items.map((item: any) => (
              <div key={item.id} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Link to={`/issues/${item.issueId}`} className="font-bold text-[#0D9488] hover:underline">
                      {item.issueId}
                    </Link>
                    <span className="ml-2 text-xs text-[#718B81] font-mono">{item.id}</span>
                    <div className="text-xs text-[#52766B]">
                      AI Used: <strong>{item.aiUsed ? `Yes (${item.aiProvider})` : 'No — Fallback / Manual Review'}</strong> · Server Received: {new Date(item.evidence.serverSubmittedAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#172B2A]">Score: {item.confidenceScore}/100</span>
                    <span className={`px-2.5 py-0.5 rounded-full border text-xs font-bold ${STATUS_STYLE[item.status] || ''}`}>
                      {item.status}
                    </span>
                  </div>
                </div>

                {/* Per-check breakdown */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  {item.checks.map((ck: any) => (
                    <div key={ck.key} className="p-2.5 rounded-lg border border-[#C8DED6] bg-[#E8F5F0]/40">
                      <div className="flex justify-between font-bold text-[#172B2A]">
                        <span>{ck.label}</span>
                        <span>{ck.score}/{ck.maxScore}</span>
                      </div>
                      <div className="text-[11px] font-semibold mt-0.5 text-[#0D9488]">{ck.status}</div>
                      <p className="text-[11px] text-[#52766B] mt-0.5">{ck.reason}</p>
                    </div>
                  ))}
                </div>

                {isAuthority && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[#C8DED6]">
                    <input
                      value={decisionNotes[item.id] || ''}
                      onChange={(e) => setDecisionNotes({ ...decisionNotes, [item.id]: e.target.value })}
                      placeholder="Official review notes..."
                      className="flex-1 px-3 py-1.5 rounded border border-[#C8DED6] text-xs bg-white"
                    />
                    <button
                      onClick={() => handleDecision(item.id, 'VERIFIED')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0D9488] text-white text-xs font-semibold"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                    </button>
                    <button
                      onClick={() => handleDecision(item.id, 'REJECTED')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Reject
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
