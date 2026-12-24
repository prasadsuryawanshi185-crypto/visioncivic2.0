import React, { useEffect, useState } from 'react';
import { Award, ChevronDown, ChevronUp, RefreshCw, SlidersHorizontal, Star } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../context/AuthContext';
import {
  fetchContractorPerformance,
  submitContractorFeedbackApi,
  updateContractorWeightsApi,
} from '../services/accountabilityApi';

export const ContractorPerformancePage: React.FC = () => {
  const { user } = useAuth();
  const isAuthority = user?.role === 'AUTHORITY';
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [weights, setWeights] = useState({
    repairQuality: 30,
    repeatFailure: 25,
    citizenFeedback: 20,
    timelyCompletion: 15,
    verificationCompliance: 10,
  });
  const [fbForm, setFbForm] = useState({ contractorId: 'CON-1', issueId: 'CIV-1042', rating: 4, comment: '' });

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchContractorPerformance();
      setData(res);
      if (res.weights) {
        setWeights({
          repairQuality: res.weights.repairQuality,
          repeatFailure: res.weights.repeatFailure,
          citizenFeedback: res.weights.citizenFeedback,
          timelyCompletion: res.weights.timelyCompletion,
          verificationCompliance: res.weights.verificationCompliance,
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load contractor performance.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSaveWeights = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateContractorWeightsApi(weights);
      setToast('Scoring weights normalized to 100% and saved in SQLite. Scores recalculated.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Weight update failed.');
    }
  };

  const handleFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await submitContractorFeedbackApi(fbForm);
      setToast('Citizen feedback recorded and factored into contractor score.');
      setFbForm({ ...fbForm, comment: '' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Feedback submission failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#172B2A] text-white rounded-2xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#0D9488]/25 text-[#43D6C2] border border-[#0D9488]/40">
            <Award className="h-3.5 w-3.5" /> Contractor Performance Evaluation Engine
          </span>
          <h1 className="text-2xl font-extrabold mt-2">Weighted Contractor Scorecards & Quality Tracking</h1>
          <p className="text-sm text-[#DCEFEA]/85 mt-1">
            Transparent formula-based evaluation (no arbitrary AI scores). Repeat failures directly reduce scores; low-history contractors show "Insufficient data".
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-sm font-semibold self-start md:self-auto"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {toast && <div className="p-3 rounded-xl bg-[#DCEFEA] border border-[#0D9488]/30 text-[#172B2A] text-sm font-medium">{toast}</div>}
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}

      {data && (
        <>
          <div className="text-xs px-3 py-2 rounded-lg bg-[#E8F5F0] border border-[#C8DED6] text-[#334D46]">
            <strong>Methodology:</strong> {data.formulaNote}
          </div>

          {/* Department Comparison Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5">
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white mb-4">Department Comparison (Avg Score vs Repeat Rate)</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.departmentComparison}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2ECE8" />
                    <XAxis dataKey="department" tick={{ fontSize: 10 }} interval={0} angle={-10} textAnchor="end" height={55} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="avgScore" name="Avg Score" fill="#0D9488" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="avgRepeatFailureRate" name="Repeat Fail %" fill="#EF4444" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {isAuthority && (
              <form onSubmit={handleSaveWeights} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5 space-y-3">
                <h2 className="text-base font-bold text-[#172B2A] dark:text-white flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-[#0D9488]" /> Configure Scoring Weights (auto-normalized to 100%)
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {[
                    ['repairQuality', 'Repair Quality (%)'],
                    ['repeatFailure', 'Repeat-Failure Penalty (%)'],
                    ['citizenFeedback', 'Citizen Feedback (%)'],
                    ['timelyCompletion', 'Timely Completion (%)'],
                    ['verificationCompliance', 'Verification Compliance (%)'],
                  ].map(([k, lbl]) => (
                    <label key={k} className="block space-y-1">
                      <span className="font-semibold text-[#334D46]">{lbl}</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={(weights as any)[k]}
                        onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })}
                        className="w-full px-3 py-1.5 rounded border border-[#C8DED6] bg-white"
                      />
                    </label>
                  ))}
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E]"
                >
                  Save & Recalculate Rankings
                </button>
              </form>
            )}
          </div>

          {/* Ranked Contractor Cards with drill-down */}
          <div className="space-y-3">
            {data.contractors.map((c: any, idx: number) => {
              const expanded = expandedId === c.id;
              return (
                <div key={c.id} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] overflow-hidden">
                  <div className="p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#172B2A] text-white text-xs font-bold">#{idx + 1}</span>
                        <h3 className="text-base font-bold text-[#172B2A] dark:text-white">{c.name}</h3>
                        <span className="text-xs text-[#718B81] font-mono">{c.id}</span>
                        {c.isDemoData && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-semibold">
                            Demo Seed Profile
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#52766B] mt-1">
                        {c.department} · {c.contactEmail} · {c.activeCrewCount} crew(s)
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <div className="text-right">
                        <div className="text-[10px] uppercase font-semibold text-[#718B81]">Performance Score</div>
                        <div className={`text-xl font-extrabold ${c.computedScore === null ? 'text-slate-500 text-sm' : c.computedScore >= 70 ? 'text-[#0D9488]' : 'text-amber-600'}`}>
                          {c.displayScore}
                        </div>
                      </div>
                      <button
                        onClick={() => setExpandedId(expanded ? null : c.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#C8DED6] text-xs font-semibold text-[#334D46] hover:bg-[#E8F5F0]"
                      >
                        Records {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>

                  {/* Factor bars */}
                  <div className="px-5 pb-4 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                    {c.factors.map((f: any) => (
                      <div key={f.key} className="p-2.5 rounded-lg bg-[#E8F5F0]/60 border border-[#C8DED6]">
                        <div className="font-semibold text-[#334D46] truncate">{f.label}</div>
                        <div className="flex items-center justify-between mt-1">
                          <span className="font-bold text-[#0D9488]">{f.score}/100</span>
                          <span className="text-[10px] text-[#718B81]">w:{f.weight}%</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {expanded && (
                    <div className="border-t border-[#C8DED6] p-5 bg-slate-50 dark:bg-slate-800/40 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                      <div>
                        <h4 className="font-bold text-[#172B2A] mb-2">Underlying Assignments ({c.underlyingAssignments.length})</h4>
                        <div className="space-y-1.5 max-h-52 overflow-y-auto">
                          {c.underlyingAssignments.map((a: any) => (
                            <div key={a.id} className="p-2 rounded bg-white border border-[#C8DED6] flex justify-between gap-2">
                              <span className="font-semibold">{a.issueId}</span>
                              <span>
                                {a.repeatFailed ? 'Repeat Fail · ' : ''}
                                {a.reopened ? 'Reopened · ' : ''}
                                {a.verificationPassed === true ? 'Verified' : a.verificationPassed === false ? 'Rejected' : 'Pending'}
                              </span>
                              <span className="text-[#718B81]">{a.provenance}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div>
                        <h4 className="font-bold text-[#172B2A] mb-2">Citizen Feedback ({c.underlyingFeedback.length})</h4>
                        <div className="space-y-1.5 max-h-52 overflow-y-auto">
                          {c.underlyingFeedback.map((f: any) => (
                            <div key={f.id} className="p-2 rounded bg-white border border-[#C8DED6]">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold">{f.issueId}</span>
                                <span className="inline-flex items-center gap-1 text-amber-600 font-bold">
                                  <Star className="h-3 w-3 fill-amber-500" /> {f.rating}/5
                                </span>
                              </div>
                              <p className="text-[#52766B] mt-0.5">{f.comment || 'No comment'}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Submit Citizen Feedback */}
          {user && ['CITIZEN', 'AUTHORITY'].includes(user.role) && (
            <form onSubmit={handleFeedback} className="bg-white dark:bg-slate-900 rounded-xl border border-[#C8DED6] p-5 space-y-3">
              <h2 className="text-base font-bold text-[#172B2A] dark:text-white">Submit Contractor Repair Feedback</h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <select
                  value={fbForm.contractorId}
                  onChange={(e) => setFbForm({ ...fbForm, contractorId: e.target.value })}
                  className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
                >
                  {data.contractors.map((c: any) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <input
                  value={fbForm.issueId}
                  onChange={(e) => setFbForm({ ...fbForm, issueId: e.target.value })}
                  placeholder="Issue ID (e.g. CIV-1042)"
                  className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
                />
                <select
                  value={fbForm.rating}
                  onChange={(e) => setFbForm({ ...fbForm, rating: Number(e.target.value) })}
                  className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
                >
                  {[5, 4, 3, 2, 1].map((r) => (
                    <option key={r} value={r}>{r} Star(s)</option>
                  ))}
                </select>
                <input
                  value={fbForm.comment}
                  onChange={(e) => setFbForm({ ...fbForm, comment: e.target.value })}
                  placeholder="Short feedback comment"
                  className="px-3 py-2 rounded border border-[#C8DED6] bg-white"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#172B2A] text-white text-xs font-semibold hover:bg-[#24403E]"
              >
                Submit Feedback
              </button>
            </form>
          )}
        </>
      )}
    </div>
  );
};
