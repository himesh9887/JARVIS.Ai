import { useEffect, useRef, useState } from 'react';
import {
  Eye, Monitor, Upload, Loader2, ShieldCheck, AlertCircle, Workflow, Play, Plus, Trash2,
  Home, Lightbulb, Fan, Wind, Plug, Gauge, Cpu, ShieldAlert, Lock, OctagonX, Square, Radio,
} from 'lucide-react';
import { api } from '../../services/api';
import MarkdownBlock from '../MarkdownBlock';
import type { JarvisDesktopPermissions } from '../../types';

export interface GlobalScreenCtrl {
  sharing: boolean;
  autoWatch: boolean;
  setAutoWatch: (v: boolean) => void;
  autoAssist: boolean;
  setAutoAssist: (v: boolean) => void;
  autoReturn: boolean;
  setAutoReturn: (v: boolean) => void;
  guideMode: boolean;
  setGuideMode: (v: boolean) => void;
  speakGuide: boolean;
  setSpeakGuide: (v: boolean) => void;
  guideTarget: { hasTarget?: boolean; label?: string; xPct?: number; yPct?: number; wPct?: number; hPct?: number } | null;
  nextStep: string;
  watchSec: number;
  setWatchSec: (v: number) => void;
  question: string;
  setQuestion: (v: string) => void;
  preview: string;
  setPreview: (v: string) => void;
  analysis: string;
  watchLog: Array<{ at: string; text: string }>;
  error: string;
  busy: boolean;
  stream: MediaStream | null;
  startLiveShare: (autoReturn?: boolean) => Promise<void>;
  stopScreenShare: () => void;
  captureLiveFrameAndAnalyze: (lang?: 'en' | 'hi' | 'hinglish') => Promise<void>;
  analyzeImage: (dataUrl: string, source: 'provided_image' | 'desktop_agent', lang?: 'en' | 'hi' | 'hinglish') => Promise<void>;
}

