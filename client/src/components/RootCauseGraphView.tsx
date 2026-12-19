import React from 'react';
import { RootCauseGraph } from '../types';
import { ArrowDown, ArrowRight, AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { Link } from 'react-router-dom';

export const RootCauseGraphView: React.FC<{ graph: RootCauseGraph }> = ({ graph }) => {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Verified (Co-located Record)
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-dashed border-amber-500" /> Suspected Hypothesis
          </span>
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">{graph.wardName}</span>
      </div>

      {/* Visual dependency flow */}
      <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3 overflow-x-auto pb-1">
          {graph.nodes.map((node, idx) => {
            const isVerified = node.evidenceStatus === 'VERIFIED';
            const isPrimary = node.category === 'PRIMARY_ISSUE';
            const edgeAfter = graph.edges.find((e) => e.from === node.id);

            return (
              <React.Fragment key={node.id}>
                <div
                  className={`flex-1 min-w-[180px] rounded-xl p-3 border-2 transition-all ${
                    isPrimary
                      ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-600'
                      : isVerified
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-500 border-solid'
                      : 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-400 border-dashed'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      {node.category.replace(/_/g, ' ')}
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                        isVerified
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200'
                      }`}
                    >
                      {isVerified ? <CheckCircle2 className="h-2.5 w-2.5" /> : <AlertCircle className="h-2.5 w-2.5" />}
                      {node.evidenceStatus}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white leading-snug">{node.label}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{node.detail}</p>
                  {node.linkedIssueId && node.linkedIssueId !== graph.issueId && (
                    <Link
                      to={`/issues/${node.linkedIssueId}`}
                      className="inline-block mt-1.5 text-[10px] font-semibold text-blue-700 dark:text-sky-400 hover:underline"
                    >
                      Inspect {node.linkedIssueId} →
                    </Link>
                  )}
                </div>

                {idx < graph.nodes.length - 1 && (
                  <div className="flex flex-col items-center justify-center text-slate-400 shrink-0 px-1">
                    <ArrowRight className="hidden lg:block h-4 w-4" />
                    <ArrowDown className="lg:hidden h-4 w-4" />
                    {edgeAfter && (
                      <span className="text-[9px] text-center max-w-[90px] leading-tight text-slate-500 dark:text-slate-400 mt-0.5">
                        {edgeAfter.label}
                      </span>
                    )}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="p-3 rounded-lg bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800">
          <span className="font-bold text-teal-800 dark:text-teal-300 block mb-1">
            Suggested Preventive Intervention
          </span>
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{graph.preventiveIntervention}</p>
        </div>
        <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-start gap-2">
          <Info className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
          <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">{graph.disclaimer}</p>
        </div>
      </div>
    </div>
  );
};
