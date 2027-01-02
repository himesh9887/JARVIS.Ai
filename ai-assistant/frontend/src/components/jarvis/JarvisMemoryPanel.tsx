import { useEffect, useState } from 'react';
import { Brain, Clock, MessageSquare, Plus, Search, Shield, Trash2, UserCheck, Users } from 'lucide-react';
import { api } from '../../services/api';

type SubTab = 'memory' | 'relationships' | 'visitor' | 'activity';

export default function JarvisMemoryPanel() {
  const [subTab, setSubTab] = useState<SubTab>('memory');
  const [query, setQuery] = useState('');
  const [permanent, setPermanent] = useState<any[]>([]);
  const [temporary, setTemporary] = useState<any[]>([]);
  const [conversation, setConversation] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [relationships, setRelationships] = useState<string[]>([]);
  const [visitorSessions, setVisitorSessions] = useState<any[]>([]);
  const [waJobs, setWaJobs] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  const [newMemText, setNewMemText] = useState('');
  const [newMemType, setNewMemType] = useState<'permanent' | 'temporary'>('permanent');
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cRel, setCRel] = useState('Friend');
  const [cDetails, setCDetails] = useState('');

  const [visitorSessionId] = useState(() => `vis_${Date.now()}`);
  const [visitorInput, setVisitorInput] = useState('');
  const [visitorChat, setVisitorChat] = useState<Array<{ role: 'visitor' | 'jarvis'; text: string }>>([]);
  const [notice, setNotice] = useState('');

  async function refreshAll(q = query) {
    try {
      const [mRes, cRes, vRes, jRes, aRes] = await Promise.all([
        api.companionMemories(q),
        api.companionContacts(q),
        api.companionVisitorSessions(),
        api.companionWhatsappJobs(),
        api.companionAudit(),
      ]);
      setPermanent(mRes.permanent || []);
      setTemporary(mRes.temporary || []);
      setConversation(mRes.conversation || []);
      setContacts(cRes.contacts || []);
      setRelationships(cRes.relationships || []);
      setVisitorSessions(vRes.sessions || []);
      setWaJobs(jRes.jobs || []);
      setAuditLogs(aRes.logs || []);
    } catch {
      // ignore transient error
    }
  }

  useEffect(() => {
    void refreshAll('');
  }, []);

  async function handleAddMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!newMemText.trim()) return;
    if (newMemType === 'permanent') {
      await api.companionAddPermanentMemory({ content: newMemText.trim(), category: 'fact' });
      setNotice('Permanent memory saved!');
    } else {
      await api.companionAddTemporaryMemory({ content: newMemText.trim(), ttlHours: 24 });
      setNotice('Temporary memory (24h expiry) saved!');
    }
    setNewMemText('');
    void refreshAll();
  }

  async function handleAddContact(e: React.FormEvent) {
    e.preventDefault();
    if (!cName.trim()) return;
    const res = await api.companionUpsertContact({
      fullName: cName.trim(),
      phone: cPhone.trim() || undefined,
      relationship: cRel,
      relationshipDetails: cDetails.trim() || undefined,
    });
    if (res.duplicateMatches && res.duplicateMatches.length > 1) {
      setNotice(`Multiple contacts named "${cName}" found — add phone number to disambiguate.`);
    } else {
      setNotice(`Saved ${res.contact.full_name} (${res.contact.relationship})!`);
      setCName('');
      setCPhone('');
      setCDetails('');
    }
    void refreshAll();
  }

  async function handleVisitorSend(e: React.FormEvent) {
    e.preventDefault();
    const msg = visitorInput.trim();
    if (!msg) return;
    setVisitorInput('');
    setVisitorChat((prev) => [...prev, { role: 'visitor', text: msg }]);
    const res = await api.companionVisitorChat(msg, visitorSessionId);
    setVisitorChat((prev) => [...prev, { role: 'jarvis', text: res.reply }]);
    void refreshAll();
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 space-y-4">
      <div className="max-w-5xl mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <Brain className="w-5 h-5 text-cyan-300" />
              Personal Memory, Relationships & Privacy
            </h3>
            <p className="text-xs text-slate-300">
              3-Layer Memory (Permanent, Temporary, Conversation), Relationship Manager & Isolated Visitor Mode.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {(
              [
                ['memory', 'Personal Memory', Brain],
                ['relationships', 'Relationships', Users],
                ['visitor', 'Visitor Mode', UserCheck],
                ['activity', 'WA & Audit', Shield],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition ${
                  subTab === id
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-white/[0.04] border-white/10 text-slate-300 hover:bg-white/[0.08]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-100 flex items-center justify-between">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} className="text-cyan-300">×</button>
          </div>
        )}

        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                void refreshAll(e.target.value);
              }}
              placeholder="Search memories, people, relationships, or projects..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-white placeholder:text-slate-400"
            />
          </div>
        </div>

        {subTab === 'memory' && (
          <div className="space-y-4">
            <form onSubmit={handleAddMemory} className="liquid-glass-card rounded-2xl p-3.5 flex flex-wrap gap-2 items-center">
              <select
                value={newMemType}
                onChange={(e) => setNewMemType(e.target.value as 'permanent' | 'temporary')}
                className="px-2.5 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-xs text-white"
              >
                <option value="permanent">Permanent Memory</option>
                <option value="temporary">Temporary (24h)</option>
              </select>
              <input
                value={newMemText}
                onChange={(e) => setNewMemText(e.target.value)}
                placeholder="e.g. Rahul mera best friend hai / Kal Amit ko call karna hai"
                className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-white placeholder:text-slate-400"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
              >
                <Plus className="w-3.5 h-3.5" /> Save Memory
              </button>
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="liquid-glass-card rounded-2xl p-4 space-y-2.5">
                <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                  Permanent Memories ({permanent.length})
                </h4>
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {permanent.length === 0 && <p className="text-xs text-slate-400">No permanent memories yet.</p>}
                  {permanent.map((m) => (
                    <div key={m.id} className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 flex items-start justify-between gap-2">
                      <div className="text-xs text-slate-100">
                        <div>{m.content}</div>
                        <div className="text-[10px] text-slate-400 mt-1">{m.category} · {m.topic}</div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => { await api.companionDeletePermanentMemory(m.id); void refreshAll(); }}
                        className="text-slate-400 hover:text-rose-400"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="liquid-glass-card rounded-2xl p-4 space-y-2.5">
                <h4 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> Temporary Memories ({temporary.length})
                </h4>
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {temporary.length === 0 && <p className="text-xs text-slate-400">No active temporary memories.</p>}
                  {temporary.map((t) => (
                    <div key={t.id} className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 flex items-start justify-between gap-2">
                      <div className="text-xs text-slate-100">
                        <div>{t.content}</div>
                        <div className="text-[10px] text-amber-300/80 mt-1">
                          Expires: {new Date(t.expires_at_ms).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => { await api.companionUpdateTemporaryMemory(t.id, 'completed'); void refreshAll(); }}
                          className="text-[10px] px-2 py-1 rounded-lg bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                        >
                          Done
                        </button>
                        <button
                          type="button"
                          onClick={async () => { await api.companionDeleteTemporaryMemory(t.id); void refreshAll(); }}
                          className="text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="liquid-glass-card rounded-2xl p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" /> Active Conversation Memories ({conversation.length})
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {conversation.slice(0, 6).map((c) => (
                  <div key={c.id} className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 text-xs">
                    <div className="font-semibold text-white">
                      {c.speaker_type === 'visitor' ? `Visitor: ${c.speaker_name || 'Guest'}` : 'Owner Session'}
                    </div>
                    <div className="text-slate-300 mt-0.5 line-clamp-2">{c.summary || c.active_topic}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {subTab === 'relationships' && (
          <div className="space-y-4">
            <form onSubmit={handleAddContact} className="liquid-glass-card rounded-2xl p-3.5 grid grid-cols-1 sm:grid-cols-5 gap-2">
              <input
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="Full Name (e.g. Rahul)"
                className="px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-white"
              />
              <input
                value={cPhone}
                onChange={(e) => setCPhone(e.target.value)}
                placeholder="Phone (10 digits)"
                className="px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-white"
              />
              <select
                value={cRel}
                onChange={(e) => setCRel(e.target.value)}
                className="px-2.5 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-xs text-white"
              >
                {(relationships.length ? relationships : ['Friend', 'Best Friend', 'Father', 'Mother', 'Sister', 'Brother', 'Teacher', 'Client', 'Other']).map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
              <input
                value={cDetails}
                onChange={(e) => setCDetails(e.target.value)}
                placeholder="Details (e.g. College friend)"
                className="px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-white"
              />
              <button type="submit" className="px-3 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400">
                Save Contact
              </button>
            </form>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {contacts.map((c) => (
                <div key={c.id} className="liquid-glass-card rounded-2xl p-3.5 flex items-start justify-between gap-2">
                  <div className="space-y-1 text-xs">
                    <div className="font-bold text-white">{c.full_name}</div>
                    <div className="inline-block px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/30 text-[10px] text-cyan-200">
                      {c.relationship}
                    </div>
                    {c.relationship_details && <div className="text-slate-300">{c.relationship_details}</div>}
                    {c.phone && <div className="text-slate-400 font-mono">+{c.phone}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={async () => { await api.companionDeleteContact(c.id); void refreshAll(); }}
                    className="text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {subTab === 'visitor' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="liquid-glass-card rounded-2xl p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                Privacy-Isolated Visitor Mode (Try as Guest)
              </h4>
              <p className="text-[11px] text-slate-300">
                Visitors cannot see Himesh&apos;s private memories, contacts, or WhatsApp messages.
              </p>
              <div className="h-56 overflow-y-auto space-y-2 rounded-xl bg-black/25 p-3 border border-white/10">
                {visitorChat.length === 0 && (
                  <p className="text-xs text-slate-400">Type &quot;Hi!&quot; below to test how JARVIS greets a visitor.</p>
                )}
                {visitorChat.map((m, i) => (
                  <div key={i} className={`text-xs ${m.role === 'visitor' ? 'text-right text-cyan-200' : 'text-left text-slate-100'}`}>
                    <span className="inline-block rounded-xl px-2.5 py-1.5 bg-white/[0.06]">{m.text}</span>
                  </div>
                ))}
              </div>
              <form onSubmit={handleVisitorSend} className="flex gap-2">
                <input
                  value={visitorInput}
                  onChange={(e) => setVisitorInput(e.target.value)}
                  placeholder="Say Hi or ask something as a visitor..."
                  className="flex-1 px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-white"
                />
                <button type="submit" className="px-3 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-semibold">
                  Send
                </button>
              </form>
            </div>

            <div className="liquid-glass-card rounded-2xl p-4 space-y-2.5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                Saved Visitor Sessions ({visitorSessions.length})
              </h4>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {visitorSessions.map((v) => (
                  <div key={v.id} className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-semibold text-white">{v.visitor_name || 'Unnamed Visitor'}</div>
                      <div className="text-[11px] text-slate-400">
                        Relation: {v.relationship_claimed || 'Unknown'} · Consent: {v.consent_to_save ? 'Yes' : 'No'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => { await api.companionDeleteVisitorSession(v.id); void refreshAll(); }}
                      className="text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {subTab === 'activity' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="liquid-glass-card rounded-2xl p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300">WhatsApp Jobs ({waJobs.length})</h4>
              <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
                {waJobs.length === 0 && <p className="text-slate-400">No tracked WhatsApp jobs yet.</p>}
                {waJobs.map((j) => (
                  <div key={j.id} className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5">
                    <div className="font-semibold text-white">{j.recipient_label} · <span className="text-cyan-300">{j.status}</span></div>
                    <div className="text-slate-300 mt-0.5">{j.message_text}</div>
                  </div>
                ))}
              </div>
            </div>
            <div className="liquid-glass-card rounded-2xl p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-300">Memory & Contact Audit ({auditLogs.length})</h4>
              <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
                {auditLogs.map((a) => (
                  <div key={a.id} className="rounded-xl bg-white/[0.04] border border-white/10 p-2">
                    <span className="font-semibold text-white">{a.entity_type}</span> · <span className="text-cyan-300">{a.action}</span>
                    <span className="text-slate-400 ml-2">{a.created_at}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
