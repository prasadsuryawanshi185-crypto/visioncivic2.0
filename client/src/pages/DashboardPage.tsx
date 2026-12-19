import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Clock,
  CloudRain,
  GitBranch,
  Layers,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DashboardStats, Issue, WeatherState } from '../types';
import {
  fetchDashboardStats,
  fetchIssues,
  fetchWeather,
  resetDemoDatabase,
  runSlaEscalations,
  toggleMonsoonMode,
} from '../services/api';
import { KPICard } from '../components/KPICard';
import { MapComponent } from '../components/MapComponent';
import { SeverityBadge, StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';

export const DashboardPage: React.FC = () => {
  const { user } = useAuth();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [weather, setWeather] = useState<WeatherState | null>(null);
  const [loading, setLoading] = useState(true);
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [busyMsg, setBusyMsg] = useState<string | null>(null);

  const loadAll = async () => {
    try {
      const [s, list, w] = await Promise.all([fetchDashboardStats(), fetchIssues(), fetchWeather()]);
      setStats(s);
      setIssues(list);
      setWeather(w);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleToggleMonsoon = async () => {
    if (!weather) return;
    setBusyMsg(null);
    try {
      const updated = await toggleMonsoonMode(!weather.monsoonMode);
      setWeather(updated);
      await loadAll();
      setBusyMsg(`Monsoon Mode ${updated.monsoonMode ? 'ACTIVATED' : 'deactivated'} — priority scores updated.`);
    } catch (err) {
      setBusyMsg(`Sign in as Municipal Authority to toggle Monsoon Mode. (${(err as Error).message})`);
    }
  };

  const handleRunEscalations = async () => {
    setBusyMsg(null);
    try {
      const res = await runSlaEscalations();
      await loadAll();
      setBusyMsg(res.message);
    } catch (err) {
      setBusyMsg((err as Error).message);
    }
  };

  const handleResetDemo = async () => {
    if (!window.confirm('Reset database to initial CivicSense demo seed?')) return;
    try {
      await resetDemoDatabase();
      await loadAll();
      setBusyMsg('Demo database reset to initial state.');
    } catch (err) {
      setBusyMsg((err as Error).message);
    }
  };

  const filtered = issues.filter((i) => (severityFilter === 'ALL' ? true : i.severity === severityFilter));
  const topPriority = [...issues]
    .filter((i) => i.status !== 'VERIFIED')
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 6);

  if (loading) {
    return (
      <div className="py-20 text-center text-sm text-slate-500">
        Loading CivicSense Municipal Command Center...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-sky-300">
              Municipal Authority Command Center
            </span>
            <span className="text-[11px] text-slate-500">
              Live computed metrics · Seeded demo dataset labelled
            </span>
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            CivicSense City Operations
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <button
            onClick={handleToggleMonsoon}
            className={`px-3 py-2 rounded-lg border flex items-center gap-1.5 transition-colors ${
              weather?.monsoonMode
                ? 'bg-red-600 text-white border-red-600 hover:bg-red-700'
                : 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800 hover:bg-sky-100'
            }`}
          >
            <CloudRain className="h-3.5 w-3.5" />
            {weather?.monsoonMode ? 'Deactivate Monsoon Mode' : 'Activate Monsoon Mode'}
          </button>

          <Link
            to="/copilot"
            className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 flex items-center gap-1.5"
          >
            <Bot className="h-3.5 w-3.5" /> Ask AI Copilot
          </Link>

          {user?.role === 'AUTHORITY' && (
            <>
              <button
                onClick={handleRunEscalations}
                className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 flex items-center gap-1"
                title="Scan overdue work orders and escalate levels"
              >
                <AlertTriangle className="h-3.5 w-3.5" /> Escalation Sweep
              </button>
              <button
                onClick={handleResetDemo}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                title="Reset demo seed data"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Demo
              </button>
            </>
          )}
        </div>
      </div>

      {busyMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-sky-200 flex items-center justify-between">
          <span>{busyMsg}</span>
          <button onClick={() => setBusyMsg(null)} className="font-bold">×</button>
        </div>
      )}

      {!user && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            Viewing read-only command overview. Sign in as <strong>Municipal Authority</strong> to assign contractors,
            approve verifications, or toggle Monsoon Mode.
          </span>
          <Link to="/login" className="font-bold underline">Sign In →</Link>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <KPICard
          title="Incidents"
          value={stats?.totalIncidents ?? 0}
          subtitle={`${stats?.totalCitizenReports ?? 0} citizen reports`}
          icon={Layers}
          tone="navy"
        />
        <KPICard
          title="Critical Open"
          value={stats?.criticalIssues ?? 0}
          subtitle="Immediate attention"
          icon={ShieldAlert}
          tone="red"
        />
        <KPICard
          title="Pending Triage"
          value={stats?.pendingIssues ?? 0}
          subtitle={`${stats?.reopenedIssues ?? 0} reopened`}
          icon={AlertTriangle}
          tone="amber"
        />
        <KPICard
          title="In Execution"
          value={stats?.assignedOrInProgressIssues ?? 0}
          subtitle={`${stats?.overdueWorkOrders ?? 0} overdue SLA`}
          icon={Clock}
          tone="navy"
        />
        <KPICard
          title="Verified Closed"
          value={stats?.verifiedIssues ?? 0}
          subtitle={`${stats?.resolvedIssues ?? 0} awaiting review`}
          icon={CheckCircle2}
          tone="emerald"
        />
        <KPICard
          title="Repeat Failures"
          value={stats?.repeatFailuresCount ?? 0}
          subtitle={`Health ${stats?.infrastructureHealth.overall ?? 0}/100`}
          icon={RefreshCw}
          tone="teal"
        />
      </div>

      {/* Priority Queue + Map */}
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
        {/* Priority Queue */}
        <div className="xl:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm flex flex-col">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="font-bold text-sm flex items-center gap-1.5">
                <Zap className="h-4 w-4 text-amber-500" /> Dynamic Priority Queue
              </h2>
              <p className="text-[11px] text-slate-500">Ranked by 6-factor Public Impact Score (0–100)</p>
            </div>
            <Link to="/intelligence" className="text-[11px] font-semibold text-blue-700 dark:text-sky-400 hover:underline">
              Predictions →
            </Link>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 flex-1 overflow-y-auto max-h-[400px]">
            {topPriority.map((issue) => (
              <Link
                key={issue.id}
                to={`/issues/${issue.id}`}
                className="block py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 -mx-2 px-2 rounded-lg transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-blue-700 dark:text-sky-400">
                        {issue.id}
                      </span>
                      <span className="text-xs font-semibold truncate">{issue.type}</span>
                      {issue.repeatFailureInfo?.isRepeatFailure && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300">
                          REPEAT ×{issue.repeatFailureInfo.repeatCount}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">{issue.locationName}</p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <SeverityBadge severity={issue.severity} />
                      <StatusBadge status={issue.status} />
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div
                      className={`text-lg font-extrabold font-mono leading-none ${
                        issue.priorityScore >= 82
                          ? 'text-red-600 dark:text-red-400'
                          : issue.priorityScore >= 64
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-sky-600'
                      }`}
                    >
                      {issue.priorityScore}
                    </div>
                    <div className="text-[9px] text-slate-400 uppercase mt-0.5">Score</div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* Live Map */}
        <div className="xl:col-span-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-sm flex items-center gap-2">
              Live Infrastructure Map
              <span className="text-xs font-normal text-slate-500">({filtered.length} incidents)</span>
            </h2>
            <div className="flex gap-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-1">
              {['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((sev) => (
                <button
                  key={sev}
                  onClick={() => setSeverityFilter(sev)}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    severityFilter === sev
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sev}
                </button>
              ))}
            </div>
          </div>
          <MapComponent
            issues={filtered}
            height="430px"
            clusterEnabled
            monsoonOverlay={Boolean(weather?.monsoonMode)}
          />
        </div>
      </div>

      {/* Analytics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Category Bar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <h3 className="font-bold text-sm mb-3">Incidents by Category</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats?.analytics.byCategory || []} margin={{ left: -20, right: 8 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} angle={-18} textAnchor="end" height={50} />
                <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="count" fill="#0f4c81" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Severity Pie */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <h3 className="font-bold text-sm mb-3">Severity Mix</h3>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={stats?.analytics.bySeverity || []}
                  dataKey="count"
                  nameKey="name"
                  innerRadius={45}
                  outerRadius={72}
                  paddingAngle={3}
                >
                  {(stats?.analytics.bySeverity || []).map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap justify-center gap-3 text-[11px]">
            {(stats?.analytics.bySeverity || []).map((s) => (
              <span key={s.name} className="flex items-center gap-1 font-medium">
                <i className="h-2.5 w-2.5 rounded-full inline-block" style={{ backgroundColor: s.color }} />
                {s.name}: {s.count}
              </span>
            ))}
          </div>
        </div>

        {/* Ward Health Summary */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-sm flex items-center gap-1.5">
                <Activity className="h-4 w-4 text-teal-600" /> Ward Health Overview
              </h3>
              <Link to="/wards" className="text-[11px] font-semibold text-blue-700 dark:text-sky-400 hover:underline">
                Full Ranking →
              </Link>
            </div>
            <div className="space-y-2.5">
              {(stats?.analytics.wardComparison || []).slice(0, 5).map((w) => (
                <div key={w.ward} className="space-y-1">
                  <div className="flex justify-between text-xs font-medium">
                    <span>{w.ward}</span>
                    <span className="font-mono font-bold">{w.healthScore}/100</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        w.healthScore < 50 ? 'bg-red-500' : w.healthScore < 70 ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                      style={{ width: `${w.healthScore}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <Link
              to="/intelligence"
              className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800 hover:bg-blue-50 flex items-center justify-between font-semibold"
            >
              <span className="flex items-center gap-1"><GitBranch className="h-3.5 w-3.5 text-teal-600" /> Root Cause</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              to="/emergency"
              className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800 hover:bg-rose-50 flex items-center justify-between font-semibold"
            >
              <span className="flex items-center gap-1"><ShieldAlert className="h-3.5 w-3.5 text-rose-600" /> Emergency</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
