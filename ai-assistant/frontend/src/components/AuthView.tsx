import { useState, type FormEvent } from 'react';
import { Sparkles, Loader2 } from 'lucide-react';
import { api } from '../services/api';
import type { User } from '../types';

export default function AuthView({
  onAuth,
  forceSuperAdmin = false,
  onBackToUser,
}: {
  onAuth: (user: User, isSuperAdminPortal?: boolean) => void;
  forceSuperAdmin?: boolean;
  onBackToUser?: () => void;
}) {
  const [mode, setMode] = useState<'login' | 'register' | 'superadmin'>(() =>
    forceSuperAdmin ||
    (typeof window !== 'undefined' &&
      (window.location.hash === '#superadmin' || /\/superadmin\/?$/i.test(window.location.pathname)))
      ? 'superadmin'
      : 'register'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'superadmin') {
        const res = await api.superAdminLogin(email, password);
        onAuth(res.user, true);
      } else {
        const res = mode === 'register'
          ? await api.register(email, password, displayName)
          : await api.login(email, password);
        onAuth(res.user, false);
      }
    } catch (err: any) {
      setError(err?.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-zinc-950 text-zinc-100 p-4">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/80 backdrop-blur p-8 shadow-2xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-500 flex items-center justify-center text-zinc-950">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">AURA AI</h1>
            <p className="text-xs text-zinc-400">Multi-Provider Intelligent Assistant Platform</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-950 border border-zinc-800 mb-6">
          <button
            type="button"
            onClick={() => { setMode('register'); setError(''); }}
            className={`py-2 text-sm font-medium rounded-lg transition ${mode === 'register' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={() => { setMode('login'); setError(''); }}
            className={`py-2 text-sm font-medium rounded-lg transition ${mode === 'login' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
          >
            Sign In
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">Full Name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Himesh Rajput"
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              {mode === 'login' ? 'Email Address or Full Name' : 'Email Address'}
            </label>
            <input
              type={mode === 'login' ? 'text' : 'email'}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={mode === 'login' ? 'you@example.com or Himesh Rajput' : 'you@example.com'}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">Password (min 8 characters)</label>
            <input
              type="password"
              required
              minLength={mode === 'register' ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs px-3.5 py-2.5">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold py-2.5 text-sm transition disabled:opacity-60"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === 'superadmin' ? 'Sign In to Super Admin' : mode === 'register' ? 'Create Account' : 'Sign In'}
          </button>
        </form>

        <div className="mt-5 flex items-center justify-between text-[11px] text-zinc-500">
          <span>Persistent secure session</span>
          {mode === 'superadmin' ? (
            <button
              type="button"
              onClick={() => {
                if (onBackToUser) { onBackToUser(); return; }
                setMode('login');
                setError('');
                window.history.replaceState(null, '', '/');
              }}
              className="text-cyan-400 hover:underline"
            >
              ← User Login
            </button>
          ) : (
            <button type="button" onClick={() => { setMode('superadmin'); setError(''); window.location.hash = '#superadmin'; }} className="text-zinc-400 hover:text-cyan-300">
              Super Admin Portal →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
