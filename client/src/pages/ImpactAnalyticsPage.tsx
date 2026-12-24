import React, { useEffect, useState } from 'react';
import { BarChart3, Plus, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import { fetchImpactAnalytics, recordObservationApi } from '../services/accountabilityApi';

const PROV_BADGE: Record<string, string> = {
  VERIFIED_REAL: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  ESTIMATED: 'bg-blue-50 text-blue-700 border-blue-200',
  SIMULATED: 'bg-amber-50 text-amber-700 border-amber-200',
  MISSING: 'bg-slate-100 text-slate-600 border-slate-300',
};

export const ImpactAnalyticsPage: React.FC = () => {
  const { user } = useAuth();
  const isAuthority = user?.role === 'AUTHORITY';
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [filters, setFilters] = useState({
    period: 'monthly',
    wardId: 'ALL',
    department: 'ALL',
    category: 'ALL',
    severity: 'ALL',
    contractorId: 'ALL',
  });

  const [obsForm, setObsForm] = useState({
    wardId: 'W-112',
    department: 'Public Works Department (PWD)',
    category: 'Pothole',
    phase: 'AFTER',
    metricName: 'Surface Pothole Count',
    metricValue: 1,
    unit: 'count',
    provenance: 'VERIFIED_REAL',
    notes: '',
  });

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchImpactAnalytics(filters);
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load impact analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [filters.period, filters.wardId, filters.department, filters.category, filters.severity, filters.contractorId]);

  const handleAddObs = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await recordObservationApi(obsForm);
      setToast('Condition observation recorded in SQLite with explicit provenance label.');
      setObsForm({ ...obsForm, notes: '' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Observation save failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#172B2A] text-white rounded-2xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#0D9488]/25 text-[#43D6C2] border border-[#0D9488]/40">
            <BarChart3 className="h-3.5 w-3.5" /> Impact-Based Performance Analytics Engine
          </span>
          <h1 className="text-2xl font-extrabold mt-2">Infrastructure Health & Before/After Impact</h1>
          <p className="text-sm text-[#DCEFEA]/85 mt-1">
            Measures actual condition improvement, recurrence rates, and ward health with explicit data provenance (VERIFIED_REAL, ESTIMATED, SIMULATED, MISSING).
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-sm font-semibold self-start md:self-auto"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
        <select
          value={filters.period}
          onChange={(e) => setFilters({ ...filters, period: e.target.value })}
          className="px-2.5 py-1.5 rounded border border-[#C8DED6] bg-white"
        >
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
          <option value="quarterly">Quarterly</option>
          <option value="yearly">Yearly</option>
        </select>
        <select
          value={filters.category}
          onChange={(e) => setFilters({ ...filters, category: e.target.value })}
          className="px-2.5 py-1.5 rounded border border-[#C8DED6] bg-white"
        >
          <option value="ALL">All Categories</option>
          <option value="Pothole">Pothole</option>
          <option value="Garbage Accumulation">Garbage Accumulation</option>
          <option value="Drainage Blockage">Drainage Blockage</option>
          <option value="Waterlogging">Waterlogging</option>
          <option value="Broken Streetlight">Broken Streetlight</option>
          <option value="Water Leakage">Water Leakage</option>
        </select>
        <select
          value={filters.severity}
          onChange={(e) => setFilters({ ...filters, severity: e.target.value })}
          className="px-2.5 py-1.5 rounded border border-[#C8DED6] bg-white"
        >
          <option value="ALL">All Severities</option>
          <option value="CRITICAL">CRITICAL</option>
          <option value="HIGH">HIGH</option>
          <option value="MEDIUM">MEDIUM</option>
          <option value="LOW">LOW</option>
        </select>
        <select
          value={filters.wardId}
          onChange={(e) => setFilters({ ...filters, wardId: e.target.value })}
          className="px-2.5 py-1.5 rounded border border-[#C8DED6] bg-white"
        >
          <option value="ALL">All Wards</option>
          {(data?.wardHealth || []).map((w: any) => (
            <option key={w.wardId} value={w.wardId}>{w.wardName}</option>
          ))}
        </select>
        <select
          value={filters.department}
          onChange={(e) => setFilters({ ...filters, department: e.target.value })}
          className="px-2.5 py-1.5 rounded border border-[#C8DED6] bg-white"
        >
          <option value="ALL">All Departments</option>
          <option value="Public Works Department (PWD)">PWD</option>
          <option value="Stormwater & Drainage Board">Drainage</option>
          <option value="Electrical Utilities Department">Electrical</option>
          <option value="Solid Waste Management (SWM)">SWM</option>
          <option value="Water Supply & Sewerage Board">Water Supply</option>
        </select>
        <select
          value={filters.contractorId}
          onChange={(e) => setFilters({ ...filters, contractorId: e.target.value })}
          className="px-2.5 py-1.5 rounded border border-[#C8DED6] bg-white"
        >
          <option value="ALL">All Contractors</option>
          {(data?.contractorSummary || []).map((c: any) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>

      {toast && <div className="p-3 rounded-xl bg-[#DCEFEA] border border-[#0D9488]/30 text-[#172B2A] text-sm font-medium">{toast}</div>}
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}

      {data && (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { label: 'Total Complaints', value: data.kpis.totalComplaints },
              { label: 'Verified Repair Rate', value: `${data.kpis.verifiedRepairRate}%` },
              { label: 'Recurrence Rate', value: `${data.kpis.recurrenceRate}%` },
              { label: 'Reopened Count', value: data.kpis.reopenedCount },
              { label: 'Avg Ward Health', value: data.kpis.avgWardHealth !== null ? `${data.kpis.avgWardHealth}/100` : 'N/A' },
            ].map((k) => (
              <div key={k.label} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-4">
                <div className="text-[11px] font-semibold uppercase text-[#718B81]">{k.label}</div>
                <div className="text-2xl font-extrabold text-[#172B2A] dark:text-white mt-1">{k.value}</div>
              </div>
            ))}
          </div>

          {/* Provenance counts */}
          <div className="flex flex-wrap items-center gap-2 text-xs p-3 rounded-xl bg-[#E8F5F0] border border-[#C8DED6]">
            <strong className="text-[#172B2A] mr-1">Observation Provenance:</strong>
            {Object.entries(data.provenanceCounts).map(([k, v]: any) => (
              <span key={k} className={`px-2 py-0.5 rounded-full border font-semibold ${PROV_BADGE[k] || ''}`}>
                {k}: {v}
              </span>
            ))}
          </div>

          {/* Before/After cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {data.beforeAfterComparisons.map((c: any) => (
              <div key={c.category} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm text-[#172B2A] dark:text-white">{c.label}</h3>
                    <div className="text-[11px] text-[#52766B]">{c.metricName}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${PROV_BADGE[c.dataStatus] || ''}`}>
                    {c.dataStatus}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs pt-1">
                  <span>Before: <strong>{c.beforeAvg !== null ? `${c.beforeAvg} ${c.unit}` : 'Missing'}</strong></span>
                  <span>After: <strong>{c.afterAvg !== null ? `${c.afterAvg} ${c.unit}` : 'Missing'}</strong></span>
                </div>
                <div className="text-xs">
                  Improvement:{' '}
                  <strong className={c.improvementPercent !== null && c.improvementPercent > 0 ? 'text-[#0D9488]' : 'text-slate-500'}>
                    {c.improvementPercent !== null ? `${c.improvementPercent}%` : 'Insufficient paired data'}
                  </strong>
                  <span className="ml-2 text-[#718B81]">· Repeat: {c.repeatComplaints}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5">
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white mb-4">Ward Infrastructure Health Scores</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.wardHealth}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2ECE8" />
                    <XAxis dataKey="wardId" tick={{ fontSize: 11 }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="healthScore" name="Health Score" fill="#0D9488" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5">
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white mb-4">
                Trend Over Time ({filters.period}) — Recorded Data Only
              </h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.timeSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2ECE8" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="reported" name="Reported" stroke="#172B2A" strokeWidth={2} />
                    <Line type="monotone" dataKey="verified" name="Verified" stroke="#0D9488" strokeWidth={2} />
                    <Line type="monotone" dataKey="repeatFailures" name="Repeat Failures" stroke="#EF4444" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-[#C8DED6] text-xs text-[#52766B]">
            <strong>Methodology & Integrity Note:</strong> {data.methodologyNote} {data.disclaimer}
          </div>

          {isAuthority && (
            <form onSubmit={handleAddObs} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5 space-y-3">
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white flex items-center gap-2">
                <Plus className="h-4 w-4 text-[#0D9488]" /> Log Condition Observation
              </h2>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <input
                  value={obsForm.wardId}
                  onChange={(e) => setObsForm({ ...obsForm, wardId: e.target.value })}
                  placeholder="Ward ID"
                  className="px-3 py-1.5 rounded border border-[#C8DED6] bg-white"
                />
                <select
                  value={obsForm.phase}
                  onChange={(e) => setObsForm({ ...obsForm, phase: e.target.value })}
                  className="px-3 py-1.5 rounded border border-[#C8DED6] bg-white"
                >
                  <option value="BEFORE">BEFORE</option>
                  <option value="AFTER">AFTER</option>
                  <option value="PERIODIC">PERIODIC</option>
                </select>
                <input
                  type="number"
                  step="any"
                  value={obsForm.metricValue}
                  onChange={(e) => setObsForm({ ...obsForm, metricValue: Number(e.target.value) })}
                  placeholder="Value"
                  className="px-3 py-1.5 rounded border border-[#C8DED6] bg-white"
                />
                <select
                  value={obsForm.provenance}
                  onChange={(e) => setObsForm({ ...obsForm, provenance: e.target.value })}
                  className="px-3 py-1.5 rounded border border-[#C8DED6] bg-white"
                >
                  <option value="VERIFIED_REAL">VERIFIED_REAL</option>
                  <option value="ESTIMATED">ESTIMATED</option>
                  <option value="SIMULATED">SIMULATED</option>
                </select>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 text-xs">
                <input
                  value={obsForm.metricName}
                  onChange={(e) => setObsForm({ ...obsForm, metricName: e.target.value })}
                  placeholder="Metric name"
                  className="flex-1 px-3 py-1.5 rounded border border-[#C8DED6] bg-white"
                />
                <input
                  value={obsForm.notes}
                  onChange={(e) => setObsForm({ ...obsForm, notes: e.target.value })}
                  placeholder="Observation notes"
                  className="flex-1 px-3 py-1.5 rounded border border-[#C8DED6] bg-white"
                />
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-[#0D9488] text-white font-semibold hover:bg-[#0F766E]"
                >
                  Record
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
};
