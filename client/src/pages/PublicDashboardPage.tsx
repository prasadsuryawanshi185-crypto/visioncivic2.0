import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Clock, Eye, Lock, ShieldCheck, Wallet } from 'lucide-react';
import { fetchPublicStats } from '../services/api';
import { KPICard } from '../components/KPICard';
import { MapComponent } from '../components/MapComponent';

export const PublicDashboardPage: React.FC = () => {
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchPublicStats>> | null>(null);

  useEffect(() => {
    fetchPublicStats().then(setData).catch(() => {});
  }, []);

  if (!data) {
    return <div className="py-20 text-center text-sm text-slate-500">Loading public transparency portal...</div>;
  }

  const totalBudget = data.budgets.reduce((s, b) => s + b.allocatedInr, 0);
  const totalUtilized = data.budgets.reduce((s, b) => s + b.utilizedInr, 0);

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] font-bold uppercase">
            <Lock className="h-3 w-3" /> Open Public Access · Zero Citizen PII
          </span>
          <h1 className="text-2xl font-bold mt-1 flex items-center gap-2">
            <Eye className="h-6 w-6 text-blue-700 dark:text-sky-400" /> Public Transparency & Accountability
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{data.privacyNote}</p>
        </div>
      </div>

      {/* Explicit Demo Data Disclosure */}
      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
        <strong>Demonstration Data Notice:</strong> Budget figures marked <em>Demo Est.</em>, seeded municipal issues,
        and historical baseline records are illustrative demo data. Live counts update directly from the database as
        incidents are logged and verified.
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <KPICard title="Total Complaints" value={data.stats.totalIncidents} subtitle={`${data.stats.totalCitizenReports} reports`} icon={Eye} tone="navy" />
        <KPICard title="Resolved / Verified" value={data.stats.resolvedIssues + data.stats.verifiedIssues} subtitle={`${data.stats.verifiedIssues} human-verified`} icon={CheckCircle2} tone="emerald" />
        <KPICard title="Open / Pending" value={data.stats.pendingIssues + data.stats.assignedOrInProgressIssues} subtitle="Active queue" icon={Clock} tone="amber" />
        <KPICard title="Avg Resolution" value={`${data.stats.avgResolutionDays}d`} subtitle="From logged records" icon={ShieldCheck} tone="teal" />
        <KPICard
          title="Budget Utilization"
          value={`${Math.round((totalUtilized / Math.max(1, totalBudget)) * 100)}%`}
          subtitle={`₹${(totalUtilized / 100000).toFixed(1)}L / ₹${(totalBudget / 100000).toFixed(1)}L`}
          icon={Wallet}
          tone="navy"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
          <h2 className="font-bold text-sm mb-3">Ward Infrastructure Health Comparison</h2>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.stats.analytics.wardComparison}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                <XAxis dataKey="ward" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="healthScore" name="Health Score" fill="#0d9488" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
          <h2 className="font-bold text-sm mb-3">Monthly Complaint vs Resolution Trend</h2>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.stats.analytics.resolutionTrend}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="reported" stroke="#64748b" fill="#64748b" fillOpacity={0.12} name="Reported" />
                <Area type="monotone" dataKey="resolved" stroke="#059669" fill="#059669" fillOpacity={0.22} name="Resolved" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Public Map */}
      <div className="space-y-2.5">
        <h2 className="font-bold text-sm">Public City Infrastructure Map (Anonymized)</h2>
        <MapComponent issues={data.publicIssues} height="380px" clusterEnabled />
      </div>

      {/* Budget & Contractors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            Ward Budget Utilization Tracker
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500">
                <tr>
                  <th className="px-4 py-2">Ward</th>
                  <th className="px-4 py-2">Allocated</th>
                  <th className="px-4 py-2">Utilized</th>
                  <th className="px-4 py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.budgets.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2.5 font-medium">{b.wardName}</td>
                    <td className="px-4 py-2.5 font-mono">₹{(b.allocatedInr / 100000).toFixed(1)}L</td>
                    <td className="px-4 py-2.5 font-mono font-bold">₹{(b.utilizedInr / 100000).toFixed(1)}L</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          b.status === 'VERIFIED_RECORD'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                        }`}
                      >
                        {b.status === 'VERIFIED_RECORD' ? 'Verified' : 'Demo Est.'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            Public Contractor Performance
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500">
                <tr>
                  <th className="px-4 py-2">Contractor</th>
                  <th className="px-4 py-2">Verified</th>
                  <th className="px-4 py-2">Pending</th>
                  <th className="px-4 py-2">Reopened</th>
                  <th className="px-4 py-2">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.contractors.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2.5 font-medium">{c.name}</td>
                    <td className="px-4 py-2.5 font-mono text-emerald-600 font-bold">{c.completedVerified}</td>
                    <td className="px-4 py-2.5 font-mono">{c.pendingCount}</td>
                    <td className="px-4 py-2.5 font-mono text-red-600">{c.reopenedCount}</td>
                    <td className="px-4 py-2.5 font-mono font-extrabold">{c.computedScore}/100</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