// ---- LIVE SCREEN SHARE & WATCH MODE (Persistent across ALL tabs & pages!) ----
export function JarvisScreenPanel({ language, screenCtrl }: { language: 'en' | 'hi' | 'hinglish'; screenCtrl: GlobalScreenCtrl }) {
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const {
    sharing, autoWatch, setAutoWatch, autoAssist, setAutoAssist, autoReturn, setAutoReturn,
    guideMode, setGuideMode, speakGuide, setSpeakGuide, guideTarget, watchSec, setWatchSec,
    question, setQuestion, preview, setPreview, analysis, watchLog, error, busy, stream,
    startLiveShare, stopScreenShare, captureLiveFrameAndAnalyze, analyzeImage,
  } = screenCtrl;

  useEffect(() => {
    const v = previewVideoRef.current;
    if (v && stream) {
      v.srcObject = stream;
      void v.play().catch(() => {});
    } else if (v && !stream) {
      v.srcObject = null;
    }
  }, [stream, sharing]);

  async function captureViaDesktopAgent() {
    await analyzeImage('', 'desktop_agent', language);
  }

  function onFile(file?: File) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || '');
      setPreview(url);
      void analyzeImage(url, 'provided_image', language);
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="space-y-4">
      <div className={`rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
        sharing ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-cyan-500/25 bg-cyan-500/5 text-cyan-200'
      }`}>
        <span className="flex items-center gap-2">
          {sharing ? <Radio className="w-4 h-4 animate-pulse shrink-0" /> : <ShieldCheck className="w-4 h-4 shrink-0" />}
          <span>
            {sharing
              ? `LIVE SCREEN SHARING ACTIVE${autoWatch ? ` · Auto-watching every ${watchSec}s` : ' · Click "Analyze Now" anytime'}. You can stop instantly.`
              : 'JARVIS never watches secretly. Start Live Screen Share to let JARVIS see your active task, errors, and guide you live.'}
          </span>
        </span>
        {sharing && (
          <button onClick={stopScreenShare} className="inline-flex items-center gap-1 rounded-lg bg-red-500 hover:bg-red-400 text-white font-semibold px-3 py-1">
            <Square className="w-3 h-3" /> Stop Sharing
          </button>
        )}
      </div>

      <textarea
        rows={2}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        className="w-full rounded-xl bg-[#111622] border border-white/10 px-3.5 py-2.5 text-xs outline-none focus:border-cyan-500"
        placeholder="What should JARVIS watch for on your screen?"
      />

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {!sharing ? (
          <button onClick={() => void startLiveShare()} className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold px-4 py-2">
            <Eye className="w-3.5 h-3.5" /> Start Live Screen Share
          </button>
        ) : (
          <>
            <button onClick={() => void captureLiveFrameAndAnalyze(language)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-semibold px-4 py-2 disabled:opacity-60">
              <Eye className="w-3.5 h-3.5" /> Analyze Now
            </button>
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#111622] px-3 py-2 cursor-pointer">
              <input type="checkbox" checked={autoWatch} onChange={(e) => setAutoWatch(e.target.checked)} className="accent-emerald-400" />
              Auto-Watch Screen
            </label>
            <select value={watchSec} onChange={(e) => setWatchSec(Number(e.target.value))} className="rounded-xl bg-[#111622] border border-white/15 px-2.5 py-2">
              <option value={10}>Every 10s</option>
              <option value={15}>Every 15s</option>
              <option value={30}>Every 30s</option>
            </select>
          </>
        )}
        <button onClick={captureViaDesktopAgent} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 hover:border-cyan-500/60 px-4 py-2">
          <Monitor className="w-3.5 h-3.5" /> Capture via Desktop Agent
        </button>
        <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#111622] px-3 py-2 cursor-pointer" title="Safely auto-click Submit/Accept/Continue buttons on Desktop Agent captures (blocks payments/CAPTCHAs/delete)">
          <input type="checkbox" checked={autoAssist} onChange={(e) => setAutoAssist(e.target.checked)} className="accent-cyan-400" />
          Auto-Accept Safe Prompts
        </label>
        <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#111622] px-3 py-2 cursor-pointer" title="JARVIS guides you step-by-step and highlights/underlines the exact button on your laptop screen">
          <input type="checkbox" checked={guideMode} onChange={(e) => setGuideMode(e.target.checked)} className="accent-cyan-400" />
          Step-by-Step Guide &amp; Underline
        </label>
        <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#111622] px-3 py-2 cursor-pointer" title="JARVIS speaks each next step aloud in natural voice while watching your screen">
          <input type="checkbox" checked={speakGuide} onChange={(e) => setSpeakGuide(e.target.checked)} className="accent-emerald-400" />
          Speak Steps Aloud
        </label>
        <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#111622] px-3 py-2 cursor-pointer" title="If another tab/window is opened, log the activity and automatically bring JARVIS back to the front">
          <input type="checkbox" checked={autoReturn} onChange={(e) => setAutoReturn(e.target.checked)} className="accent-amber-400" />
          Auto-Return to JARVIS
        </label>
        <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-white/15 hover:border-cyan-500/60 px-4 py-2">
          <Upload className="w-3.5 h-3.5" /> Upload Screenshot
          <input type="file" accept="image/*" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        </label>
      </div>

      {/* Live Video Preview (always mounted so srcObject attaches reliably!) */}
      <div className={`rounded-2xl border border-white/10 bg-[#0b0e16] p-3 space-y-2 ${sharing ? '' : 'hidden'}`}>
        <div className="flex items-center justify-between text-[11px] font-mono text-emerald-300">
          <span>● LIVE SHARED SCREEN</span>
          {busy && <span className="flex items-center gap-1 text-cyan-300"><Loader2 className="w-3 h-3 animate-spin" /> Inspecting frame...</span>}
        </div>
        <video ref={previewVideoRef} autoPlay playsInline muted className="w-full max-h-80 rounded-lg border border-white/10 bg-black object-contain" />
      </div>

      {busy && !sharing && <div className="flex items-center gap-2 text-xs text-cyan-300"><Loader2 className="w-4 h-4 animate-spin" /> Analyzing consented screen frame...</div>}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200 p-3 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0" /> <span>{error}</span>
        </div>
      )}

      {preview && (
        <div className="rounded-2xl border border-white/10 bg-[#0b0e16] p-3 space-y-2">
          <div className="text-[11px] font-mono text-slate-500 flex items-center justify-between">
            <span>Last Analyzed Frame {guideTarget?.hasTarget ? `· Highlighted: ${guideTarget.label}` : ''}</span>
          </div>
          <div className="relative inline-block mx-auto w-full text-center">
            <img src={preview} alt="Consented screen frame" className="max-h-72 rounded-lg border border-white/10 mx-auto" />
            {guideTarget?.hasTarget && guideTarget.xPct !== undefined && guideTarget.yPct !== undefined && (
              <div
                className="pointer-events-none absolute border-2 border-cyan-400 border-b-4 border-b-amber-400 rounded-md shadow-[0_0_16px_rgba(34,211,238,0.65)]"
                style={{
                  left: `${Math.max(2, guideTarget.xPct - (guideTarget.wPct || 14) / 2)}%`,
                  top: `${Math.max(2, guideTarget.yPct - (guideTarget.hPct || 6) / 2)}%`,
                  width: `${guideTarget.wPct || 14}%`,
                  height: `${guideTarget.hPct || 6}%`,
                }}
              >
                <span className="absolute -top-6 left-0 whitespace-nowrap rounded bg-slate-950/95 border border-cyan-400 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300">
                  👉 {guideTarget.label || 'Click here'}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {analysis && (
        <div className="rounded-2xl border border-cyan-500/30 bg-[#111622] p-4 text-sm">
          <div className="text-[10px] font-mono uppercase text-cyan-300 mb-1.5">Latest JARVIS Screen Insight</div>
          <MarkdownBlock content={analysis} />
        </div>
      )}

      {watchLog.length > 1 && (
        <div className="rounded-2xl border border-white/10 bg-[#111622] p-4 space-y-2 text-xs">
          <div className="font-semibold text-slate-300">Live Watch History</div>
          <div className="max-h-56 overflow-y-auto space-y-2">
            {watchLog.map((item, i) => (
              <div key={i} className="rounded-lg bg-[#0c0f17] border border-white/[0.06] p-2.5">
                <div className="font-mono text-[10px] text-cyan-400 mb-1">{item.at}</div>
                <div className="text-slate-300 line-clamp-4">{item.text}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---- AUTOMATION ENGINE ----
export function JarvisAutomationPanel() {
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [triggerType, setTriggerType] = useState<'manual' | 'voice' | 'schedule'>('voice');
  const [triggerPhrase, setTriggerPhrase] = useState('');
  const [cadence, setCadence] = useState<'hourly' | 'daily' | 'weekly'>('daily');
  const [stepType, setStepType] = useState('system_check');
  const [stepParam, setStepParam] = useState('');
  const [draftSteps, setDraftSteps] = useState<Array<{ type: string; params?: Record<string, any> }>>([
    { type: 'system_check' },
    { type: 'monitor_check' },
    { type: 'ai_report' },
  ]);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<any>(null);

  async function load() {
    const r = await api.jarvisWorkflows();
    setWorkflows(r.workflows || []);
  }
  useEffect(() => { load(); }, []);

  function addStep() {
    const params = stepType === 'web_search' ? { query: stepParam }
      : stepType === 'personal_task' ? { title: stepParam }
        : stepType === 'desktop_open_app' ? { app: stepParam || 'notepad' }
          : stepType === 'desktop_open_url' ? { url: stepParam }
            : stepType === 'file_organize_preview' ? { folder: stepParam }
              : {};
    setDraftSteps((p) => [...p, { type: stepType, params }]);
    setStepParam('');
  }

  async function saveWorkflow() {
    if (!name.trim() || draftSteps.length === 0) return;
    await api.jarvisCreateWorkflow({ name: name.trim(), trigger_type: triggerType, trigger_phrase: triggerPhrase, cadence, steps: draftSteps });
    setName(''); setTriggerPhrase('');
    load();
  }

  async function runWf(id: string) {
    setRunningId(id);
    setLastResult(null);
    try {
      const r = await api.jarvisRunWorkflow(id);
      setLastResult(r.result);
      load();
    } finally {
      setRunningId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3 text-xs">
        <div className="font-semibold flex items-center gap-1.5"><Workflow className="w-4 h-4 text-cyan-400" /> Create Automated Workflow</div>
        <div className="grid sm:grid-cols-3 gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Workflow name (e.g. Morning Briefing)" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2" />
          <select value={triggerType} onChange={(e) => setTriggerType(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2">
            <option value="voice">Voice-triggered</option>
            <option value="manual">Manual</option>
            <option value="schedule">Scheduled Template</option>
          </select>
          {triggerType === 'voice' ? (
            <input value={triggerPhrase} onChange={(e) => setTriggerPhrase(e.target.value)} placeholder='Phrase (e.g. "morning briefing")' className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2" />
          ) : triggerType === 'schedule' ? (
            <select value={cadence} onChange={(e) => setCadence(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2">
              <option value="hourly">Hourly</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          ) : <div />}
        </div>

        <div className="flex flex-wrap gap-2">
          <select value={stepType} onChange={(e) => setStepType(e.target.value)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5">
            <option value="system_check">System Health Check</option>
            <option value="monitor_check">Check Uptime Monitors</option>
            <option value="web_search">Web Search</option>
            <option value="personal_task">Create Personal Task</option>
            <option value="desktop_open_app">Open Allowlisted App</option>
            <option value="desktop_open_url">Open URL</option>
            <option value="file_organize_preview">Organize Files (Dry-run Preview)</option>
            <option value="ai_report">Save Markdown Report</option>
          </select>
          <input value={stepParam} onChange={(e) => setStepParam(e.target.value)} placeholder="Optional parameter (query / app / URL / task title)" className="flex-1 min-w-[180px] rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5" />
          <button onClick={addStep} className="rounded-xl border border-zinc-700 px-3 py-1.5 hover:border-cyan-500/60">+ Step</button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {draftSteps.map((s, i) => (
            <span key={i} className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 border border-zinc-700 px-2.5 py-1 font-mono text-[10px]">
              {i + 1}. {s.type}
              <button onClick={() => setDraftSteps((p) => p.filter((_, idx) => idx !== i))} className="text-zinc-500 hover:text-red-400">×</button>
            </span>
          ))}
        </div>

        <button onClick={saveWorkflow} className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 text-zinc-950 font-semibold px-4 py-2">
          <Plus className="w-3.5 h-3.5" /> Save Workflow
        </button>
      </div>

      {lastResult && (
        <div className="rounded-2xl border border-cyan-500/30 bg-zinc-900/80 p-4 space-y-2 text-xs">
          <div className="font-semibold text-cyan-300">Execution Result: {lastResult.status.toUpperCase()}</div>
          {lastResult.stepResults?.map((s: any) => (
            <div key={s.index} className="rounded-lg bg-zinc-950 border border-zinc-800 p-2.5">
              <div className="font-mono text-[11px] flex justify-between"><span>Step {s.index}: {s.type}</span><span className={s.status === 'completed' ? 'text-emerald-400' : 'text-red-400'}>{s.status}</span></div>
              <div className="text-zinc-400 whitespace-pre-wrap mt-1">{s.output}</div>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2">
        {workflows.length === 0 && <div className="text-xs text-zinc-500 rounded-xl border border-dashed border-zinc-800 p-6 text-center">No workflows yet. Create a voice-triggered or manual automation above.</div>}
        {workflows.map((w) => (
          <div key={w.id} className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <div className="font-semibold">{w.name} <span className="font-mono text-[10px] text-cyan-300 uppercase">[{w.trigger_type}]</span></div>
              <div className="text-zinc-400 font-mono text-[11px]">
                {w.trigger_phrase ? `Say: "${w.trigger_phrase}" · ` : ''}{w.steps?.length || 0} step(s) · Last: {w.last_status}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {runningId === w.id ? (
                <button onClick={() => api.jarvisStopRun(w.id)} className="inline-flex items-center gap-1 rounded-lg bg-red-500 text-white px-3 py-1.5 font-semibold">Stop</button>
              ) : (
                <button onClick={() => runWf(w.id)} className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 text-white px-3 py-1.5 font-semibold"><Play className="w-3 h-3" /> Run</button>
              )}
              <button onClick={async () => { await api.jarvisDeleteWorkflow(w.id); load(); }} className="text-zinc-500 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- SMART HOME (Explicitly Connected & Authorized Devices Only) ----
const DEVICE_ICONS: Record<string, any> = {
  light: Lightbulb, fan: Fan, ac: Wind, plug: Plug, sensor: Gauge, appliance: Cpu,
};

export function JarvisSmartHomePanel() {
  const [devices, setDevices] = useState<any[]>([]);
  const [haReady, setHaReady] = useState(false);
  const [name, setName] = useState('');
  const [room, setRoom] = useState('Living Room');
  const [type, setType] = useState<'light' | 'fan' | 'ac' | 'plug' | 'sensor' | 'appliance'>('light');
  const [provider, setProvider] = useState<'home_assistant' | 'webhook'>('home_assistant');
  const [entityId, setEntityId] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [msg, setMsg] = useState('');

  async function load() {
    const r = await api.jarvisSmartDevices();
    setDevices(r.devices || []);
    setHaReady(Boolean(r.homeAssistantConfigured));
  }
  useEffect(() => { load(); }, []);

  async function addDevice() {
    if (!name.trim()) return;
    await api.jarvisAddSmartDevice({ name: name.trim(), room, device_type: type, provider, entity_id: entityId, endpoint_url: endpointUrl, authorized: false });
    setName(''); setEntityId(''); setEndpointUrl('');
    setMsg('Device registered as unauthorized. Toggle authorization explicitly before sending commands.');
    load();
  }

  async function sendCmd(id: string, command: string) {
    setMsg('');
    try {
      const r = await api.jarvisSmartCommand(id, command);
      setMsg(r.ok ? `Command '${command}' executed.` : (r.error || 'Failed'));
      load();
    } catch (e: any) {
      setMsg(e?.message || 'Smart home adapter not configured.');
    }
  }

  return (
    <div className="space-y-4 text-xs">
      <div className={`rounded-2xl border p-3.5 flex items-center justify-between gap-2 ${haReady ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-200'}`}>
        <span className="flex items-center gap-2"><Home className="w-4 h-4" /> Home Assistant API: {haReady ? 'Configured' : 'Pending HOME_ASSISTANT_URL & HOME_ASSISTANT_TOKEN in backend/.env'}</span>
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2.5">
        <div className="font-semibold">Register Authorized Smart Device</div>
        <div className="grid sm:grid-cols-3 gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Device name (e.g. Desk Lamp)" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2" />
          <input value={room} onChange={(e) => setRoom(e.target.value)} placeholder="Room" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2" />
          <select value={type} onChange={(e) => setType(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2">
            <option value="light">Light</option>
            <option value="fan">Fan</option>
            <option value="ac">AC</option>
            <option value="plug">Smart Plug</option>
            <option value="sensor">Sensor</option>
            <option value="appliance">Appliance</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <select value={provider} onChange={(e) => setProvider(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2">
            <option value="home_assistant">Home Assistant</option>
            <option value="webhook">Local HTTP Webhook</option>
          </select>
          {provider === 'home_assistant' ? (
            <input value={entityId} onChange={(e) => setEntityId(e.target.value)} placeholder="entity_id (e.g. light.desk_lamp)" className="flex-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2" />
          ) : (
            <input value={endpointUrl} onChange={(e) => setEndpointUrl(e.target.value)} placeholder="http://192.168.1.50/api/toggle" className="flex-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2" />
          )}
          <button onClick={addDevice} className="rounded-xl bg-cyan-400 text-zinc-950 font-semibold px-4 py-2">Add Device</button>
        </div>
      </div>

      {msg && <div className="text-cyan-300">{msg}</div>}

      <div className="grid sm:grid-cols-2 gap-3">
        {devices.length === 0 && <div className="sm:col-span-2 text-zinc-500 rounded-xl border border-dashed border-zinc-800 p-6 text-center">No smart home devices registered yet.</div>}
        {devices.map((d) => {
          const Icon = DEVICE_ICONS[d.device_type] || Plug;
          return (
            <div key={d.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Icon className="w-4 h-4 text-cyan-400" />
                  <div>
                    <div className="font-semibold">{d.name}</div>
                    <div className="text-[10px] font-mono text-zinc-500">{d.room} · {d.provider} · state: {String(d.state?.power || 'unknown')}</div>
                  </div>
                </div>
                <button onClick={async () => { await api.jarvisDeleteSmartDevice(d.id); load(); }} className="text-zinc-500 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
              <label className="flex items-center gap-2 cursor-pointer text-[11px] text-zinc-300">
                <input type="checkbox" checked={Boolean(d.authorized)} onChange={async (e) => { await api.jarvisToggleSmartDeviceAuth(d.id, e.target.checked); load(); }} className="accent-emerald-400" />
                Authorized for JARVIS control
              </label>
              <div className="flex gap-2">
                <button onClick={() => sendCmd(d.id, 'turn_on')} className="flex-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 py-1.5 font-semibold">On</button>
                <button onClick={() => sendCmd(d.id, 'turn_off')} className="flex-1 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 py-1.5 font-semibold">Off</button>
                <button onClick={() => sendCmd(d.id, 'read_state')} className="rounded-lg border border-zinc-700 px-3 py-1.5 text-zinc-300">Read</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---- SECURITY, PERMISSIONS & AUDIT LOG ----
export function JarvisSecurityPanel({ permissions, onUpdatePerms, onEmergencyStop }: {
  permissions: JarvisDesktopPermissions;
  onUpdatePerms: (next: Partial<JarvisDesktopPermissions>) => Promise<void>;
  onEmergencyStop: () => Promise<void>;
}) {
  const [logs, setLogs] = useState<any[]>([]);
  useEffect(() => { api.jarvisAudit().then((r) => setLogs(r.logs || [])).catch(() => {}); }, [permissions]);

  const items: Array<{ key: keyof JarvisDesktopPermissions; label: string; desc: string }> = [
    { key: 'openApps', label: 'Open Allowlisted Applications', desc: 'Launch Notepad, VS Code, Chrome, Calculator, Terminal, etc.' },
    { key: 'openUrls', label: 'Open Websites in Default Browser', desc: 'Validated http/https URLs only.' },
    { key: 'windowManagement', label: 'List & Focus Windows', desc: 'Read window titles and bring chosen window to foreground.' },
    { key: 'fileRead', label: 'Search Authorized Local Files', desc: 'Read-only search inside desktop-agent authorizedRoots.' },
    { key: 'fileWrite', label: 'Organize / Delete Authorized Files', desc: 'Deletion ALWAYS asks for explicit confirmation.' },
    { key: 'screenCapture', label: 'Single-Frame Screen Capture', desc: 'NEVER captures secretly. Prompts per capture.' },
    { key: 'devTasks', label: 'Start / Stop Allowlisted Dev Servers', desc: 'No unrestricted shell execution allowed.' },
    { key: 'autoSendWhatsApp', label: 'Direct WhatsApp Send (No Approval)', desc: 'Opens WhatsApp Desktop, finds chat, types & sends directly without extra Approve click.' },
  ];

  return (
    <div className="space-y-5 text-xs">
      <div className="rounded-2xl border border-red-500/40 bg-red-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-red-200">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <div>
            <div className="font-bold">Emergency Stop Control</div>
            <div className="text-[11px] text-red-300/80">Immediately stops active JARVIS runs, kills dev servers, disables wake word, and resets all desktop permissions to OFF.</div>
          </div>
        </div>
        <button onClick={onEmergencyStop} className="inline-flex items-center gap-1.5 rounded-xl bg-red-500 hover:bg-red-400 text-white font-bold px-4 py-2">
          <OctagonX className="w-4 h-4" /> EMERGENCY STOP
        </button>
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
        <div className="font-semibold flex items-center gap-1.5"><Lock className="w-4 h-4 text-cyan-400" /> Explicit Desktop Agent Permissions</div>
        <div className="grid sm:grid-cols-2 gap-2.5">
          {items.map((it) => (
            <label key={it.key} className="flex items-start gap-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(permissions[it.key])}
                onChange={(e) => onUpdatePerms({ [it.key]: e.target.checked })}
                className="accent-cyan-400 mt-0.5"
              />
              <div>
                <div className="font-semibold text-zinc-100">{it.label}</div>
                <div className="text-[11px] text-zinc-500">{it.desc}</div>
              </div>
            </label>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2">
        <div className="font-semibold">Complete JARVIS Action Audit Log</div>
        {logs.length === 0 && <div className="text-zinc-500">No JARVIS actions logged yet.</div>}
        <div className="max-h-72 overflow-y-auto space-y-1.5">
          {logs.map((l) => (
            <div key={l.id} className="rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <span className="text-cyan-300">{l.action}</span>
              <span className="text-zinc-400 truncate max-w-[300px]">{l.resource || l.details_json}</span>
              <span className="text-zinc-600">{l.created_at}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
