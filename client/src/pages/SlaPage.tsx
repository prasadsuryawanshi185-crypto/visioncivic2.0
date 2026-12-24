import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Clock,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../context/AuthContext';
import {
  deleteSlaPolicy,
  fetchSlaOverview,
  saveSlaPolicy,
  triggerSlaEvaluation,
} from '../services/accountabilityApi';

const STATE_BADGE: Record<string, string> = {
  ON_TRACK: 'bg-[#DCEFEA] text-[#0D9488] border-[#B2DDD3]',
  AT_RISK: 'bg-amber-50 text-amber-700 border-amber-200',
  OVERDUE: 'bg-red-50 text-red-700 border-red-200',
  INACTIVE: 'bg-orange-50 text-orange-700 border-orange-200',
  UNACCEPTED: 'bg-purple-50 text-purple-700 border-purple-200',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

export const SlaPage: React.FC = () => {
  const { user } = useAuth();
  const isAuthority = user?.role === 'AUTHORITY';
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [filterState, setFilterState] = useState('ALL');
  const [search, setSearch] = useState('');

  const [policyForm, setPolicyForm] = useState({
    category: 'Pothole',
    severity: 'HIGH',
    department: '*',
    isEmergency: false,
    resolutionHours: 36,
    acceptHours: 4,
    inactivityHours: 12,
    warningPercent: 25,
    l1AfterHours: 12,
    l2AfterHours: 28,
    l3AfterHours: 48,
  });

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchSlaOverview();
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load SLA dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user && (user.role === 'AUTHORITY' || user.role === 'CONTRACTOR')) {
      load();
    } else {
      setLoading(false);
    }
  }, [user?.id, user?.role]);

  const handleRunSweep = async () => {
    setBusy(true);
    setToast(null);
    try {
      const res = await triggerSlaEvaluation();
      setToast(`SLA sweep complete: ${res.evaluated} evaluated, ${res.newEscalations.length} new escalation(s) logged.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sweep failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setToast(null);
    try {
      await saveSlaPolicy(policyForm);
      setToast('SLA policy saved and audited in SQLite.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save policy.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePolicy = async (id: string) => {
    setBusy(true);
    try {
      await deleteSlaPolicy(id);
      setToast(`Policy ${id} removed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusy(false);
    }
  };

  if (!user || !['AUTHORITY', 'CONTRACTOR'].includes(user.role)) {
    return (
      <div className="max-w-xl mx-auto mt-16 p-8 bg-white dark:bg-slate-900 rounded-2xl border border-[#C8DED6] text-center">
        <ShieldCheck className="h-10 w-10 text-[#0D9488] mx-auto mb-3" />
        <h1 className="text-xl font-bold text-[#172B2A] dark:text-white">SLA & Escalation Engine</h1>
        <p className="text-sm text-[#52766B] mt-2">
          Sign in as a Municipal Authority officer or Contractor to view active SLA timers and escalation history.
        </p>
        <Link
          to="/login"
          className="inline-block mt-5 px-5 py-2.5 rounded-lg bg-[#0D9488] text-white text-sm font-semibold hover:bg-[#0F766E]"
        >
          Sign In
        </Link>
      </div>
    );
  }

  const timers = (data?.timers || []).filter((t: any) => {
    if (filterState !== 'ALL' && t.state !== filterState) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        t.issueId.toLowerCase().includes(q) ||
        t.department.toLowerCase().includes(q) ||
        t.locationName.toLowerCase().includes(q) ||
        t.issueType.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-[#172B2A] text-white rounded-2xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#0D9488]/25 text-[#43D6C2] border border-[#0D9488]/40">
            <Clock className="h-3.5 w-3.5" /> Proactive SLA Escalation Engine
          </span>
          <h1 className="text-2xl font-extrabold mt-2">SLA Timers, Policies & Escalation Hierarchy</h1>
          <p className="text-sm text-[#DCEFEA]/85 mt-1">
            Restart-safe backend scheduler monitoring L0 → L1 → L2 → L3 escalation with duplicate prevention in SQLite.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#DCEFEA]/40 text-sm font-medium hover:bg-white/10"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          {isAuthority && (
            <button
              onClick={handleRunSweep}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-sm font-semibold"
            >
              <Play className="h-4 w-4" /> Run Escalation Sweep
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div className="p-3 rounded-xl bg-[#DCEFEA] border border-[#0D9488]/30 text-[#172B2A] text-sm font-medium">
          {toast}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>
      )}

      {loading && !data ? (
        <div className="py-16 text-center text-sm text-[#52766B]">Loading SLA monitoring data...</div>
      ) : data ? (
        <>
          {/* Summary strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'Active Timers', value: data.counts.active, cls: 'text-[#172B2A]' },
              { label: 'On Track', value: data.counts.onTrack, cls: 'text-[#0D9488]' },
              { label: 'At Risk', value: data.counts.atRisk, cls: 'text-amber-600' },
              { label: 'Overdue', value: data.counts.overdue, cls: 'text-red-600' },
              { label: 'Escalations', value: data.counts.escalationsTotal, cls: 'text-purple-700' },
              {
                label: 'Avg Resolution',
                value: data.avgResolutionHours !== null ? `${data.avgResolutionHours}h` : 'N/A',
                cls: 'text-[#334D46]',
              },
            ].map((k) => (
              <div
                key={k.label}
                className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] dark:border-slate-800 p-4"
              >
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#718B81]">{k.label}</div>
                <div className={`text-2xl font-extrabold mt-1 dark:text-white ${k.cls}`}>{k.value}</div>
              </div>
            ))}
          </div>

          <div className="text-xs px-3 py-2 rounded-lg bg-[#E8F5F0] border border-[#C8DED6] text-[#334D46]">
            <strong>Notification Channel Status:</strong> {data.emailNote}
          </div>

          {/* Department Compliance Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] dark:border-slate-800 p-5">
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white mb-4">
                Department-Wise SLA Compliance (%)
              </h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.departmentCompliance}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2ECE8" />
                    <XAxis dataKey="department" tick={{ fontSize: 10 }} interval={0} angle={-12} textAnchor="end" height={60} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="compliancePercent" name="Compliance %" fill="#0D9488" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] dark:border-slate-800 p-5">
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white mb-3">Escalation Hierarchy</h2>
              <div className="space-y-2.5 text-sm">
                {[
                  ['L0', 'Assigned Department', 'Active SLA window running'],
                  ['L1', 'Department Supervisor', 'Unaccepted, inactive, or approaching deadline'],
                  ['L2', 'Municipal Administrator', 'Overdue past L2 threshold or critical unresolved'],
                  ['L3', 'Senior Authority', 'Severe overdue past L3 threshold'],
                ].map(([lvl, role, desc]) => (
                  <div key={lvl} className="p-3 rounded-lg bg-[#E8F5F0] border border-[#C8DED6]">
                    <div className="flex items-center gap-2 font-bold text-[#172B2A]">
                      <span className="px-2 py-0.5 rounded bg-[#0D9488] text-white text-xs">{lvl}</span>
                      {role}
                    </div>
                    <p className="text-xs text-[#52766B] mt-1">{desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Active Timers Table */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] dark:border-slate-800 p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white">Active SLA Timers ({timers.length})</h2>
              <div className="flex flex-wrap gap-2">
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search ID, ward, dept..."
                  className="px-3 py-1.5 rounded-lg border border-[#C8DED6] text-xs bg-white dark:bg-slate-800"
                />
                <select
                  value={filterState}
                  onChange={(e) => setFilterState(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-[#C8DED6] text-xs bg-white dark:bg-slate-800"
                >
                  <option value="ALL">All States</option>
                  <option value="OVERDUE">Overdue</option>
                  <option value="AT_RISK">At Risk</option>
                  <option value="INACTIVE">Inactive</option>
                  <option value="UNACCEPTED">Unaccepted</option>
                  <option value="ON_TRACK">On Track</option>
                  <option value="COMPLETED">Completed</option>
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[#C8DED6] text-[#718B81] uppercase">
                    <th className="py-2 pr-3">Issue</th>
                    <th className="py-2 pr-3">Department</th>
                    <th className="py-2 pr-3">Severity</th>
                    <th className="py-2 pr-3">State</th>
                    <th className="py-2 pr-3">Level</th>
                    <th className="py-2 pr-3">Remaining</th>
                    <th className="py-2">Deadline (UTC)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {timers.map((t: any) => (
                    <tr key={t.issueId} className="hover:bg-[#E8F5F0]/50">
                      <td className="py-2.5 pr-3">
                        <Link to={`/issues/${t.issueId}`} className="font-bold text-[#0D9488] hover:underline">
                          {t.issueId}
                        </Link>
                        <div className="text-[11px] text-[#52766B]">{t.issueType}</div>
                      </td>
                      <td className="py-2.5 pr-3">{t.department}</td>
                      <td className="py-2.5 pr-3 font-semibold">{t.severity}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${STATE_BADGE[t.state] || ''}`}>
                          {t.state}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-semibold">L{t.currentLevel} · {t.targetRole}</td>
                      <td className="py-2.5 pr-3 font-mono">
                        {t.state === 'COMPLETED'
                          ? 'Done'
                          : t.remainingMinutes < 0
                            ? `-${Math.abs(Math.round(t.remainingMinutes / 60))}h overdue`
                            : `${Math.round(t.remainingMinutes / 60)}h left`}
                      </td>
                      <td className="py-2.5 text-[11px] text-[#52766B]">
                        {new Date(t.deadlineAt).toISOString().replace('T', ' ').slice(0, 16)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Escalation History */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] dark:border-slate-800 p-5">
            <h2 className="text-base font-bold text-[#172B2A] dark:text-white mb-3 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" /> Escalation History ({data.escalationHistory.length})
            </h2>
            {data.escalationHistory.length === 0 ? (
              <p className="text-sm text-[#52766B]">No escalation events recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {data.escalationHistory.map((ev: any) => (
                  <div key={ev.id} className="p-3 rounded-lg border border-[#C8DED6] bg-[#E8F5F0]/40 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <span className="font-bold text-[#172B2A]">{ev.issueId}</span>
                      <span className="mx-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                        L{ev.fromLevel} → L{ev.toLevel} ({ev.reasonCode})
                      </span>
                      <span className="text-[#334D46]">{ev.reasonMessage}</span>
                    </div>
                    <div className="text-[11px] text-[#718B81] shrink-0">
                      {ev.emailStatus} · {new Date(ev.createdAt).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Configurable Policies (Authority only) */}
          {isAuthority && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] dark:border-slate-800 p-5">
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white mb-4">Configurable SLA Policies</h2>
              <form onSubmit={handleSavePolicy} className="grid grid-cols-2 md:grid-cols-6 gap-3 mb-5 p-4 rounded-xl bg-[#E8F5F0] border border-[#C8DED6]">
                <input
                  value={policyForm.category}
                  onChange={(e) => setPolicyForm({ ...policyForm, category: e.target.value })}
                  placeholder="Category or *"
                  className="px-2.5 py-1.5 rounded border border-[#C8DED6] text-xs bg-white"
                />
                <select
                  value={policyForm.severity}
                  onChange={(e) => setPolicyForm({ ...policyForm, severity: e.target.value })}
                  className="px-2.5 py-1.5 rounded border border-[#C8DED6] text-xs bg-white"
                >
                  <option value="*">Any Severity</option>
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="LOW">LOW</option>
                </select>
                <input
                  type="number"
                  value={policyForm.resolutionHours}
                  onChange={(e) => setPolicyForm({ ...policyForm, resolutionHours: Number(e.target.value) })}
                  placeholder="Res. hrs"
                  className="px-2.5 py-1.5 rounded border border-[#C8DED6] text-xs bg-white"
                />
                <input
                  type="number"
                  value={policyForm.acceptHours}
                  onChange={(e) => setPolicyForm({ ...policyForm, acceptHours: Number(e.target.value) })}
                  placeholder="Accept hrs"
                  className="px-2.5 py-1.5 rounded border border-[#C8DED6] text-xs bg-white"
                />
                <input
                  type="number"
                  value={policyForm.inactivityHours}
                  onChange={(e) => setPolicyForm({ ...policyForm, inactivityHours: Number(e.target.value) })}
                  placeholder="Inactivity hrs"
                  className="px-2.5 py-1.5 rounded border border-[#C8DED6] text-xs bg-white"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E]"
                >
                  <Plus className="h-3.5 w-3.5" /> Save Policy
                </button>
              </form>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#C8DED6] text-[#718B81] uppercase">
                      <th className="py-2 pr-3">ID</th>
                      <th className="py-2 pr-3">Category</th>
                      <th className="py-2 pr-3">Severity</th>
                      <th className="py-2 pr-3">Resolution</th>
                      <th className="py-2 pr-3">Accept</th>
                      <th className="py-2 pr-3">Inactivity</th>
                      <th className="py-2 pr-3">L1/L2/L3 (h)</th>
                      <th className="py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.policies.map((p: any) => (
                      <tr key={p.id}>
                        <td className="py-2 pr-3 font-mono font-semibold">{p.id}</td>
                        <td className="py-2 pr-3">{p.category}</td>
                        <td className="py-2 pr-3">{p.severity}</td>
                        <td className="py-2 pr-3">{p.resolutionHours}h</td>
                        <td className="py-2 pr-3">{p.acceptHours}h</td>
                        <td className="py-2 pr-3">{p.inactivityHours}h</td>
                        <td className="py-2 pr-3">{p.l1AfterHours}/{p.l2AfterHours}/{p.l3AfterHours}</td>
                        <td className="py-2">
                          <button
                            onClick={() => handleDeletePolicy(p.id)}
                            className="p-1 text-red-600 hover:bg-red-50 rounded"
                            title="Delete policy"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
};
