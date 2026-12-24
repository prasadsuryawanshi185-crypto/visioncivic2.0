import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { GitMerge, Link2, RefreshCw, Unlink, Users, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  fetchDuplicateSuggestions,
  fetchMasterIncidents,
  mergeMasterIncident,
  rejectDuplicateCandidate,
  unlinkComplaint,
} from '../services/accountabilityApi';

export const MasterIncidentsPage: React.FC = () => {
  const { user } = useAuth();
  const isAuthority = user?.role === 'AUTHORITY';

  const [masters, setMasters] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [minConfidence, setMinConfidence] = useState(55);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [manualIds, setManualIds] = useState('');
  const [manualTitle, setManualTitle] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const mi = await fetchMasterIncidents();
      setMasters(mi.data || []);
      setAuditLogs(mi.auditLogs || []);
      if (isAuthority) {
        const sug = await fetchDuplicateSuggestions(minConfidence);
        setSuggestions(sug.data || []);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load master incidents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [isAuthority, minConfidence]);

  const handleMergePair = async (sourceId: string, candidateId: string) => {
    try {
      const master = await mergeMasterIncident({
        complaintIds: [sourceId, candidateId],
        linkMethod: 'AUTO_SUGGESTED',
        reason: `Approved multi-signal duplicate suggestion (${sourceId} + ${candidateId}).`,
      });
      setToast(`Merged into master incident ${master.id} (${master.uniqueAffectedCitizens} unique citizen(s)).`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Merge failed.');
    }
  };

  const handleRejectPair = async (sourceId: string, candidateId: string) => {
    try {
      await rejectDuplicateCandidate(sourceId, candidateId, 'Confirmed distinct issues after manual review.');
      setToast(`Pair ${sourceId} / ${candidateId} marked distinct.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reject failed.');
    }
  };

  const handleUnlink = async (masterId: string, complaintId: string) => {
    try {
      await unlinkComplaint(masterId, complaintId, 'Unlinked via Master Incident Management.');
      setToast(`Unlinked ${complaintId} from ${masterId} (original report preserved).`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unlink failed.');
    }
  };

  const handleManualMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    const ids = manualIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 0) return;
    try {
      const master = await mergeMasterIncident({
        complaintIds: ids,
        title: manualTitle || undefined,
        reason: 'Manual master incident grouping.',
        linkMethod: 'MANUAL_MERGE',
      });
      setToast(`Master incident ${master.id} updated (${master.totalLinkedReports} linked report(s)).`);
      setManualIds('');
      setManualTitle('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manual merge failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#172B2A] text-white rounded-2xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#0D9488]/25 text-[#43D6C2] border border-[#0D9488]/40">
            <GitMerge className="h-3.5 w-3.5" /> Intelligent Duplicate Merging Engine
          </span>
          <h1 className="text-2xl font-extrabold mt-2">Master Incidents & Multi-Signal Duplicate Detection</h1>
          <p className="text-sm text-[#DCEFEA]/85 mt-1">
            Links duplicate citizen reports into one master incident while preserving every original report, evidence, and timestamp.
            Never merges on location or category alone.
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-sm font-semibold self-start md:self-auto"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Rescan Duplicates
        </button>
      </div>

      {toast && <div className="p-3 rounded-xl bg-[#DCEFEA] border border-[#0D9488]/30 text-[#172B2A] text-sm font-medium">{toast}</div>}
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}

      {/* Duplicate Suggestions (Authority) */}
      {isAuthority && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white">
                Suggested Duplicate Pairs ({suggestions.length})
              </h2>
              <p className="text-xs text-[#52766B]">Weighted multi-signal score: GPS (35%) + Category (25%) + Text (25%) + Time (10%) + Segment (5%)</p>
            </div>
            <label className="text-xs flex items-center gap-2 text-[#334D46]">
              Min Confidence: <strong>{minConfidence}%</strong>
              <input
                type="range"
                min={40}
                max={90}
                step={5}
                value={minConfidence}
                onChange={(e) => setMinConfidence(Number(e.target.value))}
              />
            </label>
          </div>

          {suggestions.length === 0 ? (
            <div className="p-4 rounded-lg bg-[#E8F5F0] text-xs text-[#52766B]">
              No pending multi-signal duplicate pairs above {minConfidence}% confidence.
            </div>
          ) : (
            <div className="space-y-3">
              {suggestions.map((s: any) => (
                <div
                  key={`${s.sourceId}-${s.candidateId}`}
                  className="p-4 rounded-xl border border-[#C8DED6] bg-[#E8F5F0]/40 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#0D9488]">{s.sourceId}</span>
                      <Link2 className="h-3.5 w-3.5 text-[#52766B]" />
                      <span className="font-bold text-[#0D9488]">{s.candidateId}</span>
                      <span className="px-2 py-0.5 rounded-full bg-[#0D9488] text-white text-[11px] font-bold">
                        {s.confidenceScore}% match
                      </span>
                      <span className="text-[11px] text-[#52766B]">
                        {s.gpsDistanceMeters}m · Text {Math.round(s.descriptionSimilarity * 100)}% · Δt {s.timeDeltaHours}h
                      </span>
                    </div>
                    <div className="text-xs text-[#334D46]">
                      {s.sourceSummary?.type} at {s.sourceSummary?.locationName} ↔ {s.candidateSummary?.type} at {s.candidateSummary?.locationName}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleMergePair(s.sourceId, s.candidateId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E]"
                    >
                      <GitMerge className="h-3.5 w-3.5" /> Merge into Master
                    </button>
                    <button
                      onClick={() => handleRejectPair(s.sourceId, s.candidateId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#C8DED6] text-xs font-medium hover:bg-white"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Distinct
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Manual merge form */}
          <form onSubmit={handleManualMerge} className="pt-3 border-t border-[#C8DED6] flex flex-col sm:flex-row gap-2">
            <input
              value={manualIds}
              onChange={(e) => setManualIds(e.target.value)}
              placeholder="Complaint IDs (comma-separated, e.g. CIV-1042, CIV-1043)"
              className="flex-1 px-3 py-2 rounded-lg border border-[#C8DED6] text-xs bg-white"
            />
            <input
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder="Optional master title"
              className="flex-1 px-3 py-2 rounded-lg border border-[#C8DED6] text-xs bg-white"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#172B2A] text-white text-xs font-semibold hover:bg-[#24403E]"
            >
              Create / Link Master
            </button>
          </form>
        </div>
      )}

      {/* Active Master Incidents */}
      <div className="space-y-4">
        <h2 className="text-lg font-bold text-[#172B2A] dark:text-white">
          Master Incidents ({masters.length})
        </h2>
        {masters.length === 0 ? (
          <div className="p-8 bg-white rounded-xl border border-[#C8DED6] text-center text-sm text-[#52766B]">
            No master incidents created yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {masters.map((m) => (
              <div key={m.id} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono font-bold text-[#0D9488]">{m.id}</div>
                    <h3 className="text-base font-bold text-[#172B2A] dark:text-white">{m.title}</h3>
                    <div className="text-xs text-[#52766B]">{m.category} · {m.wardName} · {m.department}</div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-[#DCEFEA] text-[#0D9488] text-xs font-bold">
                    Priority {m.combinedPriority}/100
                  </span>
                </div>

                <div className="flex flex-wrap gap-3 text-xs text-[#334D46]">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E8F5F0]">
                    <Link2 className="h-3.5 w-3.5 text-[#0D9488]" /> {m.totalLinkedReports} Linked Report(s)
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E8F5F0]">
                    <Users className="h-3.5 w-3.5 text-[#0D9488]" /> {m.uniqueAffectedCitizens} Unique Citizen(s)
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 font-semibold">{m.status}</span>
                </div>

                <div className="border-t border-[#C8DED6] pt-3 space-y-2">
                  {m.linkedComplaints.map((lc: any) => (
                    <div key={lc.id} className="flex items-center justify-between text-xs p-2 rounded-lg bg-slate-50 dark:bg-slate-800">
                      <div>
                        <Link to={`/issues/${lc.complaintId}`} className="font-bold text-[#0D9488] hover:underline">
                          {lc.complaintId}
                        </Link>
                        <span className="ml-2 text-[#52766B]">
                          {lc.issueSummary?.locationName || 'Linked report'} · {lc.similarityScore}% ({lc.linkMethod})
                        </span>
                      </div>
                      {isAuthority && (
                        <button
                          onClick={() => handleUnlink(m.id, lc.complaintId)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#C8DED6] text-[11px] text-red-700 hover:bg-red-50"
                        >
                          <Unlink className="h-3 w-3" /> Unlink
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Merge Audit Log */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5">
        <h2 className="text-base font-bold text-[#172B2A] dark:text-white mb-3">Merge & Unlink Audit Log</h2>
        <div className="space-y-1.5 max-h-60 overflow-y-auto text-xs">
          {auditLogs.map((log) => (
            <div key={log.id} className="flex flex-wrap justify-between gap-2 p-2 rounded bg-[#E8F5F0]/50">
              <span>
                <strong className="text-[#172B2A]">{log.action}</strong> · {log.masterId}
                {log.complaintId ? ` (${log.complaintId})` : ''} — {log.reason}
              </span>
              <span className="text-[#718B81]">
                {log.actor} · {new Date(log.createdAt).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
