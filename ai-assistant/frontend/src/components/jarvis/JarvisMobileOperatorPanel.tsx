import { useEffect, useState } from 'react';
import {
  Smartphone, ShieldCheck, MessageCircle, Phone, MessageSquare, Camera, Image as ImageIcon,
  MapPin, Wifi, Bluetooth, HardDrive, Bell, Clock, FileText, RefreshCw, ExternalLink,
  AlertTriangle, CheckCircle2, XCircle, HelpCircle, Lock, Trash2, Play,
} from 'lucide-react';
import { api } from '../../services/api';
import {
  checkAllMobilePermissions,
  detectRuntimePlatform,
  importBulkContacts,
  openNativeSettings,
  requestAllMobilePermissions,
  requestMobilePermission,
  setMobileTorch,
  type MobilePermissionInfo,
} from '../../utils/nativeBridge';

export default function JarvisMobileOperatorPanel({
  onRunPrompt,
}: {
  onRunPrompt: (prompt: string) => void;
}) {
  const platform = detectRuntimePlatform();
  const [perms, setPerms] = useState<MobilePermissionInfo[]>([]);
  const [permNotice, setPermNotice] = useState('');
  const [battery, setBattery] = useState<{ percent: number; charging: boolean } | null>(null);
  const [storage, setStorage] = useState<{ usedMb: number; quotaMb: number } | null>(null);
  const [networkInfo, setNetworkInfo] = useState<{ online: boolean; type: string }>({
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    type: (navigator as any)?.connection?.effectiveType || 'unknown',
  });

  // Quick operator inputs
  const [waPhone, setWaPhone] = useState('');
  const [waText, setWaText] = useState('');
  const [waBusiness, setWaBusiness] = useState(false);
  const [callPhone, setCallPhone] = useState('');
  const [smsPhone, setSmsPhone] = useState('');
  const [smsBody, setSmsBody] = useState('');
  const [mapsQuery, setMapsQuery] = useState('');
  const [locationResult, setLocationResult] = useState<string>('');
  const [mediaPreview, setMediaPreview] = useState<{ name: string; dataUrl?: string } | null>(null);
  const [imageAnalysis, setImageAnalysis] = useState('');
  const [waTone, setWaTone] = useState<'personal' | 'professional' | 'birthday' | 'translate'>('personal');
  const [waLang, setWaLang] = useState<'hinglish' | 'hi' | 'en'>('hinglish');
  const [devices, setDevices] = useState<any[]>([]);
  const [handoffText, setHandoffText] = useState('');
  const [history, setHistory] = useState<any[]>([]);
  const [notifConsent, setNotifConsent] = useState<boolean>(() => {
    try { return localStorage.getItem('jarvis_notif_listener_consent') === '1'; } catch { return false; }
  });

  const [mobileFlows, setMobileFlows] = useState([
    { id: 'morning_schedule', title: 'Morning Schedule Briefing', desc: 'Read daily schedule at selected time', enabled: false, prompt: 'Read my personal tasks and today schedule' },
    { id: 'trip_nav', title: 'Trip Navigation Shortcut', desc: 'Open Google Maps navigation for saved trip', enabled: false, prompt: 'open maps India Gate New Delhi' },
    { id: 'study_mode', title: 'Study Mode Helper', desc: 'Open Education Studio & focus timer (25 min)', enabled: false, prompt: 'set a timer for 25 minutes' },
    { id: 'bedtime_dnd', title: 'Bedtime DND Reminder', desc: 'Remind to enable Do Not Disturb at night', enabled: false, prompt: 'Remind me at 11 PM to enable Do Not Disturb' },
    { id: 'doc_summary', title: 'Document Upload Summarize', desc: 'Summarize selected PDF/document automatically', enabled: true, prompt: 'summarize document' },
  ]);

  async function refreshAll() {
    const p = await checkAllMobilePermissions();
    setPerms(p);
    api.jarvisMobileHistory().then((r) => setHistory(r.actions || [])).catch(() => {});
    api.jarvisDevices().then((r) => setDevices(r.devices || [])).catch(() => {});
    if ('storage' in navigator && navigator.storage?.estimate) {
      navigator.storage.estimate().then((est) => {
        setStorage({
          usedMb: Math.round((est.usage || 0) / (1024 * 1024)),
          quotaMb: Math.round((est.quota || 0) / (1024 * 1024)),
        });
      }).catch(() => {});
    }
  }

  useEffect(() => {
    void refreshAll();
    const onVis = () => { if (document.visibilityState === 'visible') void refreshAll(); };
    const onNet = () => setNetworkInfo({ online: navigator.onLine, type: (navigator as any)?.connection?.effectiveType || 'unknown' });
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    if ('getBattery' in navigator) {
      (navigator as any).getBattery().then((b: any) => {
        setBattery({ percent: Math.round((b.level ?? 1) * 100), charging: Boolean(b.charging) });
      }).catch(() => {});
    }
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
    };
  }, []);

  async function logAction(actionType: string, label: string, status: 'success' | 'failed' | 'blocked' | 'cancelled', detail = '') {
    await api.jarvisMobileActionResult({ actionType, label, status, detail, platform }).catch(() => {});
    void refreshAll();
  }

  async function handleWhatsAppOpen(withDraft: boolean) {
    try {
      const link = await api.jarvisMobileWhatsappLink(waPhone, withDraft ? waText : '', waBusiness);
      const bridge = window.AuraAndroidBridge;
      if (bridge?.openWhatsAppChat) {
        const ok = bridge.openWhatsAppChat(waPhone.replace(/[^\d]/g, ''), withDraft ? waText : '', waBusiness);
        setPermNotice(ok ? 'WhatsApp opened with draft — tap Send inside WhatsApp.' : 'WhatsApp app is not installed on this device.');
        await logAction('PREPARE_WHATSAPP_MESSAGE', `WhatsApp ${link.phone || 'App'}`, ok ? 'success' : 'failed', ok ? 'Opened via native bridge' : 'Not installed');
      } else {
        window.open?.(link.webUrl, '_blank', 'noopener,noreferrer');
        setPermNotice('WhatsApp link opened — tap Send inside WhatsApp to deliver (we never claim sent without confirmation).');
        await logAction('PREPARE_WHATSAPP_MESSAGE', `WhatsApp ${link.phone || 'App'}`, 'success', 'Opened wa.me deep link');
      }
    } catch (e: any) {
      setPermNotice(e?.message || 'Invalid phone number.');
      await logAction('PREPARE_WHATSAPP_MESSAGE', 'WhatsApp', 'failed', e?.message || 'Invalid phone');
    }
  }

  async function handleDial() {
    const clean = callPhone.replace(/[^\d+]/g, '');
    if (clean.length < 10) { setPermNotice('Enter a valid 10+ digit phone number.'); return; }
    if (!window.confirm(`Open dialer for ${clean}?`)) {
      await logAction('OPEN_DIALER', `Dial ${clean}`, 'cancelled', 'User cancelled confirmation');
      return;
    }
    if (window.AuraAndroidBridge?.openDialer) {
      window.AuraAndroidBridge.openDialer(clean);
    } else {
      window.location.href = `tel:${clean}`;
    }
    await logAction('OPEN_DIALER', `Dial ${clean}`, 'success', 'Opened system dialer');
  }

  async function handleSmsDraft() {
    const clean = smsPhone.replace(/[^\d+]/g, '');
    if (!window.confirm(`Open native SMS composer${clean ? ` for ${clean}` : ''}? (SMS is never sent silently)`)) {
      await logAction('PREPARE_SMS', 'SMS Draft', 'cancelled', 'User cancelled');
      return;
    }
    if (window.AuraAndroidBridge?.prepareSms) {
      window.AuraAndroidBridge.prepareSms(clean, smsBody);
    } else {
      window.location.href = `sms:${clean}${smsBody ? `?body=${encodeURIComponent(smsBody)}` : ''}`;
    }
    await logAction('PREPARE_SMS', `SMS ${clean || 'Draft'}`, 'success', 'Opened native SMS composer');
  }

  async function handleGetLocation() {
    if (!('geolocation' in navigator)) { setLocationResult('Geolocation not supported.'); return; }
    setLocationResult('Fetching foreground location...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`;
        setLocationResult(`Lat/Lng: ${coords}`);
        await logAction('GET_LOCATION', 'Current Location', 'success', coords);
      },
      async (err) => {
        setLocationResult(`Location error: ${err.message}`);
        await logAction('GET_LOCATION', 'Current Location', 'failed', err.message);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  const badge = (st: MobilePermissionInfo['status']) => {
    if (st === 'granted') return <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"><CheckCircle2 className="w-3 h-3" /> Granted</span>;
    if (st === 'denied') return <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/30"><XCircle className="w-3 h-3" /> Denied</span>;
    if (st === 'restricted') return <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30"><Lock className="w-3 h-3" /> Restricted</span>;
    return <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-300 border border-slate-500/30"><HelpCircle className="w-3 h-3" /> Not Requested</span>;
  };

  return (
    <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-4 md:p-6 space-y-4 max-w-6xl mx-auto w-full min-w-0">
      {/* 1. Device Status & Platform Header */}
      <div className="rounded-2xl border border-white/10 bg-[#0f1624]/90 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Smartphone className="w-4 h-4 shrink-0 text-cyan-400" /> <span className="truncate">Mobile AI Operator</span>
          </h3>
          <p className="text-[11px] text-slate-400">
            Platform: <strong className="text-cyan-300 uppercase">{platform}</strong> · Real OS capability checks
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
          <span className="px-2 py-1 rounded-lg bg-white/5 border border-white/10">Battery: {battery ? `${battery.percent}%${battery.charging ? '⚡' : ''}` : 'N/A'}</span>
          <span className={`px-2 py-1 rounded-lg border ${networkInfo.online ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-red-500/10 border-red-500/30 text-red-300'}`}>
            {networkInfo.online ? `Online (${networkInfo.type})` : 'Offline'}
          </span>
          {storage && <span className="px-2 py-1 rounded-lg bg-white/5 border border-white/10"><HardDrive className="w-3 h-3 inline mr-1" />{storage.usedMb} MB</span>}
          <button onClick={refreshAll} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20">
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>
      </div>

      {permNotice && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2 text-xs text-cyan-100 flex items-center justify-between gap-2 min-w-0">
          <span className="min-w-0 break-words">{permNotice}</span>
          <button onClick={() => setPermNotice('')} className="text-cyan-300 font-bold shrink-0">×</button>
        </div>
      )}

      {/* 2. Mobile Permission Center */}
      <div className="rounded-2xl border border-white/10 bg-[#0f1624]/85 p-3.5 sm:p-4 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-white flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" /> Permission Dashboard
          </h4>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={async () => {
                const msg = await requestAllMobilePermissions();
                setPermNotice(msg);
                void refreshAll();
              }}
              className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[11px] font-semibold"
            >
              Grant All (1-Tap)
            </button>
            <button
              onClick={async () => {
                try {
                  const contacts = await importBulkContacts();
                  const r = await api.jarvisMobileImportContacts(contacts);
                  setPermNotice(`Imported ${r.imported} contact(s) into JARVIS!`);
                } catch (e: any) {
                  setPermNotice(e?.message || 'Bulk contact import failed.');
                }
              }}
              className="px-2.5 py-1 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-zinc-950 text-[11px] font-semibold"
            >
              Import All Contacts
            </button>
            <button onClick={() => { if (!openNativeSettings('app')) setPermNotice('Open your browser/device Settings -> Site permissions.'); }} className="text-[11px] text-cyan-300 hover:underline">
              Settings →
            </button>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {perms.map((p) => (
            <div key={p.key} className="rounded-xl border border-white/[0.08] bg-[#080c14]/90 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">{p.label}</span>
                {badge(p.status)}
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">{p.whyNeeded}</p>
              {p.note && <p className="text-[10px] text-amber-300/90">{p.note}</p>}
              <div className="flex items-center gap-2 pt-1">
                {p.canRequest && p.status !== 'granted' && (
                  <button
                    onClick={async () => {
                      const res = await requestMobilePermission(p.key);
                      setPermNotice(res.message);
                      void refreshAll();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-zinc-950 text-[11px] font-semibold"
                  >
                    Request
                  </button>
                )}
                {p.status === 'denied' && (
                  <button onClick={() => openNativeSettings('app')} className="px-2.5 py-1 rounded-lg border border-white/15 text-[11px] text-slate-200">
                    Open Settings
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. Real Device Integrations: WhatsApp, Dialer, SMS, Camera, Maps, Controls */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* WhatsApp */}
        <div className="rounded-2xl border border-white/10 bg-[#0f1624]/85 p-4 space-y-2.5 text-xs">
          <h4 className="font-semibold text-white flex items-center gap-1.5"><MessageCircle className="w-4 h-4 text-emerald-400" /> WhatsApp &amp; WhatsApp Business</h4>
          <input value={waPhone} onChange={(e) => setWaPhone(e.target.value)} placeholder="Phone (+91 98XXXXXXXX)" className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs" />
          <input value={waText} onChange={(e) => setWaText(e.target.value)} placeholder="Prefill message (Hindi/Hinglish/English)" className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs" />
          <label className="flex items-center gap-2 text-[11px] text-slate-300">
            <input type="checkbox" checked={waBusiness} onChange={(e) => setWaBusiness(e.target.checked)} /> Use WhatsApp Business
          </label>
          <div className="flex flex-wrap gap-1.5">
            <select value={waLang} onChange={(e) => setWaLang(e.target.value as any)} className="rounded-lg bg-[#080c14] border border-white/10 px-2 py-1 text-[11px]">
              <option value="hinglish">Hinglish</option>
              <option value="hi">Hindi</option>
              <option value="en">English</option>
            </select>
            <select value={waTone} onChange={(e) => setWaTone(e.target.value as any)} className="rounded-lg bg-[#080c14] border border-white/10 px-2 py-1 text-[11px]">
              <option value="personal">Personal</option>
              <option value="professional">Professional</option>
              <option value="birthday">Birthday</option>
              <option value="translate">Translate</option>
            </select>
            <button
              onClick={async () => {
                if (!waText.trim()) { setPermNotice('Enter a topic or message to draft/translate.'); return; }
                try {
                  const r = await api.jarvisMobileWhatsappDraft({ topic: waText, language: waLang, tone: waTone });
                  setWaText(r.draft);
                } catch (e: any) { setPermNotice(e?.message || 'Draft failed'); }
              }}
              className="rounded-lg border border-cyan-400/40 text-cyan-200 px-2.5 py-1 text-[11px]"
            >
              AI Draft / Translate
            </button>
          </div>
          <div className="flex gap-2">
            <button onClick={() => handleWhatsAppOpen(false)} className="flex-1 rounded-xl border border-white/15 py-2 font-medium hover:bg-white/5">Open WhatsApp</button>
            <button onClick={() => handleWhatsAppOpen(true)} className="flex-1 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold py-2">Prepare &amp; Open Chat</button>
          </div>
        </div>

        {/* Phone & SMS */}
        <div className="rounded-2xl border border-white/10 bg-[#0f1624]/85 p-3.5 sm:p-4 space-y-2.5 text-xs min-w-0">
          <h4 className="font-semibold text-white flex items-center gap-1.5"><Phone className="w-4 h-4 shrink-0 text-cyan-400" /> Phone Dialer &amp; SMS Composer</h4>
          <div className="flex flex-col sm:flex-row gap-2 min-w-0">
            <input value={callPhone} onChange={(e) => setCallPhone(e.target.value)} placeholder="Call number (+91...)" className="flex-1 min-w-0 w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs" />
            <button onClick={handleDial} className="shrink-0 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold px-3 py-2">Dial</button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 min-w-0">
            <input value={smsPhone} onChange={(e) => setSmsPhone(e.target.value)} placeholder="SMS number" className="w-full sm:w-32 min-w-0 rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-2 text-xs" />
            <input value={smsBody} onChange={(e) => setSmsBody(e.target.value)} placeholder="SMS draft text..." className="flex-1 min-w-0 w-full rounded-xl bg-[#080c14] border border-white/10 px-2.5 py-2 text-xs" />
            <button onClick={handleSmsDraft} className="shrink-0 rounded-xl border border-cyan-400/40 text-cyan-200 px-3 py-2 inline-flex items-center justify-center gap-1"><MessageSquare className="w-3 h-3" /> SMS</button>
          </div>
          <p className="text-[10px] text-slate-400">Always confirms before dialing or opening native SMS composer.</p>
        </div>

        {/* Camera, Gallery & Document OCR/Summary */}
        <div className="rounded-2xl border border-white/10 bg-[#0f1624]/85 p-4 space-y-2.5 text-xs">
          <h4 className="font-semibold text-white flex items-center gap-1.5"><Camera className="w-4 h-4 text-indigo-400" /> Camera, Gallery &amp; Documents</h4>
          <div className="flex flex-wrap gap-2">
            <label className="cursor-pointer rounded-xl border border-white/15 px-3 py-2 inline-flex items-center gap-1.5 hover:bg-white/5">
              <Camera className="w-3.5 h-3.5 text-cyan-300" /> Camera
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const r = new FileReader();
                  r.onload = () => setMediaPreview({ name: f.name, dataUrl: String(r.result || '') });
                  r.readAsDataURL(f);
                  await logAction('OPEN_CAMERA', `Captured ${f.name}`, 'success');
                }}
              />
            </label>
            <label className="cursor-pointer rounded-xl border border-white/15 px-3 py-2 inline-flex items-center gap-1.5 hover:bg-white/5">
              <ImageIcon className="w-3.5 h-3.5 text-emerald-300" /> Gallery
              <input
                type="file"
                accept="image/*,video/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const r = new FileReader();
                  r.onload = () => setMediaPreview({ name: f.name, dataUrl: String(r.result || '') });
                  r.readAsDataURL(f);
                  await logAction('PICK_IMAGE', `Selected ${f.name}`, 'success');
                }}
              />
            </label>
            <label className="cursor-pointer rounded-xl border border-white/15 px-3 py-2 inline-flex items-center gap-1.5 hover:bg-white/5">
              <FileText className="w-3.5 h-3.5 text-amber-300" /> Pick PDF/Doc
              <input
                type="file"
                accept=".pdf,.txt,.csv,.md,.doc,.docx"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    await api.uploadFile(f);
                    setPermNotice(`Uploaded ${f.name} — ask JARVIS to summarize it!`);
                    await logAction('SUMMARIZE_DOCUMENT', f.name, 'success');
                  } catch (err: any) {
                    setPermNotice(err?.message || 'Upload failed');
                  }
                }}
              />
            </label>
          </div>
          {mediaPreview?.dataUrl && mediaPreview.dataUrl.startsWith('data:image/') && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-3">
                <img src={mediaPreview.dataUrl} alt={mediaPreview.name} className="w-16 h-16 rounded-lg object-cover border border-white/10" />
                <div className="text-[11px] text-slate-300 truncate flex-1">{mediaPreview.name}</div>
                <button
                  onClick={async () => {
                    setImageAnalysis('Analyzing image / OCR...');
                    try {
                      const r = await api.jarvisMobileAnalyzeImage(mediaPreview.dataUrl!);
                      setImageAnalysis(r.analysis || 'No details returned.');
                      void refreshAll();
                    } catch (e: any) { setImageAnalysis(e?.message || 'Analysis failed'); }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-[11px] font-semibold"
                >
                  Analyze / OCR
                </button>
                <button onClick={() => { setMediaPreview(null); setImageAnalysis(''); }} className="text-slate-400 hover:text-white"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
              {imageAnalysis && <div className="rounded-xl bg-[#080c14] border border-white/10 p-2.5 text-[11px] text-slate-200 whitespace-pre-wrap">{imageAnalysis}</div>}
            </div>
          )}
        </div>

        {/* Location, Maps & Device Shortcuts */}
        <div className="rounded-2xl border border-white/10 bg-[#0f1624]/85 p-4 space-y-2.5 text-xs">
          <h4 className="font-semibold text-white flex items-center gap-1.5"><MapPin className="w-4 h-4 text-rose-400" /> Location, Maps &amp; Device Shortcuts</h4>
          <div className="flex gap-2">
            <input value={mapsQuery} onChange={(e) => setMapsQuery(e.target.value)} placeholder="Search place or destination..." className="flex-1 rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-xs" />
            <button
              onClick={async () => {
                const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQuery || 'near me')}`;
                window.open?.(url, '_blank', 'noopener,noreferrer');
                await logAction('OPEN_MAPS', mapsQuery || 'Maps', 'success');
              }}
              className="rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-semibold px-3 py-2 inline-flex items-center gap-1"
            >
              Maps <ExternalLink className="w-3 h-3" />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={handleGetLocation} className="rounded-xl border border-white/15 px-2.5 py-1.5 inline-flex items-center gap-1"><MapPin className="w-3 h-3 text-rose-300" /> Current Location</button>
            <button onClick={() => openNativeSettings('wifi')} className="rounded-xl border border-white/15 px-2.5 py-1.5 inline-flex items-center gap-1"><Wifi className="w-3 h-3 text-cyan-300" /> Wi-Fi Settings</button>
            <button onClick={() => openNativeSettings('bluetooth')} className="rounded-xl border border-white/15 px-2.5 py-1.5 inline-flex items-center gap-1"><Bluetooth className="w-3 h-3 text-indigo-300" /> Bluetooth</button>
            <button onClick={() => onRunPrompt('set a timer for 5 minutes')} className="rounded-xl border border-white/15 px-2.5 py-1.5 inline-flex items-center gap-1"><Clock className="w-3 h-3 text-amber-300" /> 5m Timer</button>
            <button
              onClick={async () => {
                const ok = await setMobileTorch(true);
                setPermNotice(ok ? 'Mobile Torch ON ho gayi hai!' : 'Torch ON karne ke liye Camera permission ya Android Companion App chahiye.');
                await logAction('SET_TORCH', 'Torch ON', ok ? 'success' : 'failed');
              }}
              className="rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1.5 text-amber-200 font-semibold"
            >
              Torch ON
            </button>
            <button
              onClick={async () => {
                const ok = await setMobileTorch(false);
                setPermNotice(ok ? 'Mobile Torch OFF ho gayi hai.' : 'Torch OFF nahi ho paayi.');
                await logAction('SET_TORCH', 'Torch OFF', ok ? 'success' : 'failed');
              }}
              className="rounded-xl border border-white/15 px-2.5 py-1.5 text-slate-200"
            >
              Torch OFF
            </button>
          </div>
          {locationResult && <div className="text-[11px] font-mono text-cyan-200">{locationResult}</div>}
        </div>
      </div>

      {/* 4. Mobile Automation Studio & Opt-In Notification Listener */}
      <div className="rounded-2xl border border-white/10 bg-[#0f1624]/85 p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold text-white flex items-center gap-1.5"><Bell className="w-4 h-4 text-amber-400" /> Mobile Automation Studio</h4>
          <label className="flex items-center gap-2 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={notifConsent}
              onChange={(e) => {
                const v = e.target.checked;
                setNotifConsent(v);
                try { localStorage.setItem('jarvis_notif_listener_consent', v ? '1' : '0'); } catch {}
                if (v && window.AuraAndroidBridge?.openNotificationListenerSettings) {
                  window.AuraAndroidBridge.openNotificationListenerSettings();
                }
              }}
            />
            Android Notification Listener Consent (Optional)
          </label>
        </div>
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="space-y-0.5 min-w-0">
            <div className="font-semibold text-rose-200">Lock-Screen Urgent Ring &amp; Voice Guard</div>
            <div className="text-[11px] text-slate-300">
              Phone lock hone ya JARVIS band hone par bhi urgent WhatsApp call/message aane par loud ring, vibrate aur Hindi voice alert bajata hai (Android Companion App).
            </div>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              onClick={() => {
                if (window.AuraAndroidBridge?.startUrgentGuardService) {
                  window.AuraAndroidBridge.startUrgentGuardService();
                  setPermNotice('Lock-Screen Urgent Guard background service chalu ho gayi hai! Recents se hatane par bhi chalti rahegi.');
                } else {
                  setPermNotice('Lock-Screen background ring ke liye Android Companion App (APK) install karke Notification Access allow karein.');
                }
              }}
              className="rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 px-2.5 py-1.5 font-semibold text-emerald-200"
            >
              Start Guard
            </button>
            <button
              onClick={() => {
                if (window.AuraAndroidBridge?.stopUrgentGuardService) {
                  window.AuraAndroidBridge.stopUrgentGuardService();
                  setPermNotice('Background Urgent Guard band kar diya gaya hai.');
                }
              }}
              className="rounded-lg bg-slate-700/60 hover:bg-slate-600/70 border border-white/15 px-2.5 py-1.5 font-semibold text-slate-200"
            >
              Stop Guard
            </button>
            <button
              onClick={() => {
                if (window.AuraAndroidBridge?.requestIgnoreBatteryOptimizations) {
                  window.AuraAndroidBridge.requestIgnoreBatteryOptimizations();
                } else {
                  setPermNotice('Android Companion App mein Battery Optimization "Unrestricted" set karne ka option khulega.');
                }
              }}
              className="rounded-lg bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/40 px-2.5 py-1.5 font-semibold text-cyan-200"
            >
              Always-On Battery
            </button>
            <button
              onClick={() => {
                if (window.AuraAndroidBridge?.openNotificationListenerSettings) {
                  window.AuraAndroidBridge.openNotificationListenerSettings();
                } else {
                  setPermNotice('Android Companion App mein Notification Access settings khulengi.');
                }
              }}
              className="rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 px-2.5 py-1.5 font-semibold text-amber-200"
            >
              Notification Access
            </button>
            <button
              onClick={() => {
                if (window.AuraAndroidBridge?.triggerTestUrgentRing) {
                  window.AuraAndroidBridge.triggerTestUrgentRing('Priyanshi', 'Urgent call karo, baat karni hai!');
                  setPermNotice('Test Urgent Ring + Voice Alert trigger kar diya gaya hai.');
                } else {
                  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                    navigator.vibrate([400, 150, 400]);
                  }
                  setPermNotice('Browser test vibrate triggered! Full lock-screen ring ke liye Android Companion App use karein.');
                }
              }}
              className="rounded-lg bg-rose-500/25 hover:bg-rose-500/40 border border-rose-400/40 px-2.5 py-1.5 font-semibold text-rose-100"
            >
              Test Urgent Ring
            </button>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {mobileFlows.map((f) => (
            <div key={f.id} className="rounded-xl border border-white/[0.07] bg-[#080c14]/90 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{f.title}</span>
                <input
                  type="checkbox"
                  checked={f.enabled}
                  onChange={() => setMobileFlows((prev) => prev.map((x) => x.id === f.id ? { ...x, enabled: !x.enabled } : x))}
                />
              </div>
              <p className="text-[11px] text-slate-400">{f.desc}</p>
              <button onClick={() => onRunPrompt(f.prompt)} className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:text-cyan-200 pt-1">
                <Play className="w-3 h-3" /> Run now
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* 5. Connected Devices & Cross-Device Handoff */}
      <div className="rounded-2xl border border-white/10 bg-[#0f1624]/85 p-4 space-y-2.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-semibold text-white">Connected Devices &amp; Task Handoff</h4>
          <button
            onClick={async () => {
              await api.jarvisRegisterDevice(`${platform.toUpperCase()} (${navigator.platform || 'Device'})`, platform, ['voice', 'whatsapp', 'camera']);
              setPermNotice('Device registered for cross-device sync.');
              void refreshAll();
            }}
            className="px-2.5 py-1 rounded-lg bg-cyan-400 text-zinc-950 font-semibold text-[11px]"
          >
            Register This Device
          </button>
        </div>
        <div className="flex gap-2">
          <input value={handoffText} onChange={(e) => setHandoffText(e.target.value)} placeholder="Share task to Desktop / Mobile..." className="flex-1 rounded-xl bg-[#080c14] border border-white/10 px-3 py-1.5 text-xs" />
          <button
            onClick={async () => {
              if (!handoffText.trim()) return;
              await api.jarvisDeviceHandoff(platform === 'desktop-web' ? 'mobile' : 'desktop', handoffText);
              setHandoffText('');
              setPermNotice('Task handed off across devices!');
              void refreshAll();
            }}
            className="px-3 py-1.5 rounded-xl border border-cyan-400/40 text-cyan-200 text-xs"
          >
            Handoff
          </button>
        </div>
        {devices.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {devices.map((d) => (
              <span key={d.id} className="text-[10px] font-mono px-2.5 py-1 rounded-lg bg-[#080c14] border border-white/10 text-slate-300">
                {d.device_name} · {d.platform}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 6. Recent Actions, Troubleshooting & Privacy Clear */}
      <div className="rounded-2xl border border-white/10 bg-[#0f1624]/85 p-4 space-y-2.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-semibold text-white flex items-center gap-1.5"><AlertTriangle className="w-4 h-4 text-cyan-400" /> Recent Mobile Actions &amp; Troubleshooting</h4>
          {history.length > 0 && (
            <button onClick={async () => { await api.jarvisMobileClearHistory(); void refreshAll(); }} className="text-[11px] text-rose-300 hover:underline">
              Clear History
            </button>
          )}
        </div>
        {history.length === 0 ? (
          <p className="text-[11px] text-slate-400">No mobile actions logged yet. Try WhatsApp, Dialer, Maps, or Camera above.</p>
        ) : (
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {history.map((h) => (
              <div key={h.id} className="flex items-center justify-between gap-2 rounded-lg bg-[#080c14] border border-white/[0.06] px-3 py-2">
                <div className="min-w-0">
                  <span className="font-mono text-[10px] text-cyan-300 mr-2">{h.action_type}</span>
                  <span className="text-slate-200">{h.label}</span>
                  {h.detail && <span className="text-[10px] text-slate-500 ml-2">({h.detail})</span>}
                </div>
                <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${h.status === 'success' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'}`}>
                  {h.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
