import React from 'react';
import { LucideIcon } from 'lucide-react';

interface KPICardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: LucideIcon;
  tone?: 'navy' | 'teal' | 'emerald' | 'amber' | 'red';
  badgeText?: string;
}

const TONE_MAP = {
  navy: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  teal: 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300',
  emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  red: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300',
};

export const KPICard: React.FC<KPICardProps> = ({
  title,
  value,
  subtitle,
  icon: Icon,
  tone = 'navy',
  badgeText,
}) => {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{title}</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight mt-0.5">{value}</p>
        </div>
        <div className={`p-2 rounded-lg shrink-0 ${TONE_MAP[tone]}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      {(subtitle || badgeText) && (
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
          {subtitle && <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{subtitle}</span>}
          {badgeText && (
            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${TONE_MAP[tone]}`}>
              {badgeText}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
