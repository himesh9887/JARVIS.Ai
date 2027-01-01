import { useEffect, useState } from 'react';
import { MessageCircle, QrCode, RefreshCw, Send, CheckCircle2, XCircle, Power, Sparkles, ShieldCheck } from 'lucide-react';
import { api } from '../../services/api';
import PersonalWhatsAppCenter from './PersonalWhatsAppCenter';

export default function JarvisWhatsAppPanel({ onPendingChange }: { onPendingChange?: (count: number) => void }) {
  const [wa, setWa] = useState<{
    status: 'disconnected' | 'connecting' | 'qr' | 'connected';
    connectionState?: 'CONNECTED' | 'CONNECTING' | 'TEMPORARILY_DISCONNECTED' | 'AUTHENTICATION_REQUIRED' | 'LOGGED_OUT' | 'ERROR';
    qrDataUrl: string | null;
    pairingCode?: string | null;
    phone: string | null;
    pushName: string | null;
    lastError: string | null;
    autoReply: boolean;
    pendingCount: number;
  } | null>(null);
  const [inbox, setInbox] = useState<any[]>([]);
  const [protectedChats, setProtectedChats] = useState<any[]>([]);
  const [protTarget, setProtTarget] = useState('');
  const [protKind, setProtKind] = useState<'archived' | 'locked'>('locked');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [pairPhone, setPairPhone] = useState('');
  const [pairBusy, setPairBusy] = useState(false);
  const [pairCode, setPairCode] = useState('');
  const [availBusy, setAvailBusy] = useState(false);
  const [availNote, setAvailNote] = useState('');
  const [availSaving, setAvailSaving] = useState(false);
  const [waModeTab, setWaModeTab] = useState<'live' | 'personal'>('live');

  async function refresh() {
    try {
      const [st, ib, pr, av] = await Promise.all([
        api.jarvisWhatsappStatus(),
        api.jarvisWhatsappInbox(),
        api.jarvisWhatsappProtected().catch(() => ({ protectedChats: [] })),
        api.jarvisWhatsappAvailability().catch(() => ({ busy: false, note: '' })),
      ]);
      setWa(st);
      setInbox(ib.inbox || []);
      setProtectedChats(pr.protectedChats || []);
      setAvailBusy(Boolean(av.busy));
      if (av.note && !availNote) setAvailNote(av.note);
      onPendingChange?.(st.pendingCount || 0);
    } catch { /* ignore */ }
  }

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 4000);
    return () => clearInterval(timer);
  }, []);

  async function handleReconnect() {
    setConnecting(true);
    setErrMsg('');
    try {
      await api.jarvisWhatsappReconnect();
      await refresh();
    } catch (e: any) {
      setErrMsg(e?.message || 'Could not reconnect WhatsApp.');
    } finally {
      setConnecting(false);
    }
  }

  async function handleConnect() {
    setConnecting(true);
    setErrMsg('');
    try {
      await api.jarvisWhatsappConnect();
      await refresh();
    } catch (e: any) {
      setErrMsg(e?.message || 'Could not start WhatsApp link.');
    } finally {
      setConnecting(false);
    }
  }

  async function handleApprove(item: any) {
    setBusyId(item.id);
    setErrMsg('');
    try {
      const custom = drafts[item.id] !== undefined ? drafts[item.id] : item.suggested_reply;
      await api.jarvisWhatsappApprove(item.id, custom);
      await refresh();
    } catch (e: any) {
      setErrMsg(e?.message || 'Send failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSkip(id: string) {
    setBusyId(id);
    try {
      await api.jarvisWhatsappSkip(id);
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleAutoReply() {
    setErrMsg('');
    try {
      await api.jarvisWhatsappAutoReply(!wa?.autoReply);
      await refresh();
    } catch (e: any) {
      setErrMsg(e?.message || 'Could not update Reply Mode.');
    }
  }

  const pending = inbox.filter((m) => m.status === 'pending_approval');
  const history = inbox.filter((m) => m.status !== 'pending_approval');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setWaModeTab('live')}
          className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold border transition ${
            waModeTab === 'live'
              ? 'border-cyan-400/55 bg-cyan-500/20 text-cyan-100'
              : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
          }`}
        >
          WhatsApp Live Link &amp; Auto-Reply
        </button>
        <button
          onClick={() => setWaModeTab('personal')}
          className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold border transition ${
            waModeTab === 'personal'
              ? 'border-emerald-400/55 bg-emerald-500/20 text-emerald-100'
              : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
          }`}
        >
          Personal Assistant (Approval &amp; Smart Assist)
        </button>
      </div>

      {waModeTab === 'personal' ? (
        <PersonalWhatsAppCenter />
      ) : (
        <>
      {errMsg && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 flex items-center justify-between">
          <span>{errMsg}</span>
          <button onClick={() => setErrMsg('')} className="text-red-300 hover:text-white">×</button>
        </div>
      )}

      {/* Connection & Mode Header Card */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-5 space-y-4 shadow-xl shadow-black/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl border flex items-center justify-center ${
              wa?.status === 'connected'
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                : 'border-cyan-400/35 bg-cyan-500/10 text-cyan-300'
            }`}>
              <MessageCircle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                WhatsApp Live Link
                <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border ${
                  wa?.connectionState === 'CONNECTED' || wa?.status === 'connected'
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : wa?.connectionState === 'AUTHENTICATION_REQUIRED' || wa?.status === 'qr'
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : wa?.connectionState === 'LOGGED_OUT' || wa?.connectionState === 'ERROR'
                        ? 'border-red-500/40 bg-red-500/15 text-red-300'
                        : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
                }`}>
                  {wa?.connectionState || wa?.status || 'CONNECTING'}
                </span>
              </h3>
              <p className="text-xs text-slate-400">
                {wa?.connectionState === 'CONNECTED' || wa?.status === 'connected'
                  ? `Connected as ${wa.pushName || 'User'} (+${wa.phone || ''}) — incoming messages par JARVIS AI reply draft karega.`
                  : wa?.connectionState === 'TEMPORARILY_DISCONNECTED' || wa?.connectionState === 'CONNECTING'
                    ? (wa?.lastError || 'Existing WhatsApp session restore / reconnect ho raha hai (QR ki zaroorat nahi)...')
                    : wa?.connectionState === 'LOGGED_OUT'
                      ? (wa?.lastError || 'WhatsApp phone se logged out hua hai — Connect WhatsApp (QR) par click karein.')
                      : 'Apne phone ke WhatsApp se QR scan ya 8-digit code se JARVIS ko live connect karein.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => void refresh()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs text-slate-200 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
            {wa?.status === 'connected' ? (
              <button
                onClick={async () => { await api.jarvisWhatsappDisconnect(true); await refresh(); }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 hover:bg-red-500/25 px-3 py-1.5 text-xs font-semibold text-red-200 transition"
              >
                <Power className="w-3.5 h-3.5" /> Unlink
              </button>
            ) : wa?.connectionState === 'TEMPORARILY_DISCONNECTED' || wa?.connectionState === 'CONNECTING' || wa?.connectionState === 'ERROR' ? (
              <button
                onClick={handleReconnect}
                disabled={connecting}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 font-semibold px-3.5 py-1.5 text-xs transition"
              >
                <RefreshCw className="w-3.5 h-3.5" /> {connecting ? 'Reconnecting...' : 'Reconnect'}
              </button>
            ) : (
              <button
                onClick={handleConnect}
                disabled={connecting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-zinc-950 font-semibold px-3.5 py-1.5 text-xs transition"
              >
                <QrCode className="w-3.5 h-3.5" /> {connecting ? 'Starting...' : 'Connect WhatsApp (QR)'}
              </button>
            )}
          </div>
        </div>

        {/* QR Code OR Mobile Pairing Code — ONLY shown when authentication is genuinely required (never on temporary disconnect/heartbeat failure) */}
        {wa?.status !== 'connected' && (wa?.connectionState === 'AUTHENTICATION_REQUIRED' || wa?.connectionState === 'LOGGED_OUT' || wa?.status === 'qr') && (
          <div className="space-y-3">
            {/* Mobile Phone Number Pairing Code */}
            <div className="rounded-2xl border border-emerald-500/30 bg-[#080c14]/90 p-3.5 sm:p-4 space-y-2.5 text-xs">
              <div className="font-semibold text-emerald-300">
                Mobile se Link Karein (Bina QR Scan Kiye — 8-Digit Code)
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={pairPhone}
                  onChange={(e) => setPairPhone(e.target.value)}
                  placeholder="Apna WhatsApp number daalein (e.g. 9876543210)"
                  className="flex-1 min-w-0 rounded-xl bg-[#0f1624] border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-emerald-400"
                />
                <button
                  disabled={pairBusy}
                  onClick={async () => {
                    setPairBusy(true);
                    setErrMsg('');
                    try {
                      const r = await api.jarvisWhatsappPairingCode(pairPhone);
                      setPairCode(r.pairingCode || '');
                      await refresh();
                    } catch (e: any) {
                      setErrMsg(e?.message || 'Pairing code generate nahi ho paaya.');
                    } finally {
                      setPairBusy(false);
                    }
                  }}
                  className="rounded-xl bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-semibold px-4 py-2 text-xs shrink-0 disabled:opacity-50"
                >
                  {pairBusy ? 'Generating...' : 'Get 8-Digit Code'}
                </button>
              </div>
              {(pairCode || wa?.pairingCode) && (
                <div className="rounded-xl border border-emerald-400/50 bg-emerald-500/10 p-3 space-y-1.5">
                  <div className="text-[11px] text-emerald-200">WhatsApp me ye code daalein:</div>
                  <div className="text-2xl font-mono font-bold tracking-widest text-white select-all">
                    {pairCode || wa?.pairingCode}
                  </div>
                  <div className="text-[11px] text-slate-300">
                    WhatsApp → <strong>Linked Devices</strong> → <strong>Link a Device</strong> → <strong>Link with phone number instead</strong> → upar wala code enter karein.
                  </div>
                </div>
              )}
            </div>

            {wa?.qrDataUrl && (
              <div className="rounded-2xl border border-cyan-500/30 bg-[#080c14] p-4 flex flex-col sm:flex-row items-center gap-5">
                <img src={wa.qrDataUrl} alt="WhatsApp Link QR Code" className="w-48 h-48 rounded-xl bg-white p-2 shrink-0" />
                <div className="space-y-2 text-xs text-slate-300">
                  <div className="font-semibold text-cyan-300">Laptop / Dusre Phone se QR Scan Steps:</div>
                  <ol className="list-decimal list-inside space-y-1 text-slate-400">
                    <li>Apne phone me <strong>WhatsApp</strong> open karein</li>
                    <li>Menu (⋮) → <strong>Linked Devices</strong> → <strong>Link a Device</strong> par tap karein</li>
                    <li>Ye QR code scan karein (connection 5 seconds me live ho jayega)</li>
                  </ol>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Auto-Reply vs Ask-Me-First Mode Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.06] text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
            <div>
              <span className="font-semibold text-white">Reply Mode: </span>
              <span className={wa?.autoReply ? 'text-emerald-300' : 'text-amber-300'}>
                {wa?.autoReply
                  ? 'Auto-Reply ON — Har incoming personal message (known + unknown) par direct reply bhejega (Archived & Locked protected 🔒)'
                  : 'Ask Me First — Pehle yahan draft dikhakar aapse Approve/Cancel poochega'}
              </span>
            </div>
          </div>
          <button
            onClick={handleToggleAutoReply}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition shrink-0 ${
              wa?.autoReply
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
            }`}
          >
            {wa?.autoReply ? 'Switch to: Ask Me First' : 'Enable Auto-Reply'}
          </button>
        </div>
      </div>

      {/* Live Availability & Busy Memory ("Sabko bol dena busy hoon / payment kar raha hoon") */}
      <div className="liquid-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
              Live Availability &amp; Busy Memory
            </h4>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Jo aap yahan ya JARVIS ko bolenge (e.g. "Payment kar raha hoon, baad mein baat karunga"), WhatsApp par sabko wahi reply milega.
            </p>
          </div>
          <span className={`text-[10px] font-mono px-2.5 py-0.5 rounded-full border ${
            availBusy
              ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
              : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
          }`}>
            {availBusy ? 'BUSY MODE ON' : 'AVAILABLE'}
          </span>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={availNote}
            onChange={(e) => setAvailNote(e.target.value)}
            placeholder="e.g. Abhi busy hoon, payment kar raha hoon, baad mein baat karunga"
            className="flex-1 min-w-0 rounded-xl bg-[#080c14]/90 border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
          />
          <button
            disabled={availSaving}
            onClick={async () => {
              setAvailSaving(true);
              try {
                const r = await api.jarvisWhatsappSetAvailability(true, availNote || 'Abhi busy hoon, baad mein baat karunga');
                setAvailBusy(r.busy);
                setAvailNote(r.note);
              } finally { setAvailSaving(false); }
            }}
            className="rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold px-3.5 py-2 text-xs shrink-0"
          >
            Set Busy &amp; Save Memory
          </button>
          {availBusy && (
            <button
              disabled={availSaving}
              onClick={async () => {
                setAvailSaving(true);
                try {
                  const r = await api.jarvisWhatsappSetAvailability(false, '');
                  setAvailBusy(r.busy);
                  setAvailNote('');
                } finally { setAvailSaving(false); }
              }}
              className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 font-semibold px-3 py-2 text-xs shrink-0"
            >
              Free Now
            </button>
          )}
        </div>
      </div>

      {/* Pending Approvals ("Mujhse pooch kar reply kar de") */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/85 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" /> Incoming Messages Waiting for Your Approval ({pending.length})
          </h4>
        </div>

        {pending.length === 0 ? (
          <div className="rounded-xl border border-white/[0.05] bg-[#080c14] p-4 text-xs text-slate-500 text-center">
            Abhi koi pending message nahi hai. Jab koi aapke connected WhatsApp par message karega, JARVIS yahan AI reply draft karke aapse poochega!
          </div>
        ) : (
          <div className="space-y-3">
            {pending.map((item) => (
              <div key={item.id} className="rounded-2xl border border-cyan-500/30 bg-[#080c14] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="font-semibold text-white">
                    {item.sender_name || item.sender_phone}
                    <span className="ml-2 font-mono text-[10px] text-slate-500">+{item.sender_phone}</span>
                  </div>
                  <span className="text-[10px] font-mono text-amber-300">{item.created_at?.slice(11, 16) || ''}</span>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] px-3 py-2 text-xs text-slate-200">
                  <span className="text-[10px] font-mono text-slate-500 block mb-0.5">Incoming:</span>
                  {item.incoming_text}
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-mono text-cyan-300">JARVIS Suggested Reply (editable):</label>
                  <textarea
                    rows={2}
                    value={drafts[item.id] !== undefined ? drafts[item.id] : item.suggested_reply}
                    onChange={(e) => setDrafts((d) => ({ ...d, [item.id]: e.target.value }))}
                    className="w-full rounded-xl bg-[#0f1624] border border-white/10 focus:border-cyan-400/60 p-2.5 text-xs text-white outline-none"
                  />
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    onClick={() => handleSkip(item.id)}
                    disabled={busyId === item.id}
                    className="inline-flex items-center gap-1 rounded-xl border border-white/15 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/[0.06]"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Skip
                  </button>
                  <button
                    onClick={() => handleApprove(item)}
                    disabled={busyId === item.id}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-semibold px-3.5 py-1.5 text-xs"
                  >
                    <Send className="w-3.5 h-3.5" /> {busyId === item.id ? 'Sending...' : 'Approve & Send'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Protected Chats (Archived & Locked — NEVER Auto-Replied) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/85 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-amber-300">
              Protected Chats — Archived &amp; Chat Lock ({protectedChats.length})
            </h4>
            <p className="text-[11px] text-slate-400">
              Archived aur Locked chats automatic detect hote hain aur unpar kabhi reply nahi jata. Unknown numbers &amp; normal saved contacts par reply jata hai.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <input
            value={protTarget}
            onChange={(e) => setProtTarget(e.target.value)}
            placeholder="Add number or contact name to Do-Not-Reply..."
            className="flex-1 min-w-[200px] rounded-xl bg-[#080c14] border border-white/10 px-3 py-1.5 text-white outline-none"
          />
          <select value={protKind} onChange={(e) => setProtKind(e.target.value as any)} className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-1.5 text-slate-200">
            <option value="locked">Chat Lock</option>
            <option value="archived">Archived</option>
          </select>
          <button
            onClick={async () => {
              if (!protTarget.trim()) return;
              const r = await api.jarvisWhatsappAddProtected(protTarget.trim(), protKind);
              setProtectedChats(r.protectedChats || []);
              setProtTarget('');
            }}
            className="rounded-xl bg-amber-400 text-zinc-950 font-semibold px-3.5 py-1.5"
          >
            Protect
          </button>
        </div>
        {protectedChats.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {protectedChats.map((c) => (
              <span key={c.jid} className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200">
                <span className="uppercase font-mono text-[9px] text-amber-400">{c.kind}</span>
                <span>{c.label || c.jid.split('@')[0]}</span>
                <button
                  onClick={async () => {
                    const r = await api.jarvisWhatsappRemoveProtected(c.jid);
                    setProtectedChats(r.protectedChats || []);
                  }}
                  className="text-amber-300 hover:text-white ml-0.5"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Recent Sent / Auto-Sent Replies */}
      {history.length > 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/85 p-5 space-y-2.5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Recent WhatsApp Activity</h4>
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {history.map((item) => (
              <div key={item.id} className="rounded-xl border border-white/[0.05] bg-[#080c14] px-3.5 py-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-200">{item.sender_name || item.sender_phone}</span>
                  <span className={`inline-flex items-center gap-1 text-[10px] font-mono ${
                    item.status === 'skipped' ? 'text-slate-500' : 'text-emerald-400'
                  }`}>
                    <CheckCircle2 className="w-3 h-3" /> {item.status}
                  </span>
                </div>
                <div className="text-slate-400 truncate">In: {item.incoming_text}</div>
                {item.final_reply && <div className="text-cyan-300 truncate">Reply: {item.final_reply}</div>}
              </div>
            ))}
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
