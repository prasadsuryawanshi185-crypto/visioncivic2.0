import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Bot,
  Camera,
  CheckCircle2,
  CloudRain,
  Eye,
  GitBranch,
  HardHat,
  Layers,
  LayoutDashboard,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserCheck,
  Zap,
} from 'lucide-react';
import { fetchDashboardStats } from '../services/api';
import { DashboardStats } from '../types';

const WORKFLOW_STEPS = [
  'REPORT',
  'DETECT',
  'PRIORITIZE',
  'PREDICT',
  'ASSIGN',
  'REPAIR',
  'VERIFY',
];

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const [stats, setStats] = useState<DashboardStats | null>(null);

  useEffect(() => {
    fetchDashboardStats().then(setStats).catch(() => {});
  }, []);

  const innovations = [
    {
      icon: Zap,
      title: 'Dynamic Public Impact Prioritization',
      desc: '0–100 transparent score combining severity, affected commuters, hospital/school proximity, complaint density, rainfall risk, and unresolved duration.',
      to: '/dashboard',
    },
    {
      icon: TrendingUp,
      title: 'Predictive Infrastructure Failure Engine',
      desc: 'Prototype risk scores flagging wards likely to face repeat potholes or waterlogging before the next storm using historical repair records.',
      to: '/intelligence',
    },
    {
      icon: GitBranch,
      title: 'Root-Cause & Dependency Mapping',
      desc: 'Visual graphs linking drainage blockage → waterlogging → potholes → traffic disruption, distinguishing verified records from suspected hypotheses.',
      to: '/intelligence',
    },
    {
      icon: CloudRain,
      title: 'Monsoon & Disaster Mode',
      desc: 'One-click emergency view surfacing waterlogged underpasses, vulnerable wards, and dynamically elevating weather-sensitive priority scores.',
      to: '/monsoon',
    },
    {
      icon: ShieldCheck,
      title: 'AI Before/After Repair Verification',
      desc: 'Contractors upload completion photos, AI runs an advisory comparison, and human municipal officers approve or reopen before closing.',
      to: '/issues/CIV-331',
    },
    {
      icon: Bot,
      title: 'Data-Grounded AI Copilot',
      desc: 'Ask municipal questions in natural language—answers come strictly from live database statistics without hallucinated numbers.',
      to: '/copilot',
    },
  ];

  return (
    <div className="space-y-8 pb-8">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-2xl bg-[#172B2A] text-white p-6 sm:p-10 border border-[#24403D] shadow-lg">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-[#0D9488]/20 blur-3xl"
        />
        <div className="max-w-3xl space-y-5 relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0D9488]/20 border border-[#0D9488]/50 text-[#DCEFEA] text-xs font-semibold">
            <Sparkles className="h-3.5 w-3.5 text-[#43D6C2] shrink-0" />
            Smart Civic Infrastructure Monitoring & Predictive Management
          </div>

          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-tight text-white">
            From Reactive Complaints to{' '}
            <span className="text-[#43D6C2]">Predictive, Accountable Governance.</span>
          </h1>

          <p className="text-sm sm:text-base text-[#DCEFEA] leading-relaxed max-w-2xl">
            <strong className="text-white">CivicSense</strong> transforms municipal infrastructure management by connecting citizen photo reports,
            AI defect detection, public-impact prioritization, duplicate & repeat-failure clustering, monsoon readiness,
            and human-verified repair accountability in one cohesive platform.
          </p>

          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to="/report"
              className="px-5 py-2.5 rounded-xl bg-[#0D9488] hover:bg-[#0F766E] text-white font-semibold text-sm flex items-center gap-2 shadow-sm transition-colors"
            >
              <Camera className="h-4 w-4" /> Report an Issue
            </Link>
            <Link
              to="/dashboard"
              className="px-5 py-2.5 rounded-xl bg-[#DCEFEA] hover:bg-[#E8F5F0] text-[#172B2A] font-semibold text-sm flex items-center gap-2 transition-colors"
            >
              <LayoutDashboard className="h-4 w-4" /> Municipal Command Center
            </Link>
            <Link
              to="/public"
              className="px-5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white border border-[#C8DED6]/45 font-semibold text-sm flex items-center gap-2 transition-colors"
            >
              <Eye className="h-4 w-4" /> Public Dashboard
            </Link>
          </div>
        </div>

        {/* Workflow Strip */}
        <div className="relative z-10 mt-8 pt-6 border-t border-[#C8DED6]/20">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#DCEFEA]/80 mb-3">
            End-to-End CivicSense Lifecycle
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {WORKFLOW_STEPS.map((step, i) => (
              <React.Fragment key={step}>
                <span className="px-3 py-1.5 rounded-lg bg-[#DCEFEA] border border-[#C8DED6] text-xs font-bold tracking-wide text-[#0D9488] shadow-sm">
                  {step}
                </span>
                {i < WORKFLOW_STEPS.length - 1 && (
                  <ArrowRight className="h-3.5 w-3.5 text-[#43D6C2] shrink-0" />
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      </section>

      {/* Live Metrics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Active Incidents (Live DB)</p>
          <p className="text-2xl font-bold mt-1">{stats?.totalIncidents ?? '—'}</p>
          <p className="text-[11px] text-slate-500 mt-1">
            Clustered from {stats?.totalCitizenReports ?? '—'} citizen reports
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">City Health Index</p>
          <p className="text-2xl font-bold mt-1 text-[#0D9488] dark:text-[#43D6C2]">
            {stats ? `${stats.infrastructureHealth.overall}/100` : '—'}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Across 8 monitored demo wards</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Repeat-Failure Alerts</p>
          <p className="text-2xl font-bold mt-1 text-amber-600 dark:text-amber-400">
            {stats?.repeatFailuresCount ?? '—'}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">Matched against prior repair records</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Human-Verified Repairs</p>
          <p className="text-2xl font-bold mt-1 text-emerald-600 dark:text-emerald-400">
            {stats?.verifiedIssues ?? '—'}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">AI advisory + officer sign-off</p>
        </div>
      </section>

      {/* Flagship Scenario Callout */}
      <section className="bg-[#E8F5F0] dark:bg-[#172B2A] border border-[#C8DED6] dark:border-[#24403D] rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#0D9488] dark:text-[#43D6C2]">
            Featured End-to-End Demo Scenario
          </span>
          <h2 className="text-lg font-bold text-[#172B2A] dark:text-white">
            CIV-1042: Critical Pothole Near City General Hospital (MG Road, Ward 112)
          </h2>
          <p className="text-xs text-[#334D46] dark:text-[#DCEFEA] max-w-2xl">
            Walk through the complete lifecycle: 4 clustered citizen reports, hospital proximity priority score,
            2 prior failed patch records, suspected drainage root cause (CIV-1043), contractor assignment, before/after
            photo comparison, and mandatory human verification.
          </p>
        </div>
        <button
          onClick={() => navigate('/issues/CIV-1042')}
          className="px-4 py-2.5 rounded-xl bg-[#0D9488] hover:bg-[#0F766E] text-white font-semibold text-xs flex items-center gap-2 shrink-0 transition-colors"
        >
          Inspect CIV-1042 <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </section>

      {/* Innovations Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">Signature Innovations</h2>
          <span className="text-xs text-slate-500">Demo dataset clearly labelled</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {innovations.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.title}
                to={item.to}
                className="group bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#0D9488] rounded-xl p-5 shadow-sm transition-all space-y-2.5"
              >
                <div className="h-10 w-10 rounded-lg bg-[#E8F5F0] dark:bg-[#172B2A] text-[#0D9488] dark:text-[#43D6C2] flex items-center justify-center">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white group-hover:text-[#0D9488] dark:group-hover:text-[#43D6C2]">
                  {item.title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{item.desc}</p>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Role Dashboards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { title: 'Citizen Portal', icon: UserCheck, desc: 'Report issues, track lifecycle, earn civic credit points.', to: '/citizen' },
          { title: 'Authority Dashboard', icon: Layers, desc: 'Command center, priority queue, verification, copilot.', to: '/dashboard' },
          { title: 'Contractor Ops', icon: HardHat, desc: 'Assigned work orders, progress updates, completion photos.', to: '/contractor' },
          { title: 'Public Transparency', icon: Activity, desc: 'Open city stats, ward health, budgets, zero citizen PII.', to: '/public' },
        ].map((r) => {
          const Icon = r.icon;
          return (
            <Link
              key={r.title}
              to={r.to}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#0D9488] rounded-xl p-4 flex flex-col justify-between gap-3 transition-colors"
            >
              <div className="space-y-1.5">
                <Icon className="h-5 w-5 text-[#0D9488] dark:text-[#43D6C2]" />
                <h3 className="font-bold text-sm">{r.title}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">{r.desc}</p>
              </div>
              <span className="text-xs font-semibold text-[#0D9488] dark:text-[#43D6C2] flex items-center gap-1">
                Open <ArrowRight className="h-3 w-3" />
              </span>
            </Link>
          );
        })}
      </section>

      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
        Built on the existing CivicAI React + TypeScript + Vite + Express + Leaflet + Recharts + Gemini stack, extended
        with persistent storage, real RBAC auth, dynamic geospatial intelligence, and transparent fallback labelling.
      </div>
    </div>
  );
};
