import { useEffect, useState } from 'react';
import { Shield, Users, Cpu, Wrench, Activity, RefreshCw, Download, Plus, Trash2, Database, Settings, Lock } from 'lucide-react';
import { api } from '../services/api';
import ChartRenderer from './ChartRenderer';

type AdminTab = 'overview' | 'users' | 'models' | 'plans' | 'tools' | 'knowledge' | 'security' | 'settings';

export default function AdminView() {
  const [stats, setStats] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [userQ, setUserQ] = useState('');
  const [providers, setProviders] = useState<any[]>([]);
  const [models, setModels] = useState<any[]>([]);
  const [tools, setTools] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [knowledge, setKnowledge] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [settings, setSettings] = useState<any[]>([]);
  const [envStatus, setEnvStatus] = useState<Array<{ key: string; configured: boolean }>>([]);
  const [tab, setTab] = useState<AdminTab>('overview');
  const [error, setError] = useState('');

  const [newModel, setNewModel] = useState({ provider_id: 'openrouter', model_name: '', display_name: '', tier: 'free' });
  const [newKb, setNewKb] = useState({ title: '', category: 'general', content: '' });
  const [brandInput, setBrandInput] = useState('');
  const [newUser, setNewUser] = useState({ display_name: '', email: '', password: '', role: 'user' as 'user' | 'admin' });
  const [userMsg, setUserMsg] = useState('');

  async function loadAll() {
    setError('');
    try {
      const [s, u, p, t, pl, kb, ses, l, cfg] = await Promise.all([
        api.adminStats(),
        api.adminUsers(userQ),
        api.adminProviders(),
        api.adminTools(),
        api.adminPlans(),
        api.adminKnowledge(),
        api.adminSessions(),
        api.adminAuditLogs(),
        api.adminSettings(),
      ]);
      setStats(s.stats);
      setUsers(u.users);
      setProviders(p.providers);
      setModels(p.models);
      setTools(t.tools);
      setPlans(pl.plans);
      setKnowledge(kb.items);
      setSessions(ses.sessions);
      setLogs(l.logs);
      setSettings(cfg.settings);
      setEnvStatus(cfg.envStatus);
      const brand = cfg.settings.find((x: any) => x.key === 'brand_name');
      if (brand) setBrandInput(brand.value);
    } catch (err: any) {
      setError(err?.message || 'Admin access required');
    }
  }

  useEffect(() => { loadAll(); }, []);

  if (error) {
    return (
      <div className="p-6">
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-red-300 text-sm">{error}</div>
      </div>
    );
  }

  const tabs: Array<{ id: AdminTab; label: string; icon: any }> = [
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'models', label: 'Models & API', icon: Cpu },
    { id: 'plans', label: 'Plans & Quotas', icon: Download },
    { id: 'tools', label: 'Tools', icon: Wrench },
    { id: 'knowledge', label: 'Knowledge Base', icon: Database },
    { id: 'security', label: 'Security & Audit', icon: Lock },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><Shield className="w-5 h-5 text-cyan-400" /> Admin Control Panel</h2>
          <p className="text-xs text-zinc-400">Users, models, quotas, tools, knowledge base, analytics, sessions &amp; audit logs (private chats never exposed).</p>
        </div>
        <div className="flex gap-2">
          <a href="/api/admin/usage/export" className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs hover:bg-zinc-800">
            <Download className="w-3.5 h-3.5" /> Export Usage CSV
          </a>
          <button onClick={loadAll} className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs hover:bg-zinc-800">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((k) => (
          <button
            key={k.id}
            onClick={() => setTab(k.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition ${
              tab === k.id ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300' : 'border-zinc-800 text-zinc-400 hover:bg-zinc-900'
            }`}
          >
            <k.icon className="w-3.5 h-3.5" /> {k.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && stats && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Total Registered Users', value: stats.totalUsers },
              { label: 'Contact Numbers Saved', value: stats.usersWithPhone ?? 0 },
              { label: 'Active Sessions', value: stats.activeUsers },
              { label: 'Daily / Total Requests', value: `${stats.dailyRequests ?? 0} / ${stats.totalRequests}` },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                <div className="text-[11px] text-zinc-400 mb-1">{k.label}</div>
                <div className="text-xl font-bold font-mono">{k.value}</div>
              </div>
            ))}
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <ChartRenderer
                type="bar"
                title="Requests (Last 14 Days)"
                data={(stats.byDay || []).map((d: any) => ({ label: d.day, value: d.requests }))}
              />
            </div>
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <ChartRenderer
                type="pie"
                title="Usage by Provider"
                data={(stats.byProvider || []).map((p: any) => ({ label: p.provider_id, value: p.requests }))}
              />
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 text-xs grid sm:grid-cols-3 gap-3">
            <div>Health: <span className="font-mono text-emerald-400">{stats.systemHealth}</span></div>
            <div>Failed requests: <span className="font-mono">{stats.failedRequests}</span></div>
            <div>Payments: <span className="font-mono text-amber-300">{stats.paymentsStatus}</span></div>
            <div>Conversations: <span className="font-mono">{stats.totalConversations}</span></div>
            <div>Feedback: <span className="font-mono">{(stats.feedbackStats || []).map((f: any) => `${f.rating}:${f.count}`).join(' · ') || 'none'}</span></div>
            <div>Plans: <span className="font-mono">{(stats.byPlan || []).map((p: any) => `${p.plan}:${p.count}`).join(' · ')}</span></div>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
            <div className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-cyan-400" /> Add New User (Name, Email &amp; Password)
            </div>
            <div className="grid sm:grid-cols-4 gap-2">
              <input value={newUser.display_name} onChange={(e) => setNewUser((p) => ({ ...p, display_name: e.target.value }))} placeholder="Full Name" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs" />
              <input type="email" value={newUser.email} onChange={(e) => setNewUser((p) => ({ ...p, email: e.target.value }))} placeholder="Email Address" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs" />
              <input type="password" value={newUser.password} onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))} placeholder="Password (min 8 chars)" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs" />
              <div className="flex gap-2">
                <select value={newUser.role} onChange={(e) => setNewUser((p) => ({ ...p, role: e.target.value as 'user' | 'admin' }))} className="rounded-xl bg-zinc-950 border border-zinc-800 px-2 py-2 text-xs">
                  <option value="user">User</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  onClick={async () => {
                    setUserMsg('');
                    try {
                      await api.adminCreateUser(newUser);
                      setNewUser({ display_name: '', email: '', password: '', role: 'user' });
                      setUserMsg('User created!');
                      loadAll();
                    } catch (err: any) {
                      setUserMsg(err?.message || 'Failed');
                    }
                  }}
                  className="flex-1 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold px-3 py-2 text-xs"
                >
                  Create
                </button>
              </div>
            </div>
            {userMsg && <div className="text-[11px] text-cyan-300">{userMsg}</div>}
          </div>
          <div className="flex gap-2">
            <input value={userQ} onChange={(e) => setUserQ(e.target.value)} placeholder="Search email or name..." className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs flex-1 max-w-xs" />
            <button onClick={loadAll} className="rounded-xl border border-zinc-700 px-3 py-2 text-xs">Search</button>
          </div>
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-zinc-800 text-zinc-400 uppercase">
                <tr>
                  <th className="text-left p-3">Name</th>
                  <th className="text-left p-3">Email &amp; Contact</th>
                  <th className="text-left p-3">Talk / Feature Access</th>
                  <th className="text-left p-3">Plan</th>
                  <th className="text-left p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  let acc: Record<string, boolean> = { jarvis: true, voice: true, whatsapp: true, mobile: true, coding: true, research: true };
                  try { if (u.access_json) acc = { ...acc, ...JSON.parse(u.access_json) }; } catch {}
                  return (
                  <tr key={u.id} className="border-b border-zinc-800/50 last:border-0">
                    <td className="p-3 font-medium">
                      <div>{u.display_name}</div>
                      <div className="text-[10px] text-zinc-500 font-mono">
                        {u.conversation_count ?? 0} chats · {u.jarvis_runs ?? 0} JARVIS · {u.request_count ?? 0} reqs
                      </div>
                      {u.last_active && (
                        <div className="text-[10px] text-emerald-400/80 font-mono">Last: {String(u.last_active).slice(0, 16).replace('T', ' ')}</div>
                      )}
                    </td>
                    <td className="p-3 text-zinc-400 font-mono">
                      <div>{u.email}</div>
                      {u.phone && <div className="text-[10px] text-cyan-300">{u.phone}</div>}
                    </td>
                    <td className="p-3 space-y-1.5">
                      <button
                        onClick={async () => { await api.adminUpdateUser(u.id, { chat_enabled: u.chat_enabled === 0 }); loadAll(); }}
                        className={`text-[10px] px-2 py-0.5 rounded-full border ${u.chat_enabled === 0 ? 'border-amber-500/40 bg-amber-500/10 text-amber-300' : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'}`}
                      >
                        {u.chat_enabled === 0 ? 'Talk Muted' : 'Talk Active'}
                      </button>
                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        {(['jarvis', 'voice', 'whatsapp', 'mobile', 'coding', 'research'] as const).map((feat) => (
                          <label key={feat} className="inline-flex items-center gap-1 text-zinc-300">
                            <input
                              type="checkbox"
                              checked={acc[feat] !== false}
                              onChange={async () => {
                                const next = { ...acc, [feat]: acc[feat] === false };
                                await api.adminUpdateUser(u.id, { access: next });
                                loadAll();
                              }}
                            />
                            {feat}
                          </label>
                        ))}
                      </div>
                    </td>
                    <td className="p-3">
                      <select value={u.plan} onChange={async (e) => { await api.adminUpdateUser(u.id, { plan: e.target.value }); loadAll(); }} className="rounded-lg bg-zinc-950 border border-zinc-700 px-2 py-1 text-xs">
                        <option value="free">free</option>
                        <option value="pro">pro</option>
                        <option value="enterprise">enterprise</option>
                      </select>
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          onClick={async () => {
                            const pw = window.prompt(`New password for ${u.email} (min 8 chars):`);
                            if (!pw || pw.length < 8) return;
                            await api.adminUpdateUser(u.id, { password: pw });
                            setUserMsg(`Password updated for ${u.email}`);
                          }}
                          className="text-xs px-2 py-1 rounded-lg border border-cyan-500/40 text-cyan-300"
                        >
                          Reset PW
                        </button>
                        <button onClick={async () => { await api.adminUpdateUser(u.id, { is_blocked: !u.is_blocked }); loadAll(); }} className={`text-xs px-2 py-1 rounded-lg border ${u.is_blocked ? 'border-emerald-500/40 text-emerald-400' : 'border-amber-500/40 text-amber-300'}`}>
                          {u.is_blocked ? 'Activate' : 'Suspend'}
                        </button>
                        <button
                          onClick={async () => {
                            if (!window.confirm(`Permanently delete ${u.email}?`)) return;
                            try {
                              await api.adminDeleteUser(u.id);
                              loadAll();
                            } catch (err: any) {
                              setUserMsg(err?.message || 'Delete failed');
                            }
                          }}
                          className="text-xs px-2 py-1 rounded-lg border border-red-500/40 text-red-400"
                          title="Delete Account"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'models' && (
        <div className="space-y-4">
          <div className="grid md:grid-cols-3 gap-3">
            {providers.map((p) => (
              <div key={p.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm">{p.name}</span>
                  <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${p.configured ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>
                    {p.configured ? 'key set' : 'missing key'}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-500 font-mono">env: {p.api_key_env}</div>
                <div className="flex items-center justify-between text-[11px] pt-1">
                  <span className="text-zinc-400">Priority: {p.priority}</span>
                  <button onClick={async () => { await api.adminUpdateProvider(p.id, { enabled: !p.enabled }); loadAll(); }} className="text-cyan-400">
                    {p.enabled ? 'Disable' : 'Enable'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
            <div className="text-xs font-semibold">Add Model Configuration</div>
            <div className="grid sm:grid-cols-4 gap-2">
              <select value={newModel.provider_id} onChange={(e) => setNewModel({ ...newModel, provider_id: e.target.value })} className="rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-2 text-xs">
                {providers.filter((p) => p.id !== 'elevenlabs').map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}
              </select>
              <input value={newModel.model_name} onChange={(e) => setNewModel({ ...newModel, model_name: e.target.value })} placeholder="Model ID" className="rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-2 text-xs" />
              <input value={newModel.display_name} onChange={(e) => setNewModel({ ...newModel, display_name: e.target.value })} placeholder="Display Name" className="rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-2 text-xs" />
              <button
                onClick={async () => {
                  if (!newModel.model_name || !newModel.display_name) return;
                  await api.adminCreateModel(newModel);
                  setNewModel({ ...newModel, model_name: '', display_name: '' });
                  loadAll();
                }}
                className="inline-flex items-center justify-center gap-1 rounded-xl bg-cyan-400 text-zinc-950 font-semibold text-xs px-3 py-2"
              >
                <Plus className="w-3.5 h-3.5" /> Add Model
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 divide-y divide-zinc-800">
            {models.map((m) => (
              <div key={m.id} className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-medium">{m.display_name} <span className="font-mono text-zinc-400">({m.model_name})</span></div>
                  <div className="text-zinc-500">{m.provider_id} · tier: {m.tier}</div>
                </div>
                <div className="flex gap-2">
                  <button onClick={async () => { await api.adminUpdateModel(m.id, { is_default: true }); loadAll(); }} className={`px-2.5 py-1 rounded-lg border ${m.is_default ? 'border-cyan-500/50 text-cyan-300 bg-cyan-500/10' : 'border-zinc-700 text-zinc-400'}`}>
                    {m.is_default ? 'Default' : 'Set Default'}
                  </button>
                  <button onClick={async () => { await api.adminUpdateModel(m.id, { enabled: !m.enabled }); loadAll(); }} className="px-2.5 py-1 rounded-lg border border-zinc-700">
                    {m.enabled ? 'Disable' : 'Enable'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'plans' && (
        <div className="grid md:grid-cols-3 gap-4">
          {plans.map((p) => (
            <div key={p.plan} className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3 text-xs">
              <div className="text-sm font-bold uppercase text-cyan-400">{p.plan}</div>
              <div>
                <label className="text-zinc-400 block mb-1">Daily messages</label>
                <input
                  type="number"
                  defaultValue={p.daily_messages}
                  onBlur={async (e) => { await api.adminUpdatePlan(p.plan, { daily_messages: Number(e.target.value) }); loadAll(); }}
                  className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="text-zinc-400 block mb-1">Max upload (MB)</label>
                <input
                  type="number"
                  defaultValue={p.max_upload_mb}
                  onBlur={async (e) => { await api.adminUpdatePlan(p.plan, { max_upload_mb: Number(e.target.value) }); loadAll(); }}
                  className="w-full rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={Boolean(p.image_gen_enabled)} onChange={async (e) => { await api.adminUpdatePlan(p.plan, { image_gen_enabled: e.target.checked }); loadAll(); }} className="accent-cyan-400" />
                Image Generation
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={Boolean(p.advanced_models_enabled)} onChange={async (e) => { await api.adminUpdatePlan(p.plan, { advanced_models_enabled: e.target.checked }); loadAll(); }} className="accent-cyan-400" />
                Advanced Models
              </label>
            </div>
          ))}
        </div>
      )}

      {tab === 'tools' && (
        <div className="grid md:grid-cols-2 gap-3">
          {tools.map((t) => (
            <div key={t.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 flex items-start justify-between gap-3">
              <div>
                <div className="font-semibold text-sm">{t.name}</div>
                <div className="text-xs text-zinc-400 mt-1">{t.description}</div>
                <div className="text-[11px] font-mono text-zinc-500 mt-2">status: {t.config_status}</div>
              </div>
              <button onClick={async () => { await api.adminToggleTool(t.id, !t.enabled); loadAll(); }} className={`text-xs px-3 py-1 rounded-lg border font-medium ${t.enabled ? 'border-emerald-500/40 text-emerald-400' : 'border-zinc-700 text-zinc-400'}`}>
                {t.enabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'knowledge' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2.5">
            <div className="text-xs font-semibold">Add Knowledge Source</div>
            <div className="grid sm:grid-cols-2 gap-2">
              <input value={newKb.title} onChange={(e) => setNewKb({ ...newKb, title: e.target.value })} placeholder="Document Title" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs" />
              <input value={newKb.category} onChange={(e) => setNewKb({ ...newKb, category: e.target.value })} placeholder="Category (e.g. policy, faq)" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs" />
            </div>
            <textarea rows={3} value={newKb.content} onChange={(e) => setNewKb({ ...newKb, content: e.target.value })} placeholder="Knowledge source content..." className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs" />
            <button
              onClick={async () => {
                if (!newKb.title || !newKb.content) return;
                await api.adminAddKnowledge(newKb);
                setNewKb({ title: '', category: 'general', content: '' });
                loadAll();
              }}
              className="rounded-xl bg-cyan-400 text-zinc-950 font-semibold text-xs px-4 py-2"
            >
              Add Source
            </button>
          </div>
          <div className="space-y-2">
            {knowledge.map((item) => (
              <div key={item.id} className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold">{item.title}</div>
                  <div className="text-zinc-500 font-mono">{item.category} · {item.indexing_status}</div>
                </div>
                <div className="flex gap-2">
                  <button onClick={async () => { await api.adminToggleKnowledge(item.id, !item.enabled); loadAll(); }} className="px-2.5 py-1 rounded-lg border border-zinc-700">{item.enabled ? 'Enabled' : 'Disabled'}</button>
                  <button onClick={async () => { await api.adminDeleteKnowledge(item.id); loadAll(); }} className="text-zinc-500 hover:text-red-400"><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'security' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2">
            <div className="text-xs font-semibold">Active Sessions ({sessions.length})</div>
            {sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 text-xs border-b border-zinc-800/40 pb-2 last:border-0">
                <div>
                  <span className="font-mono text-cyan-300">{s.email}</span>
                  <span className="text-zinc-500 ml-2">{s.ip_address || 'local'}</span>
                </div>
                <button onClick={async () => { await api.adminRevokeSession(s.id); loadAll(); }} className="text-red-400 hover:underline">Revoke</button>
              </div>
            ))}
          </div>
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 divide-y divide-zinc-800">
            <div className="p-3 text-xs font-semibold">Audit Log (Latest 150 events)</div>
            {logs.length === 0 && <div className="p-4 text-xs text-zinc-500">No audit entries yet.</div>}
            {logs.map((l) => (
              <div key={l.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                <span className="font-mono text-cyan-300">{l.action}</span>
                <span className="text-zinc-400 truncate flex-1">{l.resource || l.details_json}</span>
                <span className="font-mono text-zinc-500">{l.created_at}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'settings' && (
        <div className="space-y-4 max-w-2xl">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3 text-xs">
            <div className="font-semibold">Branding &amp; Platform Name</div>
            <div className="flex gap-2">
              <input value={brandInput} onChange={(e) => setBrandInput(e.target.value)} className="flex-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2" />
              <button onClick={async () => { await api.adminUpdateSetting('brand_name', brandInput); loadAll(); }} className="rounded-xl bg-cyan-400 text-zinc-950 font-semibold px-4 py-2">Save</button>
            </div>
            <div className="text-zinc-500">{settings.length} settings stored.</div>
          </div>
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2 text-xs">
            <div className="font-semibold">Environment Configuration Status (values never exposed)</div>
            <div className="grid sm:grid-cols-2 gap-2">
              {envStatus.map((e) => (
                <div key={e.key} className="flex items-center justify-between rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2">
                  <span className="font-mono text-zinc-300">{e.key}</span>
                  <span className={`font-mono ${e.configured ? 'text-emerald-400' : 'text-amber-300'}`}>{e.configured ? 'SET' : 'PENDING'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
