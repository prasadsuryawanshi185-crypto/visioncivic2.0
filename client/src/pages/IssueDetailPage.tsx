import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Flag,
  GitBranch,
  HardHat,
  RefreshCw,
  ShieldCheck,
  Upload,
  Users,
  XCircle,
  Zap,
} from 'lucide-react';
import { ContractorScorecard, Issue, RootCauseGraph } from '../types';
import {
  addRootCauseTag,
  assignContractor,
  fetchContractors,
  fetchIssueById,
  fetchRootCause,
  flagUnresolved,
  removeRootCauseTag,
  runAiVerification,
  submitHumanReview,
  updateIssueStatus,
  uploadCompletionPhoto,
} from '../services/api';
import { useAuth } from '../context/AuthContext';
import { LifecycleStepper, SeverityBadge, StatusBadge } from '../components/StatusBadge';
import { RootCauseGraphView } from '../components/RootCauseGraphView';

export const IssueDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();

  const [issue, setIssue] = useState<Issue | null>(null);
  const [graph, setGraph] = useState<RootCauseGraph | null>(null);
  const [contractors, setContractors] = useState<ContractorScorecard[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Action states
  const [selectedContractor, setSelectedContractor] = useState('CON-1');
  const [assignNotes, setAssignNotes] = useState('');
  const [completionFile, setCompletionFile] = useState<File | null>(null);
  const [completionNotes, setCompletionNotes] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [warrantyMonths, setWarrantyMonths] = useState(12);
  const [flagReason, setFlagReason] = useState('');
  const [rcTag, setRcTag] = useState('');
  const [rcStatus, setRcStatus] = useState<'VERIFIED' | 'SUSPECTED'>('VERIFIED');
  const [rcNotes, setRcNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!id) return;
    try {
      const [iss, g, cons] = await Promise.all([
        fetchIssueById(id),
        fetchRootCause(id) as Promise<RootCauseGraph>,
        fetchContractors(),
      ]);
      setIssue(iss);
      setGraph(g);
      setContractors(cons);
      if (iss.assignedContractorId) setSelectedContractor(iss.assignedContractorId);
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [id]);

  const act = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await fn();
      await load();
      setFeedback({ type: 'ok', text: okMsg });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="py-20 text-center text-sm text-slate-500">Loading incident {id}...</div>;
  if (!issue) {
    return (
      <div className="py-20 text-center space-y-3">
        <p className="text-lg font-bold">Incident not found</p>
        <Link to="/dashboard" className="text-blue-700 dark:text-sky-400 underline text-sm">Back to Dashboard</Link>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-blue-700"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Command Center
        </Link>
        <span className="text-xs font-mono text-slate-500">
          {issue.wardName} · Segment: {issue.roadSegment}
        </span>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl text-xs font-medium border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Header + Lifecycle */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-5">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-bold px-2.5 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-sky-300">
                {issue.id}
              </span>
              <SeverityBadge severity={issue.severity} />
              <StatusBadge status={issue.status} />
              {issue.workOrderId && (
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                  {issue.workOrderId}
                </span>
              )}
              {issue.isDemoData && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                  Demo Seed
                </span>
              )}
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">{issue.type}</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">{issue.locationName}</p>
            <p className="text-xs text-slate-500 max-w-2xl leading-relaxed">{issue.description}</p>
          </div>

          <div className="flex items-center gap-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-3 shrink-0">
            <div className="text-center">
              <span className="text-[10px] uppercase font-semibold text-slate-500 block">Priority Score</span>
              <span
                className={`text-3xl font-black font-mono ${
                  issue.priorityScore >= 82
                    ? 'text-red-600 dark:text-red-400'
                    : issue.priorityScore >= 64
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-sky-600'
                }`}
              >
                {issue.priorityScore}
              </span>
              <span className="text-[10px] text-slate-400">/100</span>
            </div>
            <div className="h-10 w-px bg-slate-200 dark:bg-slate-800" />
            <div className="text-xs space-y-1">
              <div><strong className="font-mono">{issue.reports}</strong> clustered reports</div>
              <div>Age: <strong>{issue.ageInDays}d</strong> (SLA {issue.slaHours}h)</div>
              <div>Escalation: <strong>L{issue.escalationLevel}</strong></div>
            </div>
          </div>
        </div>

        <LifecycleStepper status={issue.status} />
      </div>

      {/* Repeat Failure Alert */}
      {issue.repeatFailureInfo?.isRepeatFailure && (
        <div className="bg-purple-50 dark:bg-purple-950/30 border border-purple-300 dark:border-purple-800 rounded-2xl p-4 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-purple-700 dark:text-purple-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold text-purple-900 dark:text-purple-200">
              {issue.repeatFailureInfo.warningMessage}
            </p>
            <p className="text-purple-800 dark:text-purple-300">
              Previous repair records: <code className="font-mono">{issue.repeatFailureInfo.previousRepairIds.join(', ') || 'None'}</code>
              {issue.repeatFailureInfo.lastRepairedAt &&
                ` · Last repaired ${new Date(issue.repeatFailureInfo.lastRepairedAt).toLocaleDateString()}`}
            </p>
            <p className="font-medium text-purple-900 dark:text-purple-200">
              Recommended: {issue.repeatFailureInfo.recommendedInspection}
            </p>
          </div>
        </div>
      )}

      {/* Priority Breakdown + Evidence Images */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Dynamic Priority Score Breakdown */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm">
          <div>
            <h2 className="font-bold text-sm flex items-center gap-1.5">
              <Zap className="h-4 w-4 text-amber-500" /> Transparent Priority Breakdown ({issue.priorityScore}/100)
            </h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">{issue.priorityExplanation}</p>
          </div>

          <div className="space-y-3">
            {issue.priorityBreakdown.map((f) => (
              <div key={f.key} className="space-y-1">
                <div className="flex justify-between text-xs font-semibold">
                  <span>{f.label}</span>
                  <span className="font-mono">
                    {f.score} / {f.maxScore}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-blue-600 dark:bg-sky-500"
                    style={{ width: `${Math.round((f.score / f.maxScore) * 100)}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500">{f.reason}</p>
              </div>
            ))}
          </div>

          <div className="p-3 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 text-xs">
            <span className="font-bold text-teal-800 dark:text-teal-300 block">Recommended Action</span>
            <p className="text-slate-700 dark:text-slate-300 mt-0.5">{issue.recommendedAction}</p>
          </div>
        </div>

        {/* Before / After Repair Verification */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-sm flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-600" /> AI Before/After Repair Verification
            </h2>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
              Human Approval Required
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase text-red-600">Before (Reported)</span>
              <img src={issue.image} alt="Before repair" className="h-36 w-full object-cover rounded-lg border border-slate-200 dark:border-slate-700" />
            </div>
            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase text-emerald-600">After (Completion)</span>
              {issue.afterImage ? (
                <img src={issue.afterImage} alt="After repair" className="h-36 w-full object-cover rounded-lg border border-emerald-300 dark:border-emerald-700" />
              ) : (
                <div className="h-36 rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-xs text-slate-400 text-center p-3">
                  Awaiting contractor completion photo
                </div>
              )}
            </div>
          </div>

          {/* AI Verification Result */}
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-bold">AI Verdict: {issue.verification.aiVerdict.replace(/_/g, ' ')}</span>
              {typeof issue.verification.aiConfidence === 'number' ? (
                <span className="font-mono text-emerald-600">
                  {Math.round(issue.verification.aiConfidence * 100)}% conf.
                </span>
              ) : (
                <span className="font-mono text-[10px] text-amber-600">
                  {issue.verification.isDemoMode ? 'No numeric conf. (fallback)' : 'Pending'}
                </span>
              )}
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              {issue.verification.aiExplanation || 'Upload a completion image, then trigger AI advisory comparison.'}
            </p>
            <div className="pt-1 flex items-center justify-between text-[11px] font-semibold">
              <span>Human Status: {issue.verification.humanStatus.replace(/_/g, ' ')}</span>
              {issue.verification.reviewedBy && (
                <span className="text-emerald-600">by {issue.verification.reviewedBy}</span>
              )}
            </div>
          </div>

          {/* Role-gated Action Controls */}
          <div className="space-y-3 pt-1">
            {(user?.role === 'CONTRACTOR' || user?.role === 'AUTHORITY') && issue.status !== 'VERIFIED' && (
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                <p className="font-bold flex items-center gap-1.5">
                  <Upload className="h-3.5 w-3.5 text-blue-600" /> Upload Completion Photo (Contractor / Authority)
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => setCompletionFile(e.target.files?.[0] || null)}
                    className="text-[11px]"
                  />
                </div>
                <input
                  value={completionNotes}
                  onChange={(e) => setCompletionNotes(e.target.value)}
                  placeholder="Describe repair work performed (e.g., hot-mix asphalt compacted)..."
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(
                        () =>
                          uploadCompletionPhoto(
                            issue.id,
                            completionFile,
                            completionNotes || 'Repair completed on site.',
                            completionFile
                              ? undefined
                              : 'https://images.unsplash.com/photo-1584467735871-8e85353a8413?auto=format&fit=crop&w=800&q=80'
                          ),
                        'Completion photo submitted. Ready for AI comparison and human review.'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold"
                  >
                    {completionFile ? 'Submit Completion Photo' : 'Submit Demo Sample Photo'}
                  </button>
                  {issue.afterImage && user?.role === 'AUTHORITY' && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        act(() => runAiVerification(issue.id), 'AI advisory comparison completed. Human review required.')
                      }
                      className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-semibold flex items-center gap-1"
                    >
                      <Cpu className="h-3.5 w-3.5" /> Run AI Comparison
                    </button>
                  )}
                </div>
              </div>
            )}

            {user?.role === 'AUTHORITY' && issue.afterImage && issue.status !== 'VERIFIED' && (
              <div className="p-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-2 text-xs">
                <p className="font-bold text-emerald-800 dark:text-emerald-300">
                  Authority Human Sign-Off Gate
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Verification notes..."
                    className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <select
                    value={warrantyMonths}
                    onChange={(e) => setWarrantyMonths(Number(e.target.value))}
                    className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value={6}>6 mo warranty</option>
                    <option value={12}>12 mo warranty</option>
                    <option value={24}>24 mo warranty</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(
                        () => submitHumanReview(issue.id, 'APPROVE', reviewNotes, warrantyMonths),
                        'Repair APPROVED & marked VERIFIED! Warranty activated and citizen points awarded.'
                      )
                    }
                    className="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center justify-center gap-1"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Approve & Verify
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(
                        () => submitHumanReview(issue.id, 'REOPEN', reviewNotes || 'Repair quality insufficient.'),
                        'Issue rejected and REOPENED for rework.'
                      )
                    }
                    className="flex-1 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold flex items-center justify-center gap-1"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject & Reopen
                  </button>
                </div>
              </div>
            )}

            {issue.warranty && (
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs flex items-center justify-between">
                <span>
                  <strong>Warranty {issue.warranty.id}</strong> ({issue.warranty.warrantyMonths} mo) ·{' '}
                  {issue.warranty.status}
                </span>
                <span className="font-mono text-[11px]">
                  Exp: {new Date(issue.warranty.expiresAt).toLocaleDateString()}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Authority Assignment + Root-Cause Graph */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm text-xs">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <HardHat className="h-4 w-4 text-blue-600" /> Assignment & Work Order
          </h3>
          <div className="space-y-1 text-slate-600 dark:text-slate-300">
            <div>Department: <strong>{issue.department}</strong></div>
            <div>Contractor: <strong>{issue.assignedContractorName || 'Unassigned'}</strong></div>
            <div>Work Order: <strong className="font-mono">{issue.workOrderId || 'Not yet issued'}</strong></div>
          </div>

          {user?.role === 'AUTHORITY' ? (
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <select
                value={selectedContractor}
                onChange={(e) => setSelectedContractor(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              >
                {contractors.map((c) => (
                  <option key={c.id} value={c.id} className="dark:bg-slate-900">
                    {c.name} (Score {c.computedScore})
                  </option>
                ))}
              </select>
              <input
                value={assignNotes}
                onChange={(e) => setAssignNotes(e.target.value)}
                placeholder="Work order instructions..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
              <button
                disabled={busy}
                onClick={() =>
                  act(() => assignContractor(issue.id, selectedContractor, 55000, assignNotes), 'Contractor assigned and work order created.')
                }
                className="w-full py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold"
              >
                Assign / Reassign Team
              </button>
              <button
                disabled={busy}
                onClick={() => act(() => updateIssueStatus(issue.id, 'IN_PROGRESS', 'Field crew started work.'), 'Status moved to IN PROGRESS.')}
                className="w-full py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
              >
                Mark In Progress
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800">
              <Link to="/login" className="text-blue-700 dark:text-sky-400 font-semibold underline">
                Sign in as Authority
              </Link>{' '}
              to assign contractors or approve verification.
            </p>
          )}

          {/* Citizen Feedback */}
          {(user?.role === 'CITIZEN' || user?.role === 'AUTHORITY') &&
            ['RESOLVED', 'VERIFIED'].includes(issue.status) && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <p className="font-bold flex items-center gap-1 text-red-600">
                  <Flag className="h-3.5 w-3.5" /> Still Unresolved?
                </p>
                <input
                  value={flagReason}
                  onChange={(e) => setFlagReason(e.target.value)}
                  placeholder="Describe why issue persists..."
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
                />
                <button
                  disabled={busy}
                  onClick={() => act(() => flagUnresolved(issue.id, flagReason), 'Issue reopened for authority review.')}
                  className="w-full py-1.5 rounded-lg bg-red-600 text-white font-semibold"
                >
                  Flag Unresolved & Reopen
                </button>
              </div>
            )}
        </div>

        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <GitBranch className="h-4 w-4 text-teal-600" /> Root-Cause & Dependency Graph
          </h3>
          {graph ? <RootCauseGraphView graph={graph} /> : <p className="text-xs text-slate-500">Loading graph...</p>}

          {/* Persisted Root-Cause Tags */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-600 dark:text-slate-300">Persisted Root-Cause Tags:</span>
              {(issue.rootCauseTags || []).length === 0 ? (
                <span className="text-slate-400">None tagged yet</span>
              ) : (
                (issue.rootCauseTags || []).map((t) => (
                  <span
                    key={t.id}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                      t.evidenceStatus === 'VERIFIED'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                    }`}
                  >
                    {t.tag} ({t.evidenceStatus})
                    {user?.role === 'AUTHORITY' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => act(() => removeRootCauseTag(issue.id, t.id), 'Root-cause tag removed.')}
                        className="ml-1 font-bold hover:text-red-600"
                        title="Remove tag"
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))
              )}
            </div>

            {user?.role === 'AUTHORITY' && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
                <input
                  value={rcTag}
                  onChange={(e) => setRcTag(e.target.value)}
                  placeholder="Add root-cause tag (e.g., Broken Drain Pipe)"
                  className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
                />
                <select
                  value={rcStatus}
                  onChange={(e) => setRcStatus(e.target.value as 'VERIFIED' | 'SUSPECTED')}
                  className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="SUSPECTED">SUSPECTED</option>
                </select>
                <button
                  type="button"
                  disabled={busy || !rcTag.trim()}
                  onClick={() =>
                    act(async () => {
                      await addRootCauseTag(issue.id, rcTag, rcStatus, rcNotes);
                      setRcTag('');
                      setRcNotes('');
                    }, 'Root-cause tag persisted & dependency graph updated.')
                  }
                  className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white font-semibold"
                >
                  Save Tag
                </button>
                <input
                  value={rcNotes}
                  onChange={(e) => setRcNotes(e.target.value)}
                  placeholder="Optional field inspection note..."
                  className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Clustered Reports & Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <Users className="h-4 w-4 text-indigo-600" /> Clustered Citizen Reports ({issue.citizenReports.length})
          </h3>
          <div className="space-y-2.5 max-h-64 overflow-y-auto">
            {issue.citizenReports.map((r) => (
              <div key={r.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                <div className="flex justify-between font-semibold">
                  <span>{r.reporterLabel}</span>
                  <span className="font-mono text-[10px] text-slate-500">{r.source}</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 mt-1">{r.description}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <RefreshCw className="h-4 w-4 text-blue-600" /> Audit Timeline ({issue.timeline.length})
          </h3>
          <div className="space-y-3 border-l-2 border-slate-200 dark:border-slate-700 pl-4 ml-1.5 max-h-64 overflow-y-auto">
            {issue.timeline.map((ev) => (
              <div key={ev.id} className="relative text-xs">
                <span className="absolute -left-[22px] top-1 h-2.5 w-2.5 rounded-full bg-blue-600 border-2 border-white dark:border-slate-900" />
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">{ev.label}</span>
                  <span className="text-[10px] font-mono text-slate-400">{ev.date}</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">{ev.description}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
