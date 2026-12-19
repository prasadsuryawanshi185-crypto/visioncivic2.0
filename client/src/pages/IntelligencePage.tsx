import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CloudRain,
  GitBranch,
  Layers,
  Radio,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  GeospatialCluster,
  Issue,
  MaintenanceEvent,
  PredictionItem,
  RepairRecord,
  RootCauseGraph,
  SeasonalForecastResponse,
  SignalPrototype,
  WardHealthSummary,
} from '../types';
import {
  convertSignalToIssue,
  createMaintenanceEvent,
  deleteMaintenanceEvent,
  fetchClusters,
  fetchMaintenanceCalendar,
  fetchPredictions,
  fetchRepeatFailures,
  fetchRootCause,
  fetchSeasonalForecast,
  fetchSignals,
  fetchWards,
} from '../services/api';
import { useAuth } from '../context/AuthContext';
import { RootCauseGraphView } from '../components/RootCauseGraphView';
import { SeverityBadge } from '../components/StatusBadge';

export const IntelligencePage: React.FC = () => {
  const { user } = useAuth();
  const [tab, setTab] = useState<'predict' | 'seasonal' | 'clusters' | 'rootcause' | 'repeat' | 'calendar' | 'signals'>('predict');
  const [calTitle, setCalTitle] = useState('');
  const [calWard, setCalWard] = useState('W-112');
  const [calNotes, setCalNotes] = useState('');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [predictions, setPredictions] = useState<PredictionItem[]>([]);
  const [disclaimer, setDisclaimer] = useState('');
  const [wards, setWards] = useState<WardHealthSummary[]>([]);
  const [forecastWard, setForecastWard] = useState('ALL');
  const [forecast, setForecast] = useState<SeasonalForecastResponse | null>(null);
  const [clusterRadius, setClusterRadius] = useState(450);
  const [clusters, setClusters] = useState<GeospatialCluster[]>([]);
  const [workOrdersAvoided, setWorkOrdersAvoided] = useState(0);
  const [graphs, setGraphs] = useState<RootCauseGraph[]>([]);
  const [selectedGraphId, setSelectedGraphId] = useState<string>('');
  const [repeatIssues, setRepeatIssues] = useState<Issue[]>([]);
  const [repairHistory, setRepairHistory] = useState<RepairRecord[]>([]);
  const [calendar, setCalendar] = useState<MaintenanceEvent[]>([]);
  const [signals, setSignals] = useState<SignalPrototype[]>([]);
  const [signalNote, setSignalNote] = useState('');

  useEffect(() => {
    fetchPredictions().then((r) => {
      setPredictions(r.data);
      setDisclaimer(r.disclaimer);
    });
    fetchWards().then(setWards);
    fetchRootCause().then((g) => {
      const list = Array.isArray(g) ? g : [g];
      setGraphs(list);
      if (list[0]) setSelectedGraphId(list[0].issueId);
    });
    fetchRepeatFailures().then((r) => {
      setRepeatIssues(r.data);
      setRepairHistory(r.repairHistory);
    });
    fetchMaintenanceCalendar().then(setCalendar);
    fetchSignals().then((s) => {
      setSignals(s.data);
      setSignalNote(s.note);
    });
  }, []);

  useEffect(() => {
    fetchSeasonalForecast(forecastWard).then(setForecast).catch(() => {});
  }, [forecastWard]);

  useEffect(() => {
    fetchClusters(clusterRadius)
      .then((res) => {
        setClusters(res.data);
        setWorkOrdersAvoided(res.totalDuplicateWorkOrdersAvoided);
      })
      .catch(() => {});
  }, [clusterRadius]);

  const activeGraph = graphs.find((g) => g.issueId === selectedGraphId) || graphs[0];

  const tabs = [
    { key: 'predict', label: 'Predictive Risk', icon: TrendingUp },
    { key: 'seasonal', label: 'Seasonal Forecast', icon: CloudRain },
    { key: 'clusters', label: 'Duplicate Clusters', icon: Layers },
    { key: 'rootcause', label: 'Root-Cause Graphs', icon: GitBranch },
    { key: 'repeat', label: 'Repeat Failures', icon: RefreshCw },
    { key: 'calendar', label: 'Maintenance Calendar', icon: Calendar },
    { key: 'signals', label: 'Signals (Sim)', icon: Radio },
  ] as const;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Predictive & Diagnostic Intelligence</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Explainable failure risk scoring, multi-season forecasting, geospatial clustering, root-cause dependency graphs,
          and repeat-failure detection backed by live DB records.
        </p>
      </div>

      {/* Tab Bar */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                tab === t.key
                  ? 'bg-blue-700 text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'predict' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              <strong>Prototype Estimate Notice:</strong> {disclaimer}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {predictions.map((p) => (
              <div
                key={p.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        Prototype · {p.expectedRiskPeriod}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                          p.confidenceIndicator === 'HIGH_HISTORY'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : p.confidenceIndicator === 'MODERATE_DATA'
                            ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                        }`}
                      >
                        {p.confidenceIndicator.replace('_', ' ')} ({p.supportingRecordsCount} rec.)
                      </span>
                    </div>
                    <h3 className="font-bold text-sm mt-1.5">
                      {p.wardName} — {p.infrastructureType}
                    </h3>
                    <p className="text-xs text-slate-500">{p.locationName}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <div
                      className={`text-2xl font-black font-mono ${
                        p.riskScore >= 80
                          ? 'text-red-600'
                          : p.riskScore >= 64
                          ? 'text-amber-600'
                          : 'text-sky-600'
                      }`}
                    >
                      {p.riskScore}
                    </div>
                    <div className="text-[10px] font-bold uppercase text-slate-400">{p.riskCategory}</div>
                  </div>
                </div>

                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{p.explanation}</p>

                <div className="space-y-1">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Contributing Factors</span>
                  <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5 list-disc list-inside">
                    {p.contributingFactors.map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                </div>

                <div className="p-2.5 rounded-lg bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 text-xs">
                  <strong>Preventive Action:</strong> {p.preventiveRecommendation}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'seasonal' && forecast && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-bold text-base">Seasonal Infrastructure Risk Forecast</h2>
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                    Prototype Heuristic · Confidence: {forecast.confidenceIndicator}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">{forecast.methodologyNote}</p>
              </div>
              <select
                value={forecastWard}
                onChange={(e) => setForecastWard(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-xs font-semibold"
              >
                <option value="ALL" className="dark:bg-slate-900">City-Wide (All Wards)</option>
                {wards.map((w) => (
                  <option key={w.ward.id} value={w.ward.id} className="dark:bg-slate-900">
                    {w.ward.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={forecast.points}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="season" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="waterloggingRisk" name="Waterlogging" stroke="#0284c7" strokeWidth={2.5} dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="drainageRisk" name="Drainage Blockage" stroke="#0d9488" strokeWidth={2.5} dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="potholeRisk" name="Pothole / Road" stroke="#dc2626" strokeWidth={2.5} dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="utilityRisk" name="Utilities / Lights" stroke="#d97706" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {forecast.points.map((pt) => (
                <div key={pt.season} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>{pt.season}</span>
                    <span className="font-mono text-blue-700 dark:text-sky-400">{pt.overallIndex}/100</span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400">{pt.months}</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">{pt.keyDriver}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'clusters' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <h2 className="font-bold text-sm">Geospatial Duplicate Clustering (Live Haversine Grouping)</h2>
              <p className="text-slate-500">
                <strong>{clusters.length}</strong> cluster(s) computed ·{' '}
                <strong className="text-emerald-600">{workOrdersAvoided}</strong> duplicate work order(s) avoided by consolidation.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-500 font-semibold">Radius:</span>
              {[250, 450, 800].map((r) => (
                <button
                  key={r}
                  onClick={() => setClusterRadius(r)}
                  className={`px-3 py-1 rounded-lg border font-semibold ${
                    clusterRadius === r
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {r}m
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {clusters.map((c) => (
              <div
                key={c.clusterId}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm space-y-2.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                      {c.clusterId} · {c.radiusMeters}m spread
                    </span>
                    <h3 className="font-bold text-sm mt-0.5">{c.wardName}</h3>
                  </div>
                  <SeverityBadge severity={c.maxSeverity} />
                </div>
                <p className="text-slate-600 dark:text-slate-300">{c.explanation}</p>
                <div className="flex flex-wrap gap-1.5">
                  {c.issueIds.map((iid) => (
                    <Link
                      key={iid}
                      to={`/issues/${iid}`}
                      className={`px-2 py-0.5 rounded font-mono font-semibold border ${
                        iid === c.primaryIssueId
                          ? 'bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-950 dark:text-sky-300 dark:border-blue-800'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {iid}
                      {iid === c.primaryIssueId ? ' (primary)' : ''}
                    </Link>
                  ))}
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                  <span>{c.totalCitizenReports} total citizen report(s)</span>
                  <span className="text-emerald-600 font-semibold">
                    {c.duplicateWorkOrdersAvoided} dup. ticket(s) avoided
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'rootcause' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-base">Interactive Civic Issue Dependency Graph</h2>
              <p className="text-xs text-slate-500">
                Select an incident to inspect verified vs suspected links. Authority officers can tag verified root causes on each incident page.
              </p>
            </div>
            <select
              value={selectedGraphId}
              onChange={(e) => setSelectedGraphId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-xs font-semibold"
            >
              {graphs.map((g) => (
                <option key={g.issueId} value={g.issueId} className="dark:bg-slate-900">
                  {g.issueId}: {g.primaryIssue}
                </option>
              ))}
            </select>
          </div>
          {activeGraph && <RootCauseGraphView graph={activeGraph} />}
          {activeGraph && (
            <div className="text-right">
              <Link
                to={`/issues/${activeGraph.issueId}`}
                className="text-xs font-semibold text-blue-700 dark:text-sky-400 hover:underline"
              >
                Open {activeGraph.issueId} to add/verify root-cause tags →
              </Link>
            </div>
          )}
        </div>
      )}

      {tab === 'repeat' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {repeatIssues.map((iss) => (
              <Link
                key={iss.id}
                to={`/issues/${iss.id}`}
                className="bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-800 hover:border-purple-500 rounded-xl p-4 space-y-2 shadow-sm transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-purple-700 dark:text-purple-400">
                    {iss.id} · {iss.type}
                  </span>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300">
                    {iss.repeatFailureInfo?.repeatCount} Prior Failure(s)
                  </span>
                </div>
                <p className="text-xs font-semibold">{iss.locationName}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">{iss.repeatFailureInfo?.warningMessage}</p>
                <p className="text-[11px] font-medium text-teal-700 dark:text-teal-300">
                  Inspection: {iss.repeatFailureInfo?.recommendedInspection}
                </p>
              </Link>
            ))}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
              Historical Repair Records ({repairHistory.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Record</th>
                    <th className="px-4 py-2.5">Road Segment</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5">Contractor</th>
                    <th className="px-4 py-2.5">Outcome</th>
                    <th className="px-4 py-2.5">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {repairHistory.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 font-mono">{r.id}</td>
                      <td className="px-4 py-2.5 font-medium">{r.roadSegment}</td>
                      <td className="px-4 py-2.5">{r.category}</td>
                      <td className="px-4 py-2.5">{r.contractorName}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.qualityOutcome === 'FAILED_AGAIN'
                              ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                              : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          }`}
                        >
                          {r.qualityOutcome.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono">{new Date(r.repairedAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'calendar' && (
        <div className="space-y-4">
          {actionMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs">
              {actionMsg}
            </div>
          )}
          {user?.role === 'AUTHORITY' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!calTitle.trim()) return;
                const ev = await createMaintenanceEvent({
                  title: calTitle,
                  wardId: calWard,
                  notes: calNotes,
                });
                setCalendar((prev) => [ev, ...prev]);
                setCalTitle('');
                setCalNotes('');
                setActionMsg(`Scheduled "${ev.title}" in maintenance calendar.`);
              }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs"
            >
              <input
                value={calTitle}
                onChange={(e) => setCalTitle(e.target.value)}
                placeholder="Schedule preventive task..."
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
              <select
                value={calWard}
                onChange={(e) => setCalWard(e.target.value)}
                className="px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {wards.map((w) => (
                  <option key={w.ward.id} value={w.ward.id}>{w.ward.name}</option>
                ))}
              </select>
              <button type="submit" className="px-3 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold">
                Add to Calendar
              </button>
              <input
                value={calNotes}
                onChange={(e) => setCalNotes(e.target.value)}
                placeholder="Optional note / crew instruction..."
                className="sm:col-span-4 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </form>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {calendar.map((ev) => (
              <div
                key={ev.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <SeverityBadge severity={ev.priority} />
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-slate-500">{new Date(ev.date).toLocaleDateString()}</span>
                    {user?.role === 'AUTHORITY' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteMaintenanceEvent(ev.id);
                          setCalendar((prev) => prev.filter((item) => item.id !== ev.id));
                        }}
                        className="text-slate-400 hover:text-red-600 text-xs font-bold"
                        title="Delete event"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
                <h3 className="font-bold text-sm">{ev.title}</h3>
                <p className="text-xs text-slate-500">{ev.wardName} · {ev.department}</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">{ev.notes}</p>
                <div className="flex items-center justify-between gap-2">
                  {ev.isAutoSuggested && (
                    <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300">
                      Auto-suggested from risk/warranty workflow
                    </span>
                  )}
                  {ev.linkedIssueId && (
                    <Link to={`/issues/${ev.linkedIssueId}`} className="text-[11px] font-semibold text-blue-700 dark:text-sky-400 hover:underline">
                      {ev.linkedIssueId} →
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'signals' && (
        <div className="space-y-4">
          {actionMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs">
              {actionMsg}
            </div>
          )}
          <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            <strong>Simulated Prototype Module:</strong> {signalNote}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {signals.map((sig) => (
              <div
                key={sig.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase flex items-center gap-1 text-blue-700 dark:text-sky-400">
                    <Camera className="h-3 w-3" /> {sig.source.replace('_', ' ')}
                  </span>
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-bold">
                    SIMULATED
                  </span>
                </div>
                <h3 className="font-bold text-sm">{sig.title}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">{sig.excerpt}</p>
                <div className="text-[11px] text-slate-500 flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 gap-2">
                  <span>{sig.wardName}</span>
                  {sig.linkedIssueId ? (
                    <Link to={`/issues/${sig.linkedIssueId}`} className="font-semibold text-blue-700 dark:text-sky-400">
                      {sig.linkedIssueId} →
                    </Link>
                  ) : (
                    user?.role === 'AUTHORITY' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await convertSignalToIssue(sig.id);
                          setSignals((prev) =>
                            prev.map((s) => (s.id === sig.id ? { ...s, linkedIssueId: res.data.id } : s))
                          );
                          setActionMsg(`Promoted simulated signal ${sig.id} to review issue ${res.data.id}.`);
                        }}
                        className="px-2 py-0.5 rounded bg-blue-700 text-white font-semibold"
                      >
                        Promote to Issue
                      </button>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
