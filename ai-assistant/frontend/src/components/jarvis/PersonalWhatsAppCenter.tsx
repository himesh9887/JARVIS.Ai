import { useEffect, useState } from 'react';
import {
  CheckCircle2, Clock, ExternalLink, FileText, Globe, Mic, Paperclip,
  Plus, Shield, Sparkles, Star, Trash2, UserCheck, Volume2, X,
} from 'lucide-react';
import { api, synthesizeTts } from '../../services/api';
import { detectRuntimePlatform, openWhatsAppChatSafe } from '../../utils/nativeBridge';

type SubTab = 'compose' | 'contacts' | 'analyze' | 'privacy';

export default function PersonalWhatsAppCenter() {
  const platform = detectRuntimePlatform();
  const [subTab, setSubTab] = useState<SubTab>('compose');
  const [mode, setMode] = useState<'approval' | 'smart_assist'>('approval');
  const [overview, setOverview] = useState<{
    contacts: any[];
    drafts: any[];
    templates: any[];
    rules: any[];
    followups: any[];
    permissions: any;
    audit: any[];
  } | null>(null);

  // App Availability Status (strictly separated from account auth!)
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  const waInstalled = platform === 'android-native'
    ? Boolean(bridge?.isPackageInstalled?.('com.whatsapp') || bridge?.isPackageInstalled?.('com.whatsapp.w4b'))
    : true;
  const appStatus = platform === 'android-native'
    ? (waInstalled ? 'WHATSAPP_INSTALLED' : 'WHATSAPP_NOT_INSTALLED')
    : 'LAUNCH_AVAILABLE';

  // Composer State
  const [recipientName, setRecipientName] = useState('');
  const [phone, setPhone] = useState('');
  const [topic, setTopic] = useState('');
  const [language, setLanguage] = useState<'hi' | 'en' | 'hinglish'>('hinglish');
  const [tone, setTone] = useState<'professional' | 'friendly' | 'formal' | 'short' | 'detailed'>('friendly');
  const [category, setCategory] = useState<'birthday' | 'meeting' | 'followup' | 'apology' | 'thankyou' | 'business' | 'project_update' | 'custom'>('custom');
  const [destinationApp, setDestinationApp] = useState<'whatsapp' | 'whatsapp_business'>('whatsapp');
  const [activeDraft, setActiveDraft] = useState<any>(null);
  const [editedText, setEditedText] = useState('');
  const [composing, setComposing] = useState(false);
  const [attachment, setAttachment] = useState<{ name: string; size: number; type: string } | null>(null);
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState('');

  // Voice & TTS State
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  // Contacts & Rules State
  const [contactSearch, setContactSearch] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [newContactCat, setNewContactCat] = useState('family');
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleTone, setNewRuleTone] = useState<'friendly' | 'professional' | 'formal' | 'short' | 'detailed'>('friendly');
  const [newRuleLang, setNewRuleLang] = useState<'hi' | 'en' | 'hinglish'>('hinglish');

  // Analyze & Follow-up State
  const [pasteText, setPasteText] = useState('');
  const [analysis, setAnalysis] = useState<any>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [remText, setRemText] = useState('');
  const [remMins, setRemMins] = useState(60);

  async function loadOverview() {
    try {
      const data = await api.personalWaOverview();
      setOverview(data);
    } catch { /* ignore */ }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  async function handleCompose(translateOnly = false) {
    if (!recipientName.trim()) { setErr('Recipient name daalein.'); return; }
    if (!topic.trim() && !editedText.trim()) { setErr('Message topic ya text likhein.'); return; }
    setComposing(true);
    setErr('');
    setNotice('');
    try {
      const res = await api.personalWaCompose({
        recipientName: recipientName.trim(),
        phone: phone.trim(),
        topic: topic.trim() || editedText.trim(),
        language,
        tone,
        category,
        destinationApp,
        mode,
        ...(translateOnly && editedText.trim() ? { translateFromText: editedText.trim() } : {}),
      });
      setActiveDraft(res.draft);
      setEditedText(res.draft?.draft_text || '');
    } catch (e: any) {
      setErr(e?.message || 'Draft generate nahi ho paaya.');
    } finally {
      setComposing(false);
    }
  }

  async function handleConfirmAndOpen() {
    if (!activeDraft) return;
    setErr('');
    try {
      const res = await api.personalWaConfirmDraft(activeDraft.id, editedText);
      const digits = (res.draft?.phone_digits || phone).replace(/[^\d]/g, '');
      openWhatsAppChatSafe(digits, editedText, destinationApp === 'whatsapp_business');
      setNotice(res.deliveryNote);
      setActiveDraft(res.draft);
      await loadOverview();
    } catch (e: any) {
      setErr(e?.message || 'Confirm failed.');
    }
  }

  async function handleCancelDraft() {
    if (!activeDraft) return;
    await api.personalWaCancelDraft(activeDraft.id).catch(() => {});
    setActiveDraft(null);
    setEditedText('');
    setNotice('Draft cancelled.');
    await loadOverview();
  }

  function handleVoiceCommand() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { setErr('Speech recognition is not supported on this browser.'); return; }
    const rec = new SR();
    rec.lang = language === 'en' ? 'en-IN' : 'hi-IN';
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (ev: any) => {
      const spoken = String(ev?.results?.[0]?.[0]?.transcript || '').trim();
      setListening(false);
      if (!spoken) return;
      if (/whatsapp\s*kholo|open\s*whatsapp/i.test(spoken)) {
        openWhatsAppChatSafe('', '', destinationApp === 'whatsapp_business');
        setNotice('WhatsApp opened. Please select chat & send manually.');
        return;
      }
      setTopic(spoken);
      setNotice(`Voice captured: "${spoken}". Click Generate Draft to preview.`);
    };
    rec.onerror = () => { setListening(false); setErr('Microphone permission denied or unavailable.'); };
    rec.onend = () => setListening(false);
    rec.start();
  }

  async function handleReadAloud() {
    if (!editedText.trim()) return;
    setSpeaking(true);
    try {
      const { blob } = await synthesizeTts({ text: editedText.trim() });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => { setSpeaking(false); URL.revokeObjectURL(url); };
      await audio.play();
    } catch {
      setSpeaking(false);
    }
  }

  const filteredContacts = (overview?.contacts || []).filter((c) => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return true;
    return String(c.contact_name || '').toLowerCase().includes(q) || String(c.phone_digits || '').includes(q);
  });

  return (
    <div className="space-y-4">
      {/* Honest App & Platform Status Bar */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-white">Personal WhatsApp Assistant</span>
            <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
              appStatus === 'WHATSAPP_NOT_INSTALLED'
                ? 'border-red-500/40 bg-red-500/15 text-red-200'
                : 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
            }`}>
              {appStatus}
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full border border-white/10 bg-white/5 text-slate-300">
              LINKED_DEVICE_STATUS_UNKNOWN
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            Approval &amp; Smart Assist Mode — JARVIS drafts &amp; opens WhatsApp; aap khud Send press karte hain (zero scraping/unofficial automation).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setMode('approval')}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition ${
              mode === 'approval' ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100' : 'border-white/10 text-slate-400'
            }`}
          >
            Approval Mode
          </button>
          <button
            onClick={() => setMode('smart_assist')}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition ${
              mode === 'smart_assist' ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100' : 'border-white/10 text-slate-400'
            }`}
          >
            Smart Assist
          </button>
          <button
            onClick={() => openWhatsAppChatSafe('', '', destinationApp === 'whatsapp_business')}
            className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/20 border border-emerald-400/40 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open WhatsApp
          </button>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap gap-1.5">
        {([
          { id: 'compose', label: 'Compose & Preview' },
          { id: 'contacts', label: `Contacts & Rules (${overview?.contacts?.length || 0})` },
          { id: 'analyze', label: 'Analyze & Templates' },
          { id: 'privacy', label: 'Reminders, Privacy & Audit' },
        ] as Array<{ id: SubTab; label: string }>).map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`rounded-xl px-3 py-1.5 text-xs font-medium border transition ${
              subTab === t.id
                ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {err && <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-200">{err}</div>}
      {notice && <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">{notice}</div>}

      {/* TAB 1: COMPOSE & APPROVAL */}
      {subTab === 'compose' && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              placeholder="Recipient Name (e.g. Rahul)"
              className="rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone Number (e.g. 9876543210)"
              className="rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <select value={language} onChange={(e) => setLanguage(e.target.value as any)} className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-2 text-xs text-white">
              <option value="hinglish">Hinglish</option>
              <option value="hi">Hindi</option>
              <option value="en">English</option>
            </select>
            <select value={tone} onChange={(e) => setTone(e.target.value as any)} className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-2 text-xs text-white">
              <option value="friendly">Friendly</option>
              <option value="professional">Professional</option>
              <option value="formal">Formal</option>
              <option value="short">Short Reply</option>
              <option value="detailed">Detailed</option>
            </select>
            <select value={category} onChange={(e) => setCategory(e.target.value as any)} className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-2 text-xs text-white">
              <option value="custom">Custom</option>
              <option value="meeting">Meeting</option>
              <option value="followup">Follow-up</option>
              <option value="business">Business</option>
              <option value="project_update">Project Update</option>
              <option value="birthday">Birthday</option>
              <option value="apology">Apology</option>
              <option value="thankyou">Thank You</option>
            </select>
            <select value={destinationApp} onChange={(e) => setDestinationApp(e.target.value as any)} className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-2 text-xs text-white">
              <option value="whatsapp">WhatsApp</option>
              <option value="whatsapp_business">WhatsApp Business</option>
            </select>
          </div>

          <div className="flex gap-2">
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Kya likhna hai? (e.g. Use batao main 10 min mein aa raha hoon)"
              className="flex-1 min-w-0 rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
            />
            <button
              onClick={handleVoiceCommand}
              className={`rounded-xl border px-3 py-2 text-xs ${listening ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200 animate-pulse' : 'border-white/10 text-slate-300'}`}
              title="Voice command"
            >
              <Mic className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void handleCompose(false)}
              disabled={composing}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 text-zinc-950 font-semibold px-4 py-2 text-xs disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" /> {composing ? 'Generating...' : 'Generate AI Draft'}
            </button>
            {editedText.trim() && (
              <button
                onClick={() => void handleCompose(true)}
                disabled={composing}
                className="inline-flex items-center gap-1 rounded-xl border border-indigo-400/40 bg-indigo-500/15 text-indigo-200 px-3 py-2 text-xs"
              >
                <Globe className="w-3.5 h-3.5" /> Convert / Translate
              </button>
            )}
            <label className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-slate-300 cursor-pointer hover:bg-white/[0.08]">
              <Paperclip className="w-3.5 h-3.5" /> Attach File
              <input
                type="file"
                accept=".pdf,image/*,video/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setAttachment({ name: f.name, size: f.size, type: f.type || 'file' });
                }}
              />
            </label>
          </div>

          {attachment && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-300 flex items-center justify-between">
              <span>📎 {attachment.name} ({(attachment.size / 1024).toFixed(1)} KB)</span>
              <button onClick={() => setAttachment(null)} className="text-slate-400 hover:text-white"><X className="w-3.5 h-3.5" /></button>
            </div>
          )}

          {/* Approval Preview Card */}
          {(activeDraft || editedText) && (
            <div className="rounded-2xl border border-cyan-400/35 bg-[#080c14] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>To: <strong className="text-white">{activeDraft?.recipient_name || recipientName}</strong> {activeDraft?.masked_phone ? `(${activeDraft.masked_phone})` : ''}</span>
                <span>{language.toUpperCase()} · {tone} · {destinationApp === 'whatsapp_business' ? 'WhatsApp Business' : 'WhatsApp'}</span>
              </div>
              <textarea
                rows={4}
                value={editedText}
                onChange={(e) => setEditedText(e.target.value)}
                className="w-full rounded-xl bg-[#0f1624] border border-white/10 p-3 text-xs text-white outline-none focus:border-cyan-400"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleConfirmAndOpen}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-semibold px-4 py-2 text-xs"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Confirm &amp; Open WhatsApp
                </button>
                <button
                  onClick={handleReadAloud}
                  disabled={speaking}
                  className="inline-flex items-center gap-1 rounded-xl border border-white/15 px-3 py-2 text-xs text-slate-200"
                >
                  <Volume2 className="w-3.5 h-3.5" /> {speaking ? 'Speaking...' : 'Read Aloud'}
                </button>
                <button
                  onClick={handleCancelDraft}
                  className="inline-flex items-center gap-1 rounded-xl border border-red-500/35 text-red-200 px-3 py-2 text-xs"
                >
                  <X className="w-3.5 h-3.5" /> Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CONTACTS & SMART RULES */}
      {subTab === 'contacts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-4 space-y-3">
            <h4 className="text-xs font-bold text-white flex items-center gap-1.5"><UserCheck className="w-4 h-4 text-cyan-300" /> Saved Contact Preferences</h4>
            <input
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              placeholder="Search contacts by name or number..."
              className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs text-white"
            />
            <div className="grid grid-cols-3 gap-1.5">
              <input value={newContactName} onChange={(e) => setNewContactName(e.target.value)} placeholder="Name" className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-1.5 text-xs text-white" />
              <input value={newContactPhone} onChange={(e) => setNewContactPhone(e.target.value)} placeholder="Phone" className="rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-1.5 text-xs text-white" />
              <button
                onClick={async () => {
                  if (!newContactName.trim()) return;
                  await api.personalWaSaveContact({ contactName: newContactName, phone: newContactPhone, category: newContactCat, preferredLanguage: language, preferredTone: tone });
                  setNewContactName(''); setNewContactPhone('');
                  await loadOverview();
                }}
                className="rounded-xl bg-cyan-400 text-zinc-950 font-semibold text-xs px-2.5 py-1.5"
              >
                + Save
              </button>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {filteredContacts.map((c) => (
                <div key={c.id} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <button
                    onClick={() => {
                      setRecipientName(c.contact_name);
                      setPhone(c.phone_digits || '');
                      setLanguage(c.preferred_language || 'hinglish');
                      setTone(c.preferred_tone || 'friendly');
                      setSubTab('compose');
                    }}
                    className="text-left min-w-0 flex-1"
                  >
                    <div className="font-semibold text-white truncate flex items-center gap-1">
                      {c.is_favorite ? <Star className="w-3 h-3 text-amber-300 fill-amber-300" /> : null}
                      {c.contact_name} <span className="text-[10px] text-slate-400">{c.masked_phone}</span>
                    </div>
                    <div className="text-[10px] text-slate-400">{c.category} · {c.preferred_language} · {c.preferred_tone}</div>
                  </button>
                  <button onClick={async () => { await api.personalWaDeleteContact(c.id); await loadOverview(); }} className="text-slate-400 hover:text-red-300">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-4 space-y-3">
            <h4 className="text-xs font-bold text-white">Smart Assist Draft Rules</h4>
            <div className="flex flex-wrap gap-1.5">
              <input value={newRuleName} onChange={(e) => setNewRuleName(e.target.value)} placeholder="Rule name (e.g. Family Friendly)" className="flex-1 min-w-0 rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-1.5 text-xs text-white" />
              <select value={newRuleLang} onChange={(e) => setNewRuleLang(e.target.value as any)} className="rounded-xl bg-[#080c14] border border-white/10 px-2 py-1.5 text-xs text-white">
                <option value="hinglish">Hinglish</option><option value="hi">Hindi</option><option value="en">English</option>
              </select>
              <select value={newRuleTone} onChange={(e) => setNewRuleTone(e.target.value as any)} className="rounded-xl bg-[#080c14] border border-white/10 px-2 py-1.5 text-xs text-white">
                <option value="friendly">Friendly</option><option value="professional">Professional</option><option value="short">Short</option>
              </select>
              <button
                onClick={async () => {
                  if (!newRuleName.trim()) return;
                  await api.personalWaSaveRule({ ruleName: newRuleName, targetLanguage: newRuleLang, targetTone: newRuleTone, contactCategory: newContactCat });
                  setNewRuleName('');
                  await loadOverview();
                }}
                className="rounded-xl bg-emerald-400 text-zinc-950 font-semibold text-xs px-3 py-1.5"
              >
                + Rule
              </button>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {(overview?.rules || []).map((r) => (
                <div key={r.id} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-white">{r.rule_name}</div>
                    <div className="text-[10px] text-slate-400">{r.target_language} · {r.target_tone} · Quiet {r.quiet_hours_start}-{r.quiet_hours_end}</div>
                  </div>
                  <button onClick={async () => { await api.personalWaDeleteRule(r.id); await loadOverview(); }} className="text-slate-400 hover:text-red-300">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SAFE MESSAGE ANALYZER & TEMPLATES */}
      {subTab === 'analyze' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-4 space-y-3">
            <h4 className="text-xs font-bold text-white flex items-center gap-1.5"><FileText className="w-4 h-4 text-cyan-300" /> Safe Message / Chat Export Analyzer</h4>
            <textarea
              rows={4}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste a WhatsApp message or authorized exported chat text here..."
              className="w-full rounded-xl bg-[#080c14] border border-white/10 p-3 text-xs text-white"
            />
            <button
              disabled={analyzing}
              onClick={async () => {
                if (!pasteText.trim()) return;
                setAnalyzing(true);
                try {
                  const res = await api.personalWaAnalyze(pasteText, 'User Pasted Content');
                  setAnalysis(res);
                  if (res.suggestedReply) setEditedText(res.suggestedReply);
                } catch (e: any) {
                  setErr(e?.message || 'Analyze failed');
                } finally { setAnalyzing(false); }
              }}
              className="rounded-xl bg-cyan-400 text-zinc-950 font-semibold px-4 py-2 text-xs"
            >
              {analyzing ? 'Analyzing...' : 'Summarize & Extract Tasks'}
            </button>
            {analysis && (
              <div className="rounded-xl border border-cyan-400/30 bg-[#080c14] p-3 space-y-2 text-xs text-slate-200">
                <div><strong>Summary:</strong> {analysis.summary}</div>
                {analysis.datesAndTasks?.length > 0 && <div><strong>Tasks/Dates:</strong> {analysis.datesAndTasks.join(' · ')}</div>}
                {analysis.suggestedReply && (
                  <button onClick={() => setSubTab('compose')} className="text-cyan-300 underline text-[11px]">
                    Open Suggested Reply in Composer →
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-4 space-y-3">
            <h4 className="text-xs font-bold text-white">Message Templates</h4>
            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {(overview?.templates || []).map((tpl) => (
                <div key={tpl.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5 flex items-start justify-between gap-2 text-xs">
                  <button
                    onClick={() => { setEditedText(tpl.body); setLanguage(tpl.language); setTone(tpl.tone); setSubTab('compose'); }}
                    className="text-left flex-1"
                  >
                    <div className="font-semibold text-white">{tpl.title} <span className="text-[10px] text-slate-400">({tpl.language})</span></div>
                    <div className="text-[11px] text-slate-300 line-clamp-2">{tpl.body}</div>
                  </button>
                  <button onClick={async () => { await api.personalWaDeleteTemplate(tpl.id); await loadOverview(); }} className="text-slate-400 hover:text-red-300">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: FOLLOW-UP REMINDERS, PRIVACY & AUDIT */}
      {subTab === 'privacy' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-4 space-y-3">
            <h4 className="text-xs font-bold text-white flex items-center gap-1.5"><Clock className="w-4 h-4 text-amber-300" /> Follow-up Reminders</h4>
            <div className="flex gap-1.5">
              <input value={remText} onChange={(e) => setRemText(e.target.value)} placeholder="e.g. Rahul ko call karna yaad dilana" className="flex-1 rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-1.5 text-xs text-white" />
              <input type="number" min={1} value={remMins} onChange={(e) => setRemMins(Number(e.target.value || 60))} className="w-20 rounded-xl bg-[#080c14] border border-white/10 px-2 py-1.5 text-xs text-white" />
              <button
                onClick={async () => {
                  if (!remText.trim()) return;
                  await api.personalWaCreateFollowup({ contactName: recipientName || 'Contact', phone, taskText: remText, delayMinutes: remMins });
                  setRemText('');
                  await loadOverview();
                }}
                className="rounded-xl bg-amber-400 text-zinc-950 font-semibold px-3 py-1.5 text-xs"
              >
                <Plus className="w-3.5 h-3.5 inline" /> Add
              </button>
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {(overview?.followups || []).map((f) => (
                <div key={f.id} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
                  <div className="font-semibold text-white">{f.contact_name}: {f.task_text}</div>
                  <div className="text-[10px] text-slate-400">Due: {new Date(f.due_at).toLocaleString()}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#0f1624]/90 p-4 space-y-3">
            <h4 className="text-xs font-bold text-white flex items-center gap-1.5"><Shield className="w-4 h-4 text-emerald-300" /> Privacy, Permissions &amp; Audit</h4>
            <div className="flex flex-wrap gap-2">
              {(['contacts_enabled', 'mic_enabled', 'notifications_enabled', 'files_enabled'] as const).map((k) => {
                const active = Boolean(overview?.permissions?.[k]);
                return (
                  <button
                    key={k}
                    onClick={async () => { await api.personalWaUpdatePermissions({ [k]: !active }); await loadOverview(); }}
                    className={`rounded-xl px-2.5 py-1 text-[11px] border ${active ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200' : 'border-white/10 text-slate-400'}`}
                  >
                    {k.replace('_enabled', '')}: {active ? 'ON' : 'OFF'}
                  </button>
                );
              })}
            </div>
            <div className="max-h-32 overflow-y-auto space-y-1 text-[10px] font-mono text-slate-400">
              {(overview?.audit || []).slice(0, 12).map((a) => (
                <div key={a.id}>[{a.action_type}] {a.summary}</div>
              ))}
            </div>
            <button
              onClick={async () => { await api.personalWaDeleteData(); await loadOverview(); setNotice('Personal WhatsApp assistant data deleted.'); }}
              className="rounded-xl border border-red-500/40 bg-red-500/10 text-red-200 px-3 py-1.5 text-xs"
            >
              Delete All Personal WhatsApp Data
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
