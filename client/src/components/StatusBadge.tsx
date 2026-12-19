import React from 'react';
import { IssueSeverity, IssueStatus, LIFECYCLE_STATUSES } from '../types';
import { Check, AlertTriangle } from 'lucide-react';

export const SeverityBadge: React.FC<{ severity: IssueSeverity | string }> = ({ severity }) => {
  const s = severity.toUpperCase();
  const cls =
    s === 'CRITICAL'
      ? 'bg-red-100 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800'
      : s === 'HIGH'
      ? 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
      : s === 'MEDIUM'
      ? 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800'
      : 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-full border ${cls}`}>
      {s}
    </span>
  );
};

export const StatusBadge: React.FC<{ status: IssueStatus | string }> = ({ status }) => {
  const s = status.toUpperCase();
  const cls =
    s === 'VERIFIED'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
      : s === 'RESOLVED'
      ? 'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800'
      : s === 'IN_PROGRESS'
      ? 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
      : s === 'ASSIGNED'
      ? 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
      : s === 'REOPENED'
      ? 'bg-red-100 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800'
      : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-full border ${cls}`}>
      {s.replace(/_/g, ' ')}
    </span>
  );
};

export const LifecycleStepper: React.FC<{ status: IssueStatus }> = ({ status }) => {
  const isReopened = status === 'REOPENED';
  const activeIdx = isReopened ? 1 : LIFECYCLE_STATUSES.indexOf(status as typeof LIFECYCLE_STATUSES[number]);

  return (
    <div className="space-y-2">
      {isReopened && (
        <div className="flex items-center gap-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-1.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Ticket reopened after verification rejection or citizen feedback — escalated for rework.
        </div>
      )}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
        {LIFECYCLE_STATUSES.map((step, idx) => {
          const done = !isReopened && idx < activeIdx;
          const current = !isReopened && idx === activeIdx;
          return (
            <div key={step} className="flex flex-col items-center text-center gap-1">
              <div
                className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-bold border transition-colors ${
                  done
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : current
                    ? 'bg-blue-700 border-blue-700 text-white ring-4 ring-blue-100 dark:ring-blue-900/50'
                    : 'bg-slate-100 border-slate-300 text-slate-500 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400'
                }`}
              >
                {done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
              </div>
              <span
                className={`text-[10px] font-semibold leading-tight ${
                  current
                    ? 'text-blue-700 dark:text-blue-300'
                    : done
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {step.replace(/_/g, ' ')}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
