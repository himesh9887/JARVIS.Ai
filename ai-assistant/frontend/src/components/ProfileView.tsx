import { useState, type FormEvent } from 'react';
import { UserCircle2, Mail, Shield, Sparkles, CheckCircle2, Save, KeyRound } from 'lucide-react';
import { api } from '../services/api';
import type { User, UserProfile } from '../types';

export default function ProfileView({
  user,
  profile,
  onUpdated,
  onOpenMemory,
  onOpenSettings,
}: {
  user: User;
  profile: UserProfile;
  onUpdated: (user: User, profile: UserProfile) => void;
  onOpenMemory: () => void;
  onOpenSettings: () => void;
}) {
  const [displayName, setDisplayName] = useState(user.display_name || '');
  const [preferredLanguage, setPreferredLanguage] = useState(profile.preferred_language || 'hinglish');
  const [bio, setBio] = useState(profile.bio || '');
  const [customInstructions, setCustomInstructions] = useState(profile.custom_instructions || '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');

  const initial = (user.display_name || user.email || 'U').trim().charAt(0).toUpperCase();

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await api.updateProfile({
        display_name: displayName.trim() || user.display_name,
        preferred_language: preferredLanguage,
        bio,
        custom_instructions: customInstructions,
      });
      onUpdated(res.user, res.profile);
      setMsg('Profile updated successfully!');
    } catch (e: any) {
      setErr(e?.message || 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwMsg('');
    setPwErr('');
    if (newPassword.length < 8) {
      setPwErr('New password kam se kam 8 characters ka hona chahiye.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwErr('New password aur Confirm password match nahi kar rahe.');
      return;
    }
    setPwSaving(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwMsg('Password successfully updated!');
    } catch (e: any) {
      setPwErr(e?.message || 'Password update failed.');
    } finally {
      setPwSaving(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8">
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Profile Header Card */}
        <div className="rounded-3xl border border-zinc-800 bg-zinc-900/75 p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-cyan-400 to-indigo-500 text-zinc-950 font-bold text-2xl flex items-center justify-center shrink-0">
              {initial}
            </div>
            <div className="min-w-0">
              <h2 className="text-xl font-bold truncate">{user.display_name}</h2>
              <div className="text-xs text-zinc-400 flex items-center gap-1.5 truncate mt-0.5">
                <Mail className="w-3.5 h-3.5 shrink-0" /> {user.email}
              </div>
              <div className="flex items-center gap-2 mt-2 text-[10px] font-mono uppercase">
                <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 inline-flex items-center gap-1">
                  <Shield className="w-3 h-3" /> {user.role}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3" /> {user.plan}
                </span>
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={onOpenMemory} className="rounded-xl border border-zinc-700 hover:bg-zinc-800 px-3 py-2 text-xs font-medium">
              Memory
            </button>
            <button onClick={onOpenSettings} className="rounded-xl border border-zinc-700 hover:bg-zinc-800 px-3 py-2 text-xs font-medium">
              Voice &amp; Theme Settings
            </button>
          </div>
        </div>

        {/* Edit Profile Form */}
        <form onSubmit={handleSave} className="rounded-3xl border border-zinc-800 bg-zinc-900/75 p-6 space-y-4">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <UserCircle2 className="w-4 h-4 text-cyan-400" /> Personal Profile Details
          </h3>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Full Name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Email Address</label>
              <input
                type="email"
                disabled
                value={user.email}
                className="w-full rounded-xl bg-zinc-950/50 border border-zinc-800/70 px-3.5 py-2.5 text-sm text-zinc-500 cursor-not-allowed"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Preferred Language</label>
            <select
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500"
            >
              <option value="hinglish">Hinglish (Hindi + English Mix)</option>
              <option value="hi">Hindi (हिन्दी)</option>
              <option value="en">English</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">About Me / Bio</label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="e.g., BCA student, full-stack developer, I prefer friendly Hinglish replies..."
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500 resize-none"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Custom Instructions for JARVIS</label>
            <textarea
              rows={3}
              value={customInstructions}
              onChange={(e) => setCustomInstructions(e.target.value)}
              placeholder="e.g., Always call me Boss, keep answers crisp, use Hinglish..."
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500 resize-none"
            />
          </div>

          {msg && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs px-3.5 py-2.5 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" /> {msg}
            </div>
          )}
          {err && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs px-3.5 py-2.5">
              {err}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold px-5 py-2.5 text-sm transition disabled:opacity-60"
            >
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>

        {/* Account Login Info & Change Password */}
        <form onSubmit={handleChangePassword} className="rounded-3xl border border-zinc-800 bg-zinc-900/75 p-6 space-y-4">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-cyan-400" /> Account Login &amp; Change Password
          </h3>
          <div className="rounded-2xl bg-zinc-950 border border-zinc-800 p-3.5 text-xs space-y-1">
            <div><span className="text-zinc-400">Logged-in Email:</span> <span className="font-mono text-cyan-300">{user.email}</span></div>
            <div><span className="text-zinc-400">Password Status:</span> <span className="text-emerald-300">Encrypted (Protected) — neeche naya password set kar sakte hain</span></div>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Current Password</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">New Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 chars"
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Confirm New Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm outline-none focus:border-cyan-500"
              />
            </div>
          </div>
          {pwMsg && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs px-3.5 py-2.5 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" /> {pwMsg}
            </div>
          )}
          {pwErr && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs px-3.5 py-2.5">
              {pwErr}
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={pwSaving}
              className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 font-semibold px-5 py-2.5 text-sm transition disabled:opacity-60"
            >
              <KeyRound className="w-4 h-4" /> {pwSaving ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
