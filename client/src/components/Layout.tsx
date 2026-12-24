import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Award,
  BarChart3,
  Bell,
  Bot,
  Clock,
  CloudRain,
  Eye,
  FilePlus2,
  GitBranch,
  GitMerge,
  HardHat,
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  Map,
  Menu,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Sun,
  UserCheck,
  X,
  Globe,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { LangCode, useLanguage } from '../context/LanguageContext';
import { fetchNotifications, fetchWeather, markNotificationRead } from '../services/api';
import { NotificationItem, WeatherState } from '../types';

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { lang, setLang, t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [weather, setWeather] = useState<WeatherState | null>(null);
  const [serverWaking, setServerWaking] = useState(false);

  useEffect(() => {
    let settled = false;
    const wakeTimer = setTimeout(() => {
      if (!settled) setServerWaking(true);
    }, 2500);
    fetchWeather()
      .then(setWeather)
      .catch(() => {})
      .finally(() => {
        settled = true;
        clearTimeout(wakeTimer);
        setServerWaking(false);
      });
    fetchNotifications().then(setNotifications).catch(() => {});
    return () => clearTimeout(wakeTimer);
  }, [location.pathname, user?.id]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const navGroups: Array<{
    label: string;
    items: Array<{
      to: string;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: string;
      alert?: boolean;
    }>;
  }> = [
    {
      label: t('groupCore'),
      items: [
        { to: '/', label: t('navOverview'), icon: Home },
        { to: '/report', label: t('navReport'), icon: FilePlus2 },
        { to: '/map', label: t('navMap'), icon: Map },
        { to: '/public', label: t('navPublic'), icon: Eye },
      ],
    },
    {
      label: t('groupRoles'),
      items: [
        { to: '/dashboard', label: t('navAuthority'), icon: LayoutDashboard, badge: 'Auth' },
        { to: '/citizen', label: t('navCitizen'), icon: UserCheck },
        { to: '/contractor', label: t('navContractor'), icon: HardHat },
      ],
    },
    {
      label: t('groupIntel'),
      items: [
        { to: '/intelligence', label: t('navPredict'), icon: GitBranch },
        { to: '/monsoon', label: t('navMonsoon'), icon: CloudRain, alert: weather?.monsoonMode },
        { to: '/wards', label: t('navWards'), icon: Activity },
        { to: '/emergency', label: t('navEmergency'), icon: ShieldAlert },
        { to: '/copilot', label: t('navCopilot'), icon: Bot },
      ],
    },
    {
      label: 'Accountability Engine',
      items: [
        { to: '/sla', label: 'SLA & Escalation', icon: Clock },
        { to: '/master-incidents', label: 'Master Incidents', icon: GitMerge },
        { to: '/contractor-performance', label: 'Contractor Scores', icon: Award },
        { to: '/verification-center', label: 'Verification Center', icon: ShieldCheck },
        { to: '/impact-analytics', label: 'Impact Analytics', icon: BarChart3 },
      ],
    },
  ];

  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  const handleMarkRead = async (id: string) => {
    if (user) {
      await markNotificationRead(id).catch(() => {});
    }
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 shrink-0 bg-[#E8F5F0] text-[#334D46] flex flex-col border-r border-[#C8DED6] transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between bg-[#DCEFEA] border-b border-[#C8DED6]">
          <Link to="/" className="flex items-center gap-2.5" onClick={() => setSidebarOpen(false)}>
            <div className="h-9 w-9 rounded-lg bg-[#0D9488] flex items-center justify-center font-black text-white text-sm shadow-sm">
              CS
            </div>
            <div>
              <div className="font-extrabold text-[#172B2A] text-base tracking-tight leading-none">
                CivicSense
              </div>
              <div className="text-[10px] text-[#0D9488] font-semibold tracking-wide mt-0.5">
                {t('brandSub')}
              </div>
            </div>
          </Link>
          <button
            className="lg:hidden p-1 rounded-md text-[#52766B] hover:text-[#172B2A] hover:bg-[#D5EBE2]"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {navGroups.map((group) => (
            <div key={group.label}>
              <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#718B81]">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.to);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setSidebarOpen(false)}
                      className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                        active
                          ? 'bg-[#0D9488] text-white shadow-sm'
                          : 'text-[#334D46] hover:bg-[#D5EBE2] hover:text-[#172B2A]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-[#52766B]'}`} />
                        <span>{item.label}</span>
                      </span>
                      {item.alert && (
                        <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-red-600 text-white">
                          LIVE
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 bg-[#E8F5F0] border-t border-[#C8DED6] text-[11px] text-[#334D46] space-y-2.5">
          <div className="bg-[#DCEFEA] border border-[#C8DED6] rounded-lg p-2.5 leading-snug">
            <span className="font-semibold text-[#0D9488] block mb-0.5">Demo Mode Transparency</span>
            Seeded Bengaluru data is labelled clearly across views. Live Gemini AI activates automatically when{' '}
            <code className="text-[#172B2A] bg-[#E8F5F0] px-1 rounded">GEMINI_API_KEY</code> is configured.
          </div>
          {user ? (
            <div className="flex items-center justify-between gap-2 px-1 py-0.5 bg-[#E8F5F0]">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#172B2A] truncate">{user.name}</p>
                <p className="text-[10px] text-[#0D9488] font-mono font-semibold">{user.role}</p>
              </div>
              <button
                onClick={() => {
                  logout();
                  navigate('/');
                }}
                className="p-1.5 rounded-lg text-[#52766B] hover:bg-[#D5EBE2] hover:text-[#172B2A] transition-colors"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              className="w-full py-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
            >
              <LogIn className="h-3.5 w-3.5" /> {t('switchRole')}
            </Link>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              className="lg:hidden p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {t('headerTitle')}
              </span>
              <span>·</span>
              <Link
                to="/monsoon"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                  weather?.monsoonMode
                    ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800'
                    : 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'
                }`}
              >
                <CloudRain className="h-3 w-3" />
                {weather?.monsoonMode
                  ? `Monsoon Mode ON (${weather.rainfallMmPerHour} mm/hr demo)`
                  : `Weather: ${weather?.scenario.replace('_', ' ') || 'Demo'}`}
              </Link>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Language selector structure */}
            <div className="hidden md:flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs">
              <Globe className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={lang}
                onChange={(e) => setLang(e.target.value as LangCode)}
                aria-label="Navigation language (sidebar and header)"
                title="Translates sidebar navigation & header labels"
                className="bg-transparent text-xs font-medium outline-none cursor-pointer"
              >
                <option value="EN" className="dark:bg-slate-900">English</option>
                <option value="HI" className="dark:bg-slate-900">हिन्दी</option>
                <option value="KN" className="dark:bg-slate-900">ಕನ್ನಡ</option>
              </select>
            </div>

            {/* Theme toggle */}
            <button
              onClick={toggleTheme}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Toggle light/dark mode"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-600" />}
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                onClick={() => setNotifOpen((o) => !o)}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 relative"
                title="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 min-w-[16px] px-1 rounded-full bg-red-600 text-white text-[9px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-50 overflow-hidden">
                  <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-bold">Notifications</span>
                    <button onClick={() => setNotifOpen(false)} className="text-slate-400 hover:text-slate-600">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <p className="p-4 text-xs text-slate-500 text-center">No notifications.</p>
                    ) : (
                      notifications.slice(0, 8).map((n) => (
                        <button
                          key={n.id}
                          onClick={() => {
                            handleMarkRead(n.id);
                            setNotifOpen(false);
                            if (n.issueId) navigate(`/issues/${n.issueId}`);
                          }}
                          className={`w-full text-left px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors ${
                            n.read ? 'opacity-70' : 'bg-blue-50/40 dark:bg-blue-950/20'
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">{n.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                            {n.message}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {user ? (
              <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#E8F5F0] text-[#0D9488] border border-[#C8DED6] dark:bg-[#172B2A] dark:text-[#43D6C2] dark:border-[#24403D]">
                {user.role}
              </span>
            ) : (
              <Link
                to="/login"
                className="px-3 py-1.5 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold transition-colors"
              >
                {t('signIn')}
              </Link>
            )}
          </div>
        </header>

        {/* Cold-Start Server Notice */}
        {serverWaking && (
          <div className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 px-4 lg:px-6 py-2 text-xs font-medium">
            Waking up backend server — first request after idle may take up to 30 seconds...
          </div>
        )}

        {/* Global Monsoon Banner */}
        {weather?.monsoonMode && (
          <div className="bg-red-600 text-white px-4 lg:px-6 py-2 text-xs font-medium flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CloudRain className="h-4 w-4 shrink-0" />
              <strong>MONSOON / DISASTER MODE ACTIVE (Demo Scenario):</strong> {weather.rainfallMmPerHour} mm/hr rainfall — Priority scores for drainage, waterlogging, and road hazards elevated.
            </span>
            <Link to="/monsoon" className="underline font-bold">
              Open Monsoon Command →
            </Link>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
};
