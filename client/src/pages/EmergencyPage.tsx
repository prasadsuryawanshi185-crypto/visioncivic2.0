import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Building2, Info, ShieldAlert } from 'lucide-react';
import { CriticalFacility, EmergencyObstructionAlert, Issue } from '../types';
import { fetchEmergencyRoutes, fetchIssues } from '../services/api';
import { MapComponent } from '../components/MapComponent';
import { SeverityBadge, StatusBadge } from '../components/StatusBadge';

export const EmergencyPage: React.FC = () => {
  const [facilities, setFacilities] = useState<CriticalFacility[]>([]);
  const [alerts, setAlerts] = useState<EmergencyObstructionAlert[]>([]);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [note, setNote] = useState('');

  useEffect(() => {
    Promise.all([fetchEmergencyRoutes(), fetchIssues()]).then(([emr, all]) => {
      setFacilities(emr.facilities);
      setAlerts(emr.alerts);
      setNote(emr.note);
      const alertIssueIds = new Set(emr.alerts.map((a) => a.issueId));
      setIssues(all.filter((i) => alertIssueIds.has(i.id)));
    });
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <ShieldAlert className="h-6 w-6 text-rose-600" /> Emergency Route Protection
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Identifies high-severity infrastructure obstructions within 650m of hospitals, fire stations, schools, and
          emergency hubs.
        </p>
      </div>

      <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs flex items-start gap-2">
        <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
        <span>
          <strong>Alternate Turn-by-Turn Routing: Unavailable.</strong> {note} This module issues straight-line
          Haversine obstruction warnings only and does not invent alternate paths or travel times.
        </span>
      </div>

      <MapComponent issues={issues} facilities={facilities} height="430px" />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {alerts.length === 0 ? (
          <div className="p-6 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-sm">
            No high-severity obstructions currently within 650m of monitored critical facilities.
          </div>
        ) : (
          alerts.map((a) => (
            <div
              key={a.id}
              className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/60 rounded-2xl p-4 shadow-sm space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-rose-700 dark:text-rose-400">
                    <Building2 className="h-3 w-3" /> {a.facilityType.replace('_', ' ')} · {a.distanceMeters}m away
                  </span>
                  <h3 className="font-bold text-sm mt-0.5">{a.facilityName}</h3>
                </div>
                <SeverityBadge severity={a.issueSeverity} />
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between gap-2">
                <div>
                  <Link to={`/issues/${a.issueId}`} className="font-bold text-blue-700 dark:text-sky-400 hover:underline">
                    {a.issueId} · {a.issueType}
                  </Link>
                  <p className="text-[11px] text-slate-500">{a.locationName}</p>
                </div>
                <StatusBadge status={a.issueStatus} />
              </div>

              <p className="text-xs text-slate-700 dark:text-slate-300 flex items-start gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>{a.potentialImpact}</span>
              </p>
              <p className="text-xs font-medium text-teal-700 dark:text-teal-300">
                Action: {a.recommendedAction}
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
