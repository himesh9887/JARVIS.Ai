import { useEffect, useState } from 'react';
import {
  Mail, Calendar, Linkedin, Facebook, Instagram, RefreshCw, Send, Sparkles, Upload,
  CheckCircle2, XCircle, Link2, ExternalLink, Plus,
} from 'lucide-react';
import { api } from '../../services/api';

type SubTab = 'accounts' | 'inbox' | 'email_cal' | 'social';

export default function JarvisConnectionsPanel() {
  const [sub, setSub] = useState<SubTab>('accounts');
  const [connections, setConnections] = useState<any[]>([]);
  const [inbox, setInbox] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // Account credential form state
  const [forms, setForms] = useState<Record<string, { clientId: string; clientSecret: string; accessToken: string; pageId: string }>>({
    google: { clientId: '', clientSecret: '', accessToken: '', pageId: '' },
    linkedin: { clientId: '', clientSecret: '', accessToken: '', pageId: '' },
    facebook: { clientId: '', clientSecret: '', accessToken: '', pageId: '' },
    instagram: { clientId: '', clientSecret: '', accessToken: '', pageId: '' },
  });

  // Unified inbox drafts
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // Email composer
  const [emailTo, setEmailTo] = useState('');
  const [emailTopic, setEmailTopic] = useState('');
  const [emailLang, setEmailLang] = useState('en');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');

  // Calendar creator
  const [evSummary, setEvSummary] = useState('');
  const [evStart, setEvStart] = useState('');
  const [evEnd, setEvEnd] = useState('');

  // LinkedIn Certificate / Social Post
  const [certImage, setCertImage] = useState('');
  const [certNotes, setCertNotes] = useState('');
  const [postText, setPostText] = useState('');

  async function loadAll() {
    try {
      const [c, ib] = await Promise.all([
        api.jarvisHubConnections(),
        api.jarvisHubInbox(),
      ]);
      setConnections(c.connections || []);
      setInbox(ib.inbox || []);
    } catch { /* ignore */ }
  }

  useEffect(() => { void loadAll(); }, []);

  async function saveAccount(provider: 'google' | 'linkedin' | 'facebook' | 'instagram') {
    setBusy(true); setErr(''); setMsg('');
    try {
      const f = forms[provider];
      const payload: Record<string, unknown> = { provider };
      if (f.clientId.trim()) payload.clientId = f.clientId.trim();
      if (f.clientSecret.trim()) payload.clientSecret = f.clientSecret.trim();
      if (f.accessToken.trim()) payload.accessToken = f.accessToken.trim();
      if (f.pageId.trim()) payload.pageId = f.pageId.trim();
      const r = await api.jarvisHubSaveConnection(payload);
      setMsg(`${provider.toUpperCase()} updated (${r.connection?.status || 'saved'}).`);
      await loadAll();
    } catch (e: any) {
      setErr(e?.message || 'Save failed.');
    } finally {
      setBusy(false);
    }
  }

  async function startOAuth(provider: 'google' | 'linkedin') {
    setErr(''); setMsg('');
    try {
      const r = await api.jarvisHubOAuthUrl(provider);
      if (typeof window.open === 'function') window.open(r.url, '_blank', 'width=540,height=680');
      else window.location.href = r.url;
      setMsg(`OAuth window opened! Redirect URI: ${r.redirectUri}`);
    } catch (e: any) {
      setErr(e?.message || 'Save Client ID & Secret first.');
    }
  }

  async function handleSyncInbox() {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await api.jarvisHubSyncInbox();
      setInbox(r.inbox || []);
      setMsg(`Synced ${r.synced} new message(s).`);
    } catch (e: any) {
      setErr(e?.message || 'Sync failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAnalyzeCertificate() {
    if (!certImage) { setErr('Please upload a certificate or image first.'); return; }
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await api.jarvisHubAnalyzeCert(certImage, certNotes);
      setPostText(r.postText);
      setMsg('Certificate analyzed! Title, description & hashtags ready below.');
    } catch (e: any) {
      setErr(e?.message || 'Analysis failed.');
    } finally {
      setBusy(false);
    }
  }

  const pendingInbox = inbox.filter((x) => x.status === 'pending_approval');

  return (
    <div className="space-y-5">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'accounts', label: 'Accounts (Gmail / LinkedIn / FB)' },
            { id: 'inbox', label: `Inbox & Auto-Draft (${pendingInbox.length})` },
            { id: 'email_cal', label: 'Email & Calendar' },
            { id: 'social', label: 'LinkedIn Certificate & Posts' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setSub(t.id as SubTab)}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold border transition ${
                sub === t.id
                  ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                  : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button onClick={() => void loadAll()} className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-1.5 text-xs text-slate-300 hover:border-cyan-400/40">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {msg && <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-200">{msg}</div>}
      {err && <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2 text-xs text-red-200">{err}</div>}

      {/* 1. ACCOUNTS */}
      {sub === 'accounts' && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {([
            { id: 'google', name: 'Google (Gmail + Calendar)', Icon: Mail, color: 'text-rose-300', oauth: true, note: 'OAuth Client ID/Secret ya Access Token daalein.' },
            { id: 'linkedin', name: 'LinkedIn', Icon: Linkedin, color: 'text-sky-300', oauth: true, note: 'OAuth (openid profile w_member_social) ya Access Token.' },
            { id: 'facebook', name: 'Facebook Page', Icon: Facebook, color: 'text-indigo-300', oauth: false, note: 'Meta Page ID aur Page Access Token daalein.' },
            { id: 'instagram', name: 'Instagram DM Auto-Reply', Icon: Instagram, color: 'text-pink-400', oauth: false, note: 'IG Business / Page ID aur Meta Access Token daalein.' },
          ] as const).map((p) => {
            const st = connections.find((c) => c.provider === p.id);
            const f = forms[p.id];
            return (
              <div key={p.id} className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold text-white">
                    <p.Icon className={`w-4 h-4 ${p.color}`} /> {p.name}
                  </div>
                  <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                    st?.status === 'connected'
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-white/10 bg-white/5 text-slate-400'
                  }`}>
                    {st?.status || 'disconnected'}
                  </span>
                </div>
                {st?.accountLabel && <div className="text-[11px] font-mono text-cyan-300 truncate">Linked: {st.accountLabel}</div>}
                <p className="text-[11px] text-slate-400">{p.note}</p>

                {p.oauth && (
                  <>
                    <input
                      value={f.clientId}
                      onChange={(e) => setForms((prev) => ({ ...prev, [p.id]: { ...prev[p.id], clientId: e.target.value } }))}
                      placeholder="Client ID (optional if using token)"
                      className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-1.5 text-[11px] text-white outline-none"
                    />
                    <input
                      type="password"
                      value={f.clientSecret}
                      onChange={(e) => setForms((prev) => ({ ...prev, [p.id]: { ...prev[p.id], clientSecret: e.target.value } }))}
                      placeholder="Client Secret"
                      className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-1.5 text-[11px] text-white outline-none"
                    />
                  </>
                )}
                {(p.id === 'facebook' || p.id === 'instagram') && (
                  <input
                    value={f.pageId}
                    onChange={(e) => setForms((prev) => ({ ...prev, [p.id]: { ...prev[p.id], pageId: e.target.value } }))}
                    placeholder={p.id === 'instagram' ? 'Instagram Business / Page ID' : 'Facebook Page ID'}
                    className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-1.5 text-[11px] text-white outline-none"
                  />
                )}
                {p.id === 'instagram' && (
                  <label className="flex items-center justify-between gap-2 rounded-xl border border-pink-500/25 bg-pink-500/10 px-3 py-1.5 text-[11px] text-pink-200">
                    <span>DM Auto-Reply</span>
                    <input
                      type="checkbox"
                      checked={Boolean(st?.autoReply)}
                      onChange={async (e) => {
                        setBusy(true);
                        try {
                          await api.jarvisHubSaveConnection({ provider: 'instagram', autoReply: e.target.checked });
                          setMsg(`Instagram DM Auto-Reply ${e.target.checked ? 'ON' : 'OFF'} ho gaya.`);
                          await loadAll();
                        } catch (err: any) {
                          setErr(err?.message || 'Toggle failed.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                    />
                  </label>
                )}
                <input
                  type="password"
                  value={f.accessToken}
                  onChange={(e) => setForms((prev) => ({ ...prev, [p.id]: { ...prev[p.id], accessToken: e.target.value } }))}
                  placeholder="Access Token (direct connect)"
                  className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-1.5 text-[11px] text-white outline-none"
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <button
                    onClick={() => void saveAccount(p.id)}
                    disabled={busy}
                    className="flex-1 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold py-1.5 text-[11px]"
                  >
                    Save &amp; Verify
                  </button>
                  {p.oauth && (
                    <button
                      onClick={() => void startOAuth(p.id)}
                      className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/40 bg-cyan-500/10 text-cyan-200 px-2.5 py-1.5 text-[11px]"
                    >
                      <ExternalLink className="w-3 h-3" /> OAuth
                    </button>
                  )}
                  {st?.status === 'connected' && (
                    <button
                      onClick={async () => { await api.jarvisHubDisconnect(p.id); await loadAll(); }}
                      className="rounded-xl border border-red-500/40 text-red-300 px-2.5 py-1.5 text-[11px]"
                    >
                      Unlink
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 2. UNIFIED INBOX */}
      {sub === 'inbox' && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-bold text-white">Unified Email &amp; Social Inbox</h4>
              <p className="text-xs text-slate-400">English messages ka reply strictly English me, aur Hindi/Hinglish ka reply usi language me draft hota hai.</p>
            </div>
            <button onClick={handleSyncInbox} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 text-zinc-950 font-semibold px-3.5 py-1.5 text-xs">
              <RefreshCw className="w-3.5 h-3.5" /> {busy ? 'Syncing...' : 'Sync Now'}
            </button>
          </div>
          {inbox.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">Abhi koi synced message nahi hai. Account connect karke &ldquo;Sync Now&rdquo; click karein.</div>
          ) : (
            <div className="space-y-3">
              {inbox.map((item) => (
                <div key={item.id} className="rounded-2xl border border-white/10 bg-[#080c14] p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="font-semibold text-white">
                      <span className="uppercase font-mono text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 mr-2">{item.platform}</span>
                      {item.sender_name}
                      <span className="ml-2 font-mono text-[10px] text-emerald-300">[{item.detected_language?.toUpperCase()}]</span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400">{item.status}</span>
                  </div>
                  {item.subject && <div className="text-cyan-200 font-medium">Subject: {item.subject}</div>}
                  <div className="text-slate-300 bg-white/[0.03] rounded-xl p-2.5">{item.incoming_text}</div>
                  {item.status === 'pending_approval' && (
                    <>
                      <textarea
                        rows={2}
                        value={replyDrafts[item.id] ?? item.suggested_reply}
                        onChange={(e) => setReplyDrafts((d) => ({ ...d, [item.id]: e.target.value }))}
                        className="w-full rounded-xl bg-[#0f1624] border border-white/10 p-2.5 text-xs text-white outline-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button onClick={async () => { await api.jarvisHubSkipInbox(item.id); await loadAll(); }} className="inline-flex items-center gap-1 rounded-xl border border-white/15 px-3 py-1.5 text-slate-300">
                          <XCircle className="w-3.5 h-3.5" /> Skip
                        </button>
                        <button
                          onClick={async () => {
                            await api.jarvisHubApproveInbox(item.id, replyDrafts[item.id] ?? item.suggested_reply);
                            await loadAll();
                          }}
                          className="inline-flex items-center gap-1 rounded-xl bg-emerald-400 text-zinc-950 font-semibold px-3.5 py-1.5"
                        >
                          <Send className="w-3.5 h-3.5" /> Approve &amp; Send
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. EMAIL & CALENDAR */}
      {sub === 'email_cal' && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-5 space-y-3 text-xs">
            <h4 className="font-bold text-white flex items-center gap-2"><Mail className="w-4 h-4 text-rose-300" /> AI Email Writer &amp; Sender</h4>
            <input value={emailTo} onChange={(e) => setEmailTo(e.target.value)} placeholder="Recipient Email (e.g. hr@company.com)" className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-white outline-none" />
            <div className="flex gap-2">
              <input value={emailTopic} onChange={(e) => setEmailTopic(e.target.value)} placeholder="Topic (e.g. Leave application for tomorrow)" className="flex-1 rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-white outline-none" />
              <select value={emailLang} onChange={(e) => setEmailLang(e.target.value)} className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 text-slate-200">
                <option value="en">English</option>
                <option value="hi">Hindi</option>
              </select>
              <button
                onClick={async () => {
                  if (!emailTopic.trim()) return;
                  setBusy(true);
                  try {
                    const d = await api.jarvisHubDraftEmail(emailTo, emailTopic, emailLang);
                    setEmailSubject(d.subject); setEmailBody(d.body);
                  } catch (e: any) { setErr(e?.message || 'Draft failed'); }
                  finally { setBusy(false); }
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/40 bg-cyan-500/15 text-cyan-200 px-3 py-2 font-semibold"
              >
                <Sparkles className="w-3.5 h-3.5" /> AI Draft
              </button>
            </div>
            <input value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} placeholder="Email Subject" className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-white outline-none" />
            <textarea rows={5} value={emailBody} onChange={(e) => setEmailBody(e.target.value)} placeholder="Email Body..." className="w-full rounded-xl bg-[#080c14] border border-white/10 p-3 text-white outline-none" />
            <button
              onClick={async () => {
                setBusy(true); setErr(''); setMsg('');
                try {
                  await api.jarvisHubSendEmail(emailTo, emailSubject, emailBody);
                  setMsg('Email sent successfully via Gmail!');
                } catch (e: any) { setErr(e?.message || 'Send failed'); }
                finally { setBusy(false); }
              }}
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-400 text-zinc-950 font-semibold py-2"
            >
              <Send className="w-3.5 h-3.5" /> Send Email via Gmail
            </button>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-white flex items-center gap-2"><Calendar className="w-4 h-4 text-cyan-300" /> Google Calendar</h4>
              <button
                onClick={async () => {
                  try { const r = await api.jarvisHubCalendarEvents(); setEvents(r.events || []); }
                  catch (e: any) { setErr(e?.message || 'Calendar error'); }
                }}
                className="rounded-xl border border-white/15 px-3 py-1 text-[11px] text-slate-300"
              >
                Load Events
              </button>
            </div>
            <div className="space-y-2 border-b border-white/[0.06] pb-3">
              <input value={evSummary} onChange={(e) => setEvSummary(e.target.value)} placeholder="Event title (e.g. Client Meeting)" className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-white outline-none" />
              <div className="grid grid-cols-2 gap-2">
                <input type="datetime-local" value={evStart} onChange={(e) => setEvStart(e.target.value)} className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-1.5 text-white outline-none" />
                <input type="datetime-local" value={evEnd} onChange={(e) => setEvEnd(e.target.value)} className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-1.5 text-white outline-none" />
              </div>
              <button
                onClick={async () => {
                  setBusy(true); setErr(''); setMsg('');
                  try {
                    await api.jarvisHubCreateEvent({ summary: evSummary, startIso: new Date(evStart).toISOString(), endIso: new Date(evEnd).toISOString() });
                    setMsg('Calendar event added!');
                    const r = await api.jarvisHubCalendarEvents(); setEvents(r.events || []);
                  } catch (e: any) { setErr(e?.message || 'Failed to add event'); }
                  finally { setBusy(false); }
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-cyan-400 text-zinc-950 font-semibold px-3.5 py-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Add Event
              </button>
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {events.length === 0 ? (
                <div className="text-slate-500">Click &ldquo;Load Events&rdquo; after connecting Google.</div>
              ) : events.map((ev) => (
                <div key={ev.id} className="rounded-xl bg-[#080c14] border border-white/[0.06] px-3 py-2">
                  <div className="font-semibold text-white">{ev.summary}</div>
                  <div className="text-[10px] font-mono text-cyan-300">{ev.start?.dateTime || ev.start?.date}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 4. LINKEDIN CERTIFICATE ANALYZER & SOCIAL POSTS */}
      {sub === 'social' && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-5 space-y-4 text-xs">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Linkedin className="w-4 h-4 text-sky-300" /> Certificate Analyzer &amp; LinkedIn / Facebook Poster
            </h4>
            <p className="text-slate-400 mt-0.5">
              Certificate ya achievement image upload karein → JARVIS use analyze karke Title, Description aur #Hashtags banayega → ek click me LinkedIn par post karein!
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-3">
              <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-cyan-500/40 bg-[#080c14] p-5 cursor-pointer hover:bg-cyan-500/5">
                <Upload className="w-5 h-5 text-cyan-300" />
                <span className="text-slate-300 font-medium">Upload Certificate / Image</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => setCertImage(String(reader.result || ''));
                    reader.readAsDataURL(file);
                  }}
                />
              </label>
              {certImage && <img src={certImage} alt="Uploaded preview" className="max-h-48 rounded-xl border border-white/10 mx-auto" />}
              <input
                value={certNotes}
                onChange={(e) => setCertNotes(e.target.value)}
                placeholder="Extra notes (optional, e.g. 'Completed Full Stack Bootcamp')"
                className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-white outline-none"
              />
              <button
                onClick={handleAnalyzeCertificate}
                disabled={busy || !certImage}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-sky-400 text-zinc-950 font-semibold py-2"
              >
                <Sparkles className="w-4 h-4" /> {busy ? 'Analyzing...' : 'Analyze Certificate & Generate Post'}
              </button>
            </div>

            <div className="space-y-3">
              <label className="text-[11px] font-mono text-cyan-300 block">Generated Post (Title, Description &amp; Hashtags — editable):</label>
              <textarea
                rows={10}
                value={postText}
                onChange={(e) => setPostText(e.target.value)}
                placeholder="AI-generated LinkedIn post with #hashtags will appear here..."
                className="w-full rounded-xl bg-[#080c14] border border-white/10 p-3 text-white outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={async () => {
                    setBusy(true); setErr(''); setMsg('');
                    try {
                      await api.jarvisHubPostLinkedIn(postText, certImage || undefined);
                      setMsg('Published to LinkedIn successfully!');
                    } catch (e: any) { setErr(e?.message || 'LinkedIn publish failed'); }
                    finally { setBusy(false); }
                  }}
                  disabled={busy || !postText.trim()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold py-2"
                >
                  <CheckCircle2 className="w-4 h-4" /> Post to LinkedIn
                </button>
                <button
                  onClick={async () => {
                    setBusy(true); setErr(''); setMsg('');
                    try {
                      await api.jarvisHubPostFacebook(postText);
                      setMsg('Published to Facebook Page!');
                    } catch (e: any) { setErr(e?.message || 'Facebook publish failed'); }
                    finally { setBusy(false); }
                  }}
                  disabled={busy || !postText.trim()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-400/50 bg-indigo-500/20 text-indigo-200 font-semibold py-2"
                >
                  <Link2 className="w-4 h-4" /> Post to Facebook
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
