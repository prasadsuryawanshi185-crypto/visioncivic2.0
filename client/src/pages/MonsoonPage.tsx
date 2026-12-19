import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CloudRain, Droplets, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { CriticalFacility, Issue, WeatherScenario, WeatherState } from '../types';
import { fetchEmergencyRoutes, fetchIssues, fetchWeather, toggleMonsoonMode } from '../services/api';
import { MapComponent } from '../components/MapComponent';
import { SeverityBadge, StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';

export const MonsoonPage: React.FC = () => {
  const { user } = useAuth();
  const [weather, setWeather] = useState<WeatherState | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [facilities, setFacilities] = useState<CriticalFacility[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [w, all, emr] = await Promise.all([fetchWeather(), fetchIssues(), fetchEmergencyRoutes()]);
    setWeather(w);
    setIssues(all);
    setFacilities(emr.facilities);
  };

  useEffect(() => {
    load();
  }, []);

  const applyScenario = async (monsoonMode: boolean, scenario: WeatherScenario) => {
    setBusy(true);
    setMsg(null);
    try {
      await toggleMonsoonMode(monsoonMode, scenario);
      await load();
      setMsg(`Updated demo weather scenario to ${scenario.replace('_', ' ')} and recalculated dynamic priority scores.`);
    } catch (err) {
      setMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const vulnerableIssues = issues.filter(
    (i) =>
      ['Waterlogging', 'Drainage Blockage', 'Pothole', 'Water Leakage'].includes(i.type) ||
      i.severity === 'CRITICAL'
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300">
            Simulated Weather Scenarios (Demo Only — Not Live Feed)
          </span>
          <h1 className="text-2xl font-bold mt-1 flex items-center gap-2">
            <CloudRain className="h-6 w-6 text-sky-600" /> Monsoon & Disaster Mode
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Surface waterlogging, drainage blockages, vulnerable corridors, and dynamic emergency priority adjustments.
          </p>
        </div>

        <button
          disabled={busy || user?.role !== 'AUTHORITY'}
          onClick={() =>
            applyScenario(!weather?.monsoonMode, weather?.monsoonMode ? 'LIGHT_RAIN' : 'MONSOON_ALERT')
          }
          className={`px-4 py-2.5 rounded-xl font-bold text-xs text-white disabled:opacity-50 ${
            weather?.monsoonMode ? 'bg-slate-800 hover:bg-slate-700' : 'bg-red-600 hover:bg-red-700'
          }`}
        >
          {weather?.monsoonMode ? 'Deactivate Monsoon Mode' : 'Activate Emergency Monsoon Mode'}
        </button>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs">
          {msg}
        </div>
      )}

      {user?.role !== 'AUTHORITY' && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs">
          Demo scenario switching requires <strong>Municipal Authority</strong> sign-in.{' '}
          <Link to="/login" className="underline font-bold">Sign In →</Link>
        </div>
      )}

      {/* Scenario Control Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 grid grid-cols-1 lg:grid-cols-4 gap-4 items-center">
        <div className="lg:col-span-2 space-y-1">
          <div className="flex items-center gap-2">
            <Droplets className="h-4 w-4 text-sky-600" />
            <span className="font-bold text-sm">
              {weather?.scenario.replace('_', ' ')} — {weather?.rainfallMmPerHour} mm/hr ({weather?.humidityPercent}% humidity)
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">{weather?.forecastSummary}</p>
          <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">{weather?.advisory}</p>
        </div>
        <div className="lg:col-span-2 flex flex-wrap gap-2 justify-end">
          {(['NORMAL', 'LIGHT_RAIN', 'HEAVY_RAIN', 'MONSOON_ALERT'] as WeatherScenario[]).map((sc) => (
            <button
              key={sc}
              disabled={busy || user?.role !== 'AUTHORITY'}
              onClick={() => applyScenario(sc === 'HEAVY_RAIN' || sc === 'MONSOON_ALERT', sc)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border disabled:opacity-50 ${
                weather?.scenario === sc
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {sc.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      <MapComponent
        issues={vulnerableIssues}
        facilities={facilities}
        height="430px"
        monsoonOverlay
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <ShieldAlert className="h-4 w-4 text-red-600" /> Emergency Recommendations
          </h3>
          <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
            {(weather?.recommendations || []).map((rec, i) => (
              <li key={i} className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-teal-600 shrink-0 mt-0.5" />
                <span>{rec}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <AlertTriangle className="h-4 w-4 text-amber-600" /> Vulnerable & Emergency-Priority Locations ({vulnerableIssues.length})
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
            {vulnerableIssues.map((iss) => (
              <Link
                key={iss.id}
                to={`/issues/${iss.id}`}
                className="py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-lg text-xs"
              >
                <div>
                  <div className="font-bold">
                    {iss.id} · {iss.type}
                  </div>
                  <div className="text-slate-500">{iss.locationName} ({iss.wardName})</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono font-bold text-blue-700 dark:text-sky-400">{iss.priorityScore}</span>
                  <SeverityBadge severity={iss.severity} />
                  <StatusBadge status={iss.status} />
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
