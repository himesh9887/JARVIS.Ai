import { useEffect, useState } from 'react';
import {
  Activity, Cpu, HardDrive, Battery, Wifi, RefreshCw, Plus, Trash2, CheckCircle2, AlertTriangle,
  Monitor, AppWindow, Globe, FolderSearch, Play, Square, Terminal, ShieldAlert,
} from 'lucide-react';
import { api } from '../../services/api';
import type { SystemMetrics } from '../../types';

function fmtBytes(b: number) {
  if (!b) return '0 GB';
  return `${(b / 1024 ** 3).toFixed(1)} GB`;
}

function fmtUptime(s: number) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}h ${m}m`;
}

function Gauge({ label, pct, detail, Icon, warn = 85 }: { label: string; pct: number; detail: string; Icon: any; warn?: number }) {
  const color = pct >= warn ? 'bg-red-500' : pct >= warn - 15 ? 'bg-amber-400' : 'bg-cyan-400';
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2">
      <div className="flex items-center justify-between text-xs text-zinc-400">
        <span className="flex items-center gap-1.5 font-medium"><Icon className="w-4 h-4 text-cyan-400" /> {label}</span>
        <span className={`font-mono font-bold ${pct >= warn ? 'text-red-400' : 'text-zinc-100'}`}>{pct.toFixed(1)}%</span>
      </div>
      <div className="h-2 rounded-full bg-zinc-950 overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-300 ${color}`} style={{ width: `${Math.min(100, Math.max(2, pct))}%` }} />
      </div>
      <div className="text-[11px] font-mono text-zinc-500 truncate">{detail}</div>
    </div>
  );
}

