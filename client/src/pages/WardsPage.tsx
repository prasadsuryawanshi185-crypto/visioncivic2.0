import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity } from 'lucide-react';
import { WardHealthSummary } from '../types';
import { fetchWards } from '../services/api';

export const WardsPage: React.FC = () => {
  const [wards, setWards] = useState<WardHealthSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');

  useEffect(() => {
    fetchWards().then((data) => {
      setWards(data);
      if (data[0]) setSelectedId(data[0].ward.id);
    });
  }, []);

  const selected = wards.find((w) => w.ward.id === selectedId) || wards[0];

  const chartData = [...wards]
    .sort((a, b) => a.rank - b.rank)
    .map((w) => ({
      name: `W-${w.ward.number}`,
      healthScore: w.healthScore,
      riskScore: w.riskScore,
    }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Activity className="h-6 w-6 text-teal-600" /> Ward-Wise Infrastructure Health Scores
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Consistent 0–100 score computed dynamically from complaint density, critical unresolved issues, repeat
          failures, rainfall exposure, and resolution performance.
        </p>
      </div>

      {/* Comparison Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
          <h2 className="font-bold text-sm mb-3">Ward Health vs Prototype Risk Score</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="healthScore" name="Health Score" fill="#0d9488" radius={[4, 4, 0, 0]} />
                <Bar dataKey="riskScore" name="Risk Score" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-sm">
              Historical Health Trend — {selected?.ward.name || ''}
            </h2>
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="text-xs border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 bg-transparent"
            >
              {wards.map((w) => (
                <option key={w.ward.id} value={w.ward.id} className="dark:bg-slate-900">
                  {w.ward.name}
                </option>
              ))}
            </select>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={selected?.ward.historicalTrend || []}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="healthScore"
                  name="Health Score"
                  stroke="#0f4c81"
                  strokeWidth={2.5}
                  dot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Ward Ranking Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
          Ward Ranking & Breakdown (Most Vulnerable First)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Rank</th>
                <th className="px-4 py-2.5">Ward</th>
                <th className="px-4 py-2.5">Health</th>
                <th className="px-4 py-2.5">Category</th>
                <th className="px-4 py-2.5">Critical Open</th>
                <th className="px-4 py-2.5">Pending / Active</th>
                <th className="px-4 py-2.5">Resolved</th>
                <th className="px-4 py-2.5">Repeat Fails</th>
                <th className="px-4 py-2.5">Major Problems</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {wards.map((w) => (
                <tr
                  key={w.ward.id}
                  onClick={() => setSelectedId(w.ward.id)}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                >
                  <td className="px-4 py-3 font-mono font-bold">#{w.rank}</td>
                  <td className="px-4 py-3">
                    <div className="font-bold">{w.ward.name}</div>
                    <div className="text-[11px] text-slate-500">{w.ward.zone}</div>
                  </td>
                  <td className="px-4 py-3 font-mono font-extrabold text-sm">
                    <span
                      className={
                        w.healthScore < 45
                          ? 'text-red-600'
                          : w.healthScore < 65
                          ? 'text-amber-600'
                          : 'text-emerald-600'
                      }
                    >
                      {w.healthScore}/100
                    </span>
                  </td>
                  <td className="px-4 py-3 font-semibold">{w.healthCategory}</td>
                  <td className="px-4 py-3 font-mono text-red-600 font-bold">{w.criticalUnresolved}</td>
                  <td className="px-4 py-3 font-mono">
                    {w.pendingCount} / {w.inProgressCount}
                  </td>
                  <td className="px-4 py-3 font-mono text-emerald-600 font-bold">{w.resolvedCount}</td>
                  <td className="px-4 py-3 font-mono">{w.repeatFailures}</td>
                  <td className="px-4 py-3 text-[11px] text-slate-600 dark:text-slate-300">
                    {w.majorProblems.length > 0 ? w.majorProblems.join(', ') : 'None open'}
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
