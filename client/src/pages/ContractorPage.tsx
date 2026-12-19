import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, HardHat, ShieldCheck, Upload } from 'lucide-react';
import { ContractorScorecard, RepairWarranty, WorkOrder } from '../types';
import {
  fetchContractors,
  fetchWarranties,
  fetchWorkOrders,
  updateIssueStatus,
  uploadCompletionPhoto,
} from '../services/api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';

function formatSlaLabel(slaDueAt: string, status: string): string {
  if (status === 'COMPLETED') return 'SLA Closed';
  const diffHrs = Math.round((new Date(slaDueAt).getTime() - Date.now()) / (1000 * 60 * 60));
  if (diffHrs < 0) return `Overdue by ${Math.abs(diffHrs)}h`;
  if (diffHrs === 0) return 'Due <1h';
  return `${diffHrs}h left`;
}

export const ContractorPage: React.FC = () => {
  const { user } = useAuth();
  const [orders, setOrders] = useState<WorkOrder[]>([]);
  const [scorecards, setScorecards] = useState<ContractorScorecard[]>([]);
  const [warranties, setWarranties] = useState<RepairWarranty[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const [sc, war] = await Promise.all([fetchContractors(), fetchWarranties()]);
    setScorecards(sc);
    setWarranties(war);
    if (user?.role === 'CONTRACTOR' || user?.role === 'AUTHORITY') {
      const wo = await fetchWorkOrders();
      setOrders(wo);
    }
  };

  useEffect(() => {
    load().catch(() => {});
  }, [user?.id]);

  const handleComplete = async (issueId: string) => {
    setMsg(null);
    try {
      await uploadCompletionPhoto(
        issueId,
        null,
        'Field repair completed and surface restored (demo completion photo).',
        'https://images.unsplash.com/photo-1584467735871-8e85353a8413?auto=format&fit=crop&w=800&q=80'
      );
      await load();
      setMsg(`Completion image uploaded for ${issueId}. Awaiting authority AI check & human approval.`);
    } catch (err) {
      setMsg((err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <HardHat className="h-6 w-6 text-amber-600" /> Contractor & Maintenance Operations
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Work-order execution, completion uploads, contractor scorecards, and active repair warranties.
          </p>
        </div>
        {!user && (
          <Link to="/login" className="px-4 py-2 rounded-xl bg-blue-700 text-white text-xs font-semibold">
            Sign In as Contractor
          </Link>
        )}
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs">
          {msg}
        </div>
      )}

      {/* Work Orders */}
      {(user?.role === 'CONTRACTOR' || user?.role === 'AUTHORITY') ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm">
          <h2 className="font-bold text-sm">Assigned Work Orders ({orders.length})</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {orders.map((wo) => (
              <div
                key={wo.id}
                className={`p-4 rounded-xl border space-y-2.5 text-xs ${
                  wo.isOverdue
                    ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-950/20'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-blue-700 dark:text-sky-400">{wo.id}</span>
                    {wo.isOverdue && (
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-bold">
                        OVERDUE SLA
                      </span>
                    )}
                    <h3 className="font-bold text-sm mt-0.5">{wo.title}</h3>
                    <p className="text-slate-500">{wo.contractorName}</p>
                  </div>
                  <StatusBadge status={wo.status} />
                </div>

                <p className="text-slate-600 dark:text-slate-300">{wo.notes}</p>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{wo.linkedReportsCount} linked citizen report(s)</span>
                  <span className={`inline-flex items-center gap-1 font-mono font-semibold ${wo.isOverdue ? 'text-red-600' : 'text-slate-600 dark:text-slate-300'}`}>
                    <Clock className="h-3 w-3" /> {formatSlaLabel(wo.slaDueAt, wo.status)}
                  </span>
                  <span>Est. ₹{(wo.estimatedCostInr / 1000).toFixed(0)}k</span>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <Link
                    to={`/issues/${wo.issueId}`}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    Open {wo.issueId}
                  </Link>
                  {wo.status !== 'COMPLETED' && wo.status !== 'AWAITING_VERIFICATION' && (
                    <>
                      <button
                        onClick={() => updateIssueStatus(wo.issueId, 'IN_PROGRESS', 'Crew actively working on site.').then(load)}
                        className="px-3 py-1.5 rounded-lg bg-blue-700 text-white font-semibold"
                      >
                        Mark In Progress
                      </button>
                      <button
                        onClick={() => handleComplete(wo.issueId)}
                        className="px-3 py-1.5 rounded-lg bg-teal-600 text-white font-semibold flex items-center gap-1"
                      >
                        <Upload className="h-3 w-3" /> Submit Sample Photo
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs">
          Sign in as <strong>Contractor (contractor@civicsense.demo)</strong> or <strong>Authority</strong> to view and
          update active work orders. Public scorecards & warranties remain visible below.
        </div>
      )}

      {/* Scorecards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {scorecards.map((c) => (
          <div
            key={c.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-3"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-bold text-sm">{c.name}</h3>
                <p className="text-[11px] text-slate-500">{c.specialization.join(', ')}</p>
              </div>
              <span className="text-xl font-black font-mono text-teal-600 dark:text-teal-400">
                {c.computedScore}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>Pending: <strong>{c.pendingCount}</strong></div>
              <div>Verified: <strong className="text-emerald-600">{c.completedVerified}</strong></div>
              <div>Reopened: <strong className="text-red-600">{c.reopenedCount}</strong></div>
              <div>On-Time SLA: <strong>{c.onTimeRate}%</strong></div>
            </div>
          </div>
        ))}
      </div>

      {/* Warranties */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-bold text-sm flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-600" /> Repair Warranty Tracking
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Warranty</th>
                <th className="px-4 py-2.5">Issue</th>
                <th className="px-4 py-2.5">Contractor</th>
                <th className="px-4 py-2.5">Term</th>
                <th className="px-4 py-2.5">Expires</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {warranties.map((w) => (
                <tr key={w.id}>
                  <td className="px-4 py-2.5 font-mono font-semibold">{w.id}</td>
                  <td className="px-4 py-2.5">
                    <Link to={`/issues/${w.issueId}`} className="text-blue-700 dark:text-sky-400 hover:underline font-mono">
                      {w.issueId}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5">{w.contractorName}</td>
                  <td className="px-4 py-2.5">{w.warrantyMonths} months</td>
                  <td className="px-4 py-2.5 font-mono">{new Date(w.expiresAt).toLocaleDateString()}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        w.status === 'ACTIVE'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {w.status.replace('_', ' ')}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