export default function JarvisSystemPanel({ onNotice }: { onNotice: (m: string) => void }) {
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [monitors, setMonitors] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [desktop, setDesktop] = useState<any>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);

  const [monName, setMonName] = useState('');
  const [monUrl, setMonUrl] = useState('');
  const [monKind, setMonKind] = useState<'website' | 'dev_server'>('website');

  const [appId, setAppId] = useState('notepad');
  const [openUrl, setOpenUrl] = useState('');
  const [fileQuery, setFileQuery] = useState('');
  const [fileResults, setFileResults] = useState<any[]>([]);
  const [windowsList, setWindowsList] = useState<any[]>([]);
  const [devInfo, setDevInfo] = useState<{ tasks: any[]; running: any[] }>({ tasks: [], running: [] });
  const [devTask, setDevTask] = useState('npm_dev');
  const [devCwd, setDevCwd] = useState('');
  const [desktopOut, setDesktopOut] = useState('');

  async function refreshAll() {
    const [m, mo, al, ds] = await Promise.all([
      api.jarvisMetrics().catch(() => null),
      api.jarvisMonitors().catch(() => ({ monitors: [] })),
      api.jarvisAlerts().catch(() => ({ alerts: [] })),
      api.jarvisDesktopStatus().catch(() => null),
    ]);
    if (m?.metrics) setMetrics(m.metrics);
    setMonitors(mo.monitors || []);
    setAlerts(al.alerts || []);
    setDesktop(ds);
  }

  useEffect(() => {
    refreshAll();
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(refreshAll, 5000);
    return () => clearInterval(t);
  }, [autoRefresh]);

  async function addMonitor() {
    if (!monName.trim() || !monUrl.trim()) return;
    try {
      await api.jarvisAddMonitor({ name: monName.trim(), target_url: monUrl.trim(), kind: monKind });
      setMonName(''); setMonUrl('');
      refreshAll();
    } catch (e: any) { onNotice(e.message); }
  }

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold flex items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-400" /> System Telemetry &amp; Desktop Control
          </h3>
          <p className="text-xs text-zinc-400">
            Source: <span className="font-mono text-cyan-300">{metrics?.source || 'loading...'}</span>
            {metrics ? ` · ${metrics.hostname} (${metrics.platform}) · Uptime ${fmtUptime(metrics.uptimeSeconds)}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <label className="flex items-center gap-1.5 text-zinc-300 cursor-pointer">
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} className="accent-cyan-400" />
            Live 5s
          </label>
          <button onClick={refreshAll} className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-1.5 hover:border-cyan-500/60">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* Live Resource Gauges */}
      {metrics && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Gauge label="CPU" pct={metrics.cpu.usagePct} detail={`${metrics.cpu.cores} cores · ${metrics.cpu.model}`} Icon={Cpu} />
          <Gauge label="RAM" pct={metrics.memory.usagePct} detail={`${fmtBytes(metrics.memory.usedBytes)} / ${fmtBytes(metrics.memory.totalBytes)}`} Icon={Activity} />
          <Gauge label={`Disk (${metrics.disk.drive})`} pct={metrics.disk.usagePct} detail={`${fmtBytes(metrics.disk.freeBytes)} free / ${fmtBytes(metrics.disk.totalBytes)}`} Icon={HardDrive} warn={90} />
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="flex items-center gap-1.5 font-medium"><Battery className="w-4 h-4 text-emerald-400" /> Battery &amp; Net</span>
              <span className="font-mono font-bold text-zinc-100">
                {metrics.battery.available ? `${metrics.battery.percent}%${metrics.battery.charging ? ' ⚡' : ''}` : 'AC / N/A'}
              </span>
            </div>
            <div className="text-xs flex items-center gap-1.5">
              <Wifi className={`w-3.5 h-3.5 ${metrics.network.connected ? 'text-emerald-400' : 'text-red-400'}`} />
              <span>{metrics.network.connected ? 'Network Connected' : 'Offline'}</span>
            </div>
            <div className="text-[11px] font-mono text-zinc-500 truncate">
              {metrics.network.interfaces.map((i) => `${i.name}: ${i.address}`).join(' · ') || 'No active IPv4'}
            </div>
          </div>
        </div>
      )}

      {/* Alerts */}
      {alerts.filter((a) => !a.acknowledged).length > 0 && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
          <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" /> Active System Alerts
          </div>
          {alerts.filter((a) => !a.acknowledged).map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-2 text-xs">
              <span>{a.message}</span>
              <button onClick={async () => { await api.jarvisAckAlert(a.id); refreshAll(); }} className="text-amber-300 hover:underline shrink-0">Acknowledge</button>
            </div>
          ))}
        </div>
      )}

      {/* Website & Dev Server Monitors */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold flex items-center gap-1.5"><Globe className="w-4 h-4 text-cyan-400" /> Website &amp; Dev-Server Uptime Monitors</div>
          <button onClick={async () => { await api.jarvisCheckMonitors(); refreshAll(); }} className="text-xs text-cyan-400 hover:underline">Check All Now</button>
        </div>
        <div className="flex flex-wrap gap-2">
          <input value={monName} onChange={(e) => setMonName(e.target.value)} placeholder="Name (e.g. Local API)" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs" />
          <input value={monUrl} onChange={(e) => setMonUrl(e.target.value)} placeholder="https://example.com or http://127.0.0.1:5173" className="flex-1 min-w-[200px] rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs" />
          <select value={monKind} onChange={(e) => setMonKind(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs">
            <option value="website">Website</option>
            <option value="dev_server">Local Dev Server</option>
          </select>
          <button onClick={addMonitor} className="inline-flex items-center gap-1 rounded-xl bg-cyan-400 text-zinc-950 font-semibold px-3 py-1.5 text-xs">
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>
        <div className="space-y-1.5">
          {monitors.length === 0 && <div className="text-xs text-zinc-500">No uptime monitors added yet.</div>}
          {monitors.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-2 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs">
              <div className="min-w-0 flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full shrink-0 ${m.last_status === 'up' ? 'bg-emerald-400' : m.last_status === 'degraded' ? 'bg-amber-400' : 'bg-red-400'}`} />
                <span className="font-semibold truncate">{m.name}</span>
                <span className="font-mono text-zinc-500 truncate">{m.target_url}</span>
              </div>
              <div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
                <span className={m.last_status === 'up' ? 'text-emerald-400' : 'text-red-400'}>{m.last_status} {m.last_http_code ? `(${m.last_http_code})` : ''}</span>
                {m.last_latency_ms != null && <span className="text-zinc-400">{m.last_latency_ms}ms</span>}
                <button onClick={async () => { await api.jarvisDeleteMonitor(m.id); refreshAll(); }} className="text-zinc-500 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Local Desktop Agent Controls */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold flex items-center gap-1.5">
            <Monitor className="w-4 h-4 text-sky-400" /> Secure Local Desktop Agent (Loopback Only)
          </div>
          <span className={`text-[11px] font-mono px-2.5 py-0.5 rounded-full border ${
            desktop?.connected ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
          }`}>
            {desktop?.connected ? '● Connected' : '○ Offline'}
          </span>
        </div>

        {!desktop?.connected && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400 space-y-1">
            <div>Run the restricted local agent on your machine to unlock app launch, windows, authorized file search, dev servers, and consented screen capture:</div>
            <div className="font-mono text-cyan-300">cd ai-assistant/desktop-agent &amp;&amp; npm start</div>
            <div className="text-[11px] text-zinc-500">All permissions default to OFF in both Security settings and <code className="font-mono">desktop-agent/permissions.json</code>.</div>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-3 text-xs">
          {/* Open Allowlisted App */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2">
            <div className="font-semibold flex items-center gap-1.5"><AppWindow className="w-3.5 h-3.5 text-cyan-400" /> Open Allowlisted App</div>
            <div className="flex gap-2">
              <select value={appId} onChange={(e) => setAppId(e.target.value)} className="flex-1 rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5">
                <option value="notepad">Notepad</option>
                <option value="calculator">Calculator</option>
                <option value="explorer">File Explorer</option>
                <option value="vscode">VS Code</option>
                <option value="chrome">Google Chrome</option>
                <option value="edge">Microsoft Edge</option>
                <option value="terminal">Terminal</option>
                <option value="settings">Windows Settings</option>
                <option value="taskmgr">Task Manager</option>
              </select>
              <button
                onClick={async () => {
                  try { const r = await api.jarvisDesktopOpenApp(appId); setDesktopOut(`Launched ${r.label || appId}`); }
                  catch (e: any) { setDesktopOut(`Blocked/Error: ${e.message}`); }
                }}
                className="rounded-lg bg-cyan-400 text-zinc-950 font-semibold px-3 py-1.5"
              >
                Launch
              </button>
            </div>
          </div>

          {/* Open Website */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2">
            <div className="font-semibold flex items-center gap-1.5"><Globe className="w-3.5 h-3.5 text-emerald-400" /> Open Website URL</div>
            <div className="flex gap-2">
              <input value={openUrl} onChange={(e) => setOpenUrl(e.target.value)} placeholder="https://github.com" className="flex-1 rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5" />
              <button
                onClick={async () => {
                  try { await api.jarvisDesktopOpenUrl(openUrl.trim()); setDesktopOut(`Opened ${openUrl}`); }
                  catch (e: any) { setDesktopOut(`Blocked/Error: ${e.message}`); }
                }}
                className="rounded-lg bg-emerald-400 text-zinc-950 font-semibold px-3 py-1.5"
              >
                Open
              </button>
            </div>
          </div>

          {/* Authorized Local File Search */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2">
            <div className="font-semibold flex items-center gap-1.5"><FolderSearch className="w-3.5 h-3.5 text-violet-400" /> Search Authorized Local Files</div>
            <div className="flex gap-2">
              <input value={fileQuery} onChange={(e) => setFileQuery(e.target.value)} placeholder="filename keyword..." className="flex-1 rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5" />
              <button
                onClick={async () => {
                  try { const r = await api.jarvisDesktopSearchFiles(fileQuery.trim()); setFileResults(r.results || []); setDesktopOut(`Found ${r.results?.length || 0} file(s).`); }
                  catch (e: any) { setDesktopOut(`Blocked/Error: ${e.message}`); }
                }}
                className="rounded-lg bg-violet-500 text-white font-semibold px-3 py-1.5"
              >
                Search
              </button>
            </div>
            {fileResults.length > 0 && (
              <div className="max-h-28 overflow-y-auto space-y-1 pt-1 font-mono text-[10px] text-zinc-400">
                {fileResults.map((f, i) => <div key={i} className="truncate">{f.isDir ? '📁' : '📄'} {f.path}</div>)}
              </div>
            )}
          </div>

          {/* Windows Management */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold flex items-center gap-1.5"><AppWindow className="w-3.5 h-3.5 text-amber-400" /> Active Windows</span>
              <button
                onClick={async () => {
                  try { const r = await api.jarvisDesktopWindows(); setWindowsList(r.windows || []); setDesktopOut(`Loaded ${r.windows?.length || 0} window(s).`); }
                  catch (e: any) { setDesktopOut(`Blocked/Error: ${e.message}`); }
                }}
                className="text-cyan-400 hover:underline text-[11px]"
              >
                List Windows
              </button>
            </div>
            <div className="max-h-28 overflow-y-auto space-y-1">
              {windowsList.map((w) => (
                <div key={w.pid} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate">{w.title}</span>
                  <button onClick={() => api.jarvisDesktopFocusWindow(w.pid).then(() => setDesktopOut(`Focused ${w.process}`)).catch((e) => setDesktopOut(e.message))} className="text-cyan-400 shrink-0">Focus</button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Dev Server Manager */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1.5"><Terminal className="w-3.5 h-3.5 text-indigo-400" /> Authorized Dev Server Tasks</span>
            <button
              onClick={async () => {
                try { const r = await api.jarvisDesktopDevList(); setDevInfo(r); }
                catch (e: any) { setDesktopOut(`Blocked/Error: ${e.message}`); }
              }}
              className="text-cyan-400 hover:underline text-[11px]"
            >
              Refresh Tasks
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <select value={devTask} onChange={(e) => setDevTask(e.target.value)} className="rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5">
              <option value="npm_dev">npm run dev</option>
              <option value="npm_start">npm start</option>
              <option value="vite_dev">Vite dev server</option>
              <option value="python_http">Python HTTP Server (8080)</option>
            </select>
            <input value={devCwd} onChange={(e) => setDevCwd(e.target.value)} placeholder="Authorized project folder path..." className="flex-1 min-w-[180px] rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5" />
            <button
              onClick={async () => {
                try {
                  const r = await api.jarvisDesktopDevStart(devTask, devCwd || undefined);
                  setDesktopOut(`Started ${r.task} (pid ${r.pid})`);
                  const list = await api.jarvisDesktopDevList(); setDevInfo(list);
                } catch (e: any) { setDesktopOut(`Blocked/Error: ${e.message}`); }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 text-white font-semibold px-3 py-1.5"
            >
              <Play className="w-3 h-3" /> Start
            </button>
          </div>
          {devInfo.running.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 pt-1 font-mono text-[11px]">
              <span className="truncate text-emerald-300">{r.task} (pid {r.pid}) · {r.cwd}</span>
              <button
                onClick={async () => {
                  await api.jarvisDesktopDevStop(r.id);
                  setDesktopOut(`Stopped ${r.task}`);
                  const list = await api.jarvisDesktopDevList(); setDevInfo(list);
                }}
                className="inline-flex items-center gap-1 text-red-400 hover:underline shrink-0"
              >
                <Square className="w-3 h-3" /> Stop
              </button>
            </div>
          ))}
        </div>

        {desktopOut && (
          <div className="flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200">
            {desktopOut.startsWith('Blocked') ? <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
            <span>{desktopOut}</span>
          </div>
        )}
      </div>
    </div>
  );
}
