import React, { useEffect, useState } from 'react';
import { Layers, CloudRain, ShieldAlert, Filter } from 'lucide-react';
import { ALL_ISSUE_TYPES, CriticalFacility, Issue, WardHealthSummary } from '../types';
import { fetchEmergencyRoutes, fetchIssues, fetchWards, fetchWeather } from '../services/api';
import { MapComponent } from '../components/MapComponent';
import { SeverityBadge, StatusBadge } from '../components/StatusBadge';
import { Link } from 'react-router-dom';

export const MapPage: React.FC = () => {
  const [issues, setIssues] = useState<Issue[]>([]);
  const [wards, setWards] = useState<WardHealthSummary[]>([]);
  const [facilities, setFacilities] = useState<CriticalFacility[]>([]);
  const [cluster, setCluster] = useState(true);
  const [monsoonOverlay, setMonsoonOverlay] = useState(false);
  const [showFacilities, setShowFacilities] = useState(true);

  const [type, setType] = useState('ALL');
  const [severity, setSeverity] = useState('ALL');
  const [wardId, setWardId] = useState('ALL');
  const [status, setStatus] = useState('ALL');

  useEffect(() => {
    fetchWards().then(setWards).catch(() => {});
    fetchEmergencyRoutes().then((r) => setFacilities(r.facilities)).catch(() => {});
    fetchWeather().then((w) => setMonsoonOverlay(w.monsoonMode)).catch(() => {});
  }, []);

  useEffect(() => {
    fetchIssues({ type, severity, wardId, status }).then(setIssues).catch(() => {});
  }, [type, severity, wardId, status]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Interactive Civic Infrastructure Map</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Showing {issues.length} complaint cluster(s). Filter by category, severity, ward, or status.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 text-xs font-semibold">
          <button
            onClick={() => setCluster((c) => !c)}
            className={`px-3 py-1.5 rounded-lg border flex items-center gap-1.5 ${
              cluster
                ? 'bg-blue-700 text-white border-blue-700'
                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700'
            }`}
          >
            <Layers className="h-3.5 w-3.5" /> Clustering {cluster ? 'ON' : 'OFF'}
          </button>
          <button
            onClick={() => setMonsoonOverlay((m) => !m)}
            className={`px-3 py-1.5 rounded-lg border flex items-center gap-1.5 ${
              monsoonOverlay
                ? 'bg-sky-600 text-white border-sky-600'
                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700'
            }`}
          >
            <CloudRain className="h-3.5 w-3.5" /> Rain Risk Overlay
          </button>
          <button
            onClick={() => setShowFacilities((f) => !f)}
            className={`px-3 py-1.5 rounded-lg border flex items-center gap-1.5 ${
              showFacilities
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" /> Critical Facilities
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center gap-3 text-xs">
        <span className="flex items-center gap-1 font-semibold text-slate-500">
          <Filter className="h-3.5 w-3.5" /> Filters:
        </span>
        <select
          value={type}
          onChange={(e) => setType(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
        >
          <option value="ALL" className="dark:bg-slate-900">All Categories</option>
          {ALL_ISSUE_TYPES.map((t) => (
            <option key={t} value={t} className="dark:bg-slate-900">{t}</option>
          ))}
        </select>

        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
        >
          <option value="ALL" className="dark:bg-slate-900">All Severities</option>
          {['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((s) => (
            <option key={s} value={s} className="dark:bg-slate-900">{s}</option>
          ))}
        </select>

        <select
          value={wardId}
          onChange={(e) => setWardId(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
        >
          <option value="ALL" className="dark:bg-slate-900">All Wards</option>
          {wards.map((w) => (
            <option key={w.ward.id} value={w.ward.id} className="dark:bg-slate-900">{w.ward.name}</option>
          ))}
        </select>

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
        >
          <option value="ALL" className="dark:bg-slate-900">All Statuses</option>
          {['REPORTED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'VERIFIED', 'REOPENED'].map((s) => (
            <option key={s} value={s} className="dark:bg-slate-900">{s.replace('_', ' ')}</option>
          ))}
        </select>
      </div>

      <MapComponent
        issues={issues}
        facilities={showFacilities ? facilities : []}
        height="520px"
        clusterEnabled={cluster}
        monsoonOverlay={monsoonOverlay}
      />

      {/* Quick Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
          Filtered Incidents ({issues.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 text-left">
              <tr>
                <th className="px-4 py-2.5">ID</th>
                <th className="px-4 py-2.5">Issue</th>
                <th className="px-4 py-2.5">Ward</th>
                <th className="px-4 py-2.5">Priority</th>
                <th className="px-4 py-2.5">Severity</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Reports</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {issues.map((i) => (
                <tr key={i.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5 font-mono font-semibold">
                    <Link to={`/issues/${i.id}`} className="text-blue-700 dark:text-sky-400 hover:underline">
                      {i.id}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold">{i.type}</div>
                    <div className="text-[11px] text-slate-500">{i.locationName}</div>
                  </td>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{i.wardName}</td>
                  <td className="px-4 py-2.5 font-bold font-mono">{i.priorityScore}/100</td>
                  <td className="px-4 py-2.5"><SeverityBadge severity={i.severity} /></td>
                  <td className="px-4 py-2.5"><StatusBadge status={i.status} /></td>
                  <td className="px-4 py-2.5 font-mono">{i.reports}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
