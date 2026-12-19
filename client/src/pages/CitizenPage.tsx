import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, Bell, Camera, MapPin, UserCheck } from 'lucide-react';
import { Issue, NotificationItem } from '../types';
import { fetchIssues, fetchNotifications } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { SeverityBadge, StatusBadge } from '../components/StatusBadge';
import { MapComponent } from '../components/MapComponent';

export const CitizenPage: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [myIssues, setMyIssues] = useState<Issue[]>([]);
  const [nearby, setNearby] = useState<Issue[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  useEffect(() => {
    refreshUser().catch(() => {});
    fetchIssues().then(setNearby).catch(() => {});
    fetchNotifications().then(setNotifications).catch(() => {});
    if (user) {
      fetchIssues({ mine: true }).then(setMyIssues).catch(() => {});
    }
  }, [user?.id]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <UserCheck className="h-6 w-6 text-emerald-600" /> Citizen Portal
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Track your submitted civic reports, explore nearby issues, and earn Civic Credit Points when repairs are verified.
          </p>
        </div>

        <Link
          to="/report"
          className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-bold flex items-center gap-2"
        >
          <Camera className="h-4 w-4" /> Report New Issue
        </Link>
      </div>

      {user ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-500">Signed in as</p>
            <p className="text-lg font-bold mt-0.5">{user.name}</p>
            <p className="text-xs text-slate-500 font-mono">{user.role}</p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500">Civic Credit Points</p>
              <p className="text-2xl font-black text-emerald-600">{user.civicPoints}</p>
              <p className="text-[11px] text-slate-500">+15 report · +50 verified repair</p>
            </div>
            <Award className="h-8 w-8 text-emerald-500" />
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-500">My Tracked Complaints</p>
            <p className="text-2xl font-black text-blue-700 dark:text-sky-400">{myIssues.length}</p>
            <p className="text-[11px] text-slate-500">Linked & original reports</p>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs flex flex-wrap items-center justify-between gap-2">
          <span>Sign in as a citizen (<code>citizen@civicsense.demo</code> / <code>demo123</code>) to track personal reports and civic points.</span>
          <Link to="/login" className="font-bold underline">Sign In →</Link>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* My Complaints */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm">
          <h2 className="font-bold text-sm">My Submitted Reports</h2>
          {!user ? (
            <p className="text-xs text-slate-500">Sign in to view your complaint history.</p>
          ) : myIssues.length === 0 ? (
            <p className="text-xs text-slate-500">You haven’t submitted any reports yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {myIssues.map((i) => (
                <Link
                  key={i.id}
                  to={`/issues/${i.id}`}
                  className="py-3 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-lg text-xs"
                >
                  <div>
                    <div className="font-bold">{i.id} · {i.type}</div>
                    <div className="text-slate-500">{i.locationName}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <SeverityBadge severity={i.severity} />
                    <StatusBadge status={i.status} />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Notifications */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-sm">
          <h2 className="font-bold text-sm flex items-center gap-1.5">
            <Bell className="h-4 w-4 text-blue-600" /> Recent Status Updates
          </h2>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {notifications.slice(0, 6).map((n) => (
              <div key={n.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                <div className="font-bold">{n.title}</div>
                <p className="text-slate-500 mt-0.5">{n.message}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Nearby Issues Map */}
      <div className="space-y-2.5">
        <h2 className="font-bold text-sm flex items-center gap-1.5">
          <MapPin className="h-4 w-4 text-teal-600" /> Nearby Public Civic Issues
        </h2>
        <MapComponent issues={nearby} height="380px" clusterEnabled />
      </div>
    </div>
  );
};
