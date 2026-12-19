import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HardHat, LayoutDashboard, LogIn, ShieldCheck, UserCheck, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const LoginPage: React.FC = () => {
  const { login, register } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('authority@civicsense.demo');
  const [password, setPassword] = useState('demo123');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const user =
        mode === 'login' ? await login(email, password) : await register(name, email, password, 'W-112');
      if (user.role === 'AUTHORITY') navigate('/dashboard');
      else if (user.role === 'CONTRACTOR') navigate('/contractor');
      else navigate('/citizen');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const quickLogin = async (targetEmail: string, targetRolePath: string) => {
    setError(null);
    setLoading(true);
    try {
      await login(targetEmail, 'demo123');
      navigate(targetRolePath);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto py-8 grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
      {/* Left: Auth Form */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            {mode === 'login' ? 'Sign In to CivicSense' : 'Create Citizen Account'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Role-based access control is enforced on the Express backend with signed session tokens.
          </p>
        </div>

        <div className="flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`flex-1 py-1.5 rounded-md transition-colors ${
              mode === 'login' ? 'bg-white dark:bg-slate-900 shadow-sm text-blue-700 dark:text-sky-400' : 'text-slate-500'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setMode('register')}
            className={`flex-1 py-1.5 rounded-md transition-colors ${
              mode === 'register' ? 'bg-white dark:bg-slate-900 shadow-sm text-blue-700 dark:text-sky-400' : 'text-slate-500'
            }`}
          >
            Register Citizen
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Rohan Sharma"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">Email Address</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2"
          >
            {mode === 'login' ? <LogIn className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
            {loading ? 'Signing in...' : mode === 'login' ? 'Sign In' : 'Create Citizen Account'}
          </button>
        </form>
      </div>

      {/* Right: Demo Role Quick Switch */}
      <div className="bg-slate-900 text-slate-100 rounded-2xl p-6 border border-slate-800 space-y-4">
        <div className="flex items-center gap-2 text-teal-400 text-xs font-bold uppercase tracking-wider">
          <ShieldCheck className="h-4 w-4" /> Hackathon Demo Accounts
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          Use these pre-seeded demo accounts (password: <code className="text-teal-300">demo123</code>) to test full
          role-based permissions from reporting to verification:
        </p>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => quickLogin('authority@civicsense.demo', '/dashboard')}
            className="w-full text-left p-3.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 hover:border-blue-500 transition-all flex items-start gap-3"
          >
            <LayoutDashboard className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-white">Municipal Authority Officer</p>
              <p className="text-[11px] font-mono text-teal-300">authority@civicsense.demo</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Assign contractors, toggle Monsoon Mode, approve/reopen repairs, query AI Copilot.
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => quickLogin('contractor@civicsense.demo', '/contractor')}
            className="w-full text-left p-3.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 hover:border-amber-500 transition-all flex items-start gap-3"
          >
            <HardHat className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-white">Contractor (Apex InfraWorks)</p>
              <p className="text-[11px] font-mono text-teal-300">contractor@civicsense.demo</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Manage assigned work orders, update status, upload completion photos.
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => quickLogin('citizen@civicsense.demo', '/citizen')}
            className="w-full text-left p-3.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 hover:border-emerald-500 transition-all flex items-start gap-3"
          >
            <UserCheck className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-white">Citizen (Aarav Nair)</p>
              <p className="text-[11px] font-mono text-teal-300">citizen@civicsense.demo</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Submit reports, track status, earn civic credit points, reopen unresolved repairs.
              </p>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};
