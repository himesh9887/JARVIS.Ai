import os from 'node:os';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';
import { callDesktopAgent } from './desktopBridge.js';

const execFileAsync = promisify(execFile);

export interface SystemMetrics {
  source: 'desktop_agent' | 'backend_host';
  hostname: string;
  platform: string;
  uptimeSeconds: number;
  cpu: { usagePct: number; cores: number; model: string };
  memory: { usedBytes: number; totalBytes: number; usagePct: number };
  disk: { usedBytes: number; totalBytes: number; freeBytes: number; usagePct: number; drive: string };
  battery: { available: boolean; percent: number | null; charging: boolean | null };
  network: { connected: boolean; interfaces: Array<{ name: string; address: string }> };
  collectedAt: string;
}

function sampleCpuUsageMs(): Promise<number> {
  const snapshot = () => os.cpus().reduce((acc, c) => {
    const total = c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    return { idle: acc.idle + c.times.idle, total: acc.total + total };
  }, { idle: 0, total: 0 });
  const a = snapshot();
  return new Promise((resolve) => {
    setTimeout(() => {
      const b = snapshot();
      const totalDiff = b.total - a.total;
      const idleDiff = b.idle - a.idle;
      const pct = totalDiff > 0 ? Math.round(((totalDiff - idleDiff) / totalDiff) * 1000) / 10 : 0;
      resolve(Math.max(0, Math.min(100, pct)));
    }, 120);
  });
}

async function getDiskStats(): Promise<SystemMetrics['disk']> {
  const target = process.platform === 'win32' ? 'C:\\' : '/';
  try {
    const s = await fs.promises.statfs(target);
    const total = Number(s.blocks) * Number(s.bsize);
    const free = Number(s.bavail) * Number(s.bsize);
    const used = Math.max(0, total - free);
    return {
      drive: target,
      totalBytes: total,
      freeBytes: free,
      usedBytes: used,
      usagePct: total > 0 ? Math.round((used / total) * 1000) / 10 : 0,
    };
  } catch {
    return { drive: target, totalBytes: 0, freeBytes: 0, usedBytes: 0, usagePct: 0 };
  }
}

async function getBatteryStats(): Promise<SystemMetrics['battery']> {
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress'],
        { timeout: 3000, windowsHide: true }
      );
      const raw = stdout.trim();
      if (!raw) return { available: false, percent: null, charging: null };
      const parsed = JSON.parse(raw);
      return {
        available: true,
        percent: typeof parsed.EstimatedChargeRemaining === 'number' ? parsed.EstimatedChargeRemaining : null,
        charging: parsed.BatteryStatus === 2,
      };
    } catch {
      return { available: false, percent: null, charging: null };
    }
  }
  try {
    const base = '/sys/class/power_supply/BAT0';
    if (fs.existsSync(`${base}/capacity`)) {
      const pct = Number(fs.readFileSync(`${base}/capacity`, 'utf-8').trim());
      const st = fs.existsSync(`${base}/status`) ? fs.readFileSync(`${base}/status`, 'utf-8').trim().toLowerCase() : '';
      return { available: true, percent: Number.isFinite(pct) ? pct : null, charging: st === 'charging' || st === 'full' };
    }
  } catch {
    // ignore
  }
  return { available: false, percent: null, charging: null };
}

export async function collectHostMetrics(): Promise<SystemMetrics> {
  const [cpuPct, disk, battery] = await Promise.all([sampleCpuUsageMs(), getDiskStats(), getBatteryStats()]);
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const cpus = os.cpus();

  const ifaces: Array<{ name: string; address: string }> = [];
  const rawIfaces = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(rawIfaces)) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) {
        ifaces.push({ name, address: a.address });
      }
    }
  }

  return {
    source: 'backend_host',
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.release()}`,
    uptimeSeconds: Math.round(os.uptime()),
    cpu: { usagePct: cpuPct, cores: cpus.length, model: cpus[0]?.model?.trim() || 'Unknown CPU' },
    memory: {
      usedBytes: usedMem,
      totalBytes: totalMem,
      usagePct: totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0,
    },
    disk,
    battery,
    network: { connected: ifaces.length > 0, interfaces: ifaces.slice(0, 6) },
    collectedAt: new Date().toISOString(),
  };
}

export async function collectSystemMetrics(userId: string): Promise<SystemMetrics> {
  // Prefer local Desktop Agent metrics if connected
  const agentRes = await callDesktopAgent<SystemMetrics>(userId, '/system', { timeoutMs: 2500 });
  const metrics = agentRes.ok && agentRes.data ? { ...agentRes.data, source: 'desktop_agent' as const } : await collectHostMetrics();

  // Evaluate configurable alert thresholds (never spams duplicate unacknowledged alert for same category)
  try {
    const db = getDb();
    const settings = db.prepare('SELECT cpu_alert_pct, ram_alert_pct, disk_alert_pct, battery_alert_pct FROM jarvis_settings WHERE user_id = ?').get(userId) as any;
    const cpuLim = settings?.cpu_alert_pct ?? 85;
    const ramLim = settings?.ram_alert_pct ?? 85;
    const diskLim = settings?.disk_alert_pct ?? 90;
    const batLim = settings?.battery_alert_pct ?? 20;

    const checks: Array<{ triggered: boolean; category: string; severity: string; message: string }> = [
      { triggered: metrics.cpu.usagePct >= cpuLim, category: 'cpu', severity: 'warning', message: `CPU usage is high: ${metrics.cpu.usagePct}% (threshold ${cpuLim}%)` },
      { triggered: metrics.memory.usagePct >= ramLim, category: 'ram', severity: 'warning', message: `RAM usage is high: ${metrics.memory.usagePct}% (threshold ${ramLim}%)` },
      { triggered: metrics.disk.usagePct >= diskLim, category: 'disk', severity: 'critical', message: `Disk space low on ${metrics.disk.drive}: ${metrics.disk.usagePct}% used (threshold ${diskLim}%)` },
      {
        triggered: metrics.battery.available && metrics.battery.percent !== null && !metrics.battery.charging && metrics.battery.percent <= batLim,
        category: 'battery',
        severity: 'warning',
        message: `Battery is low: ${metrics.battery.percent}% (threshold ${batLim}%)`,
      },
    ];

    for (const c of checks) {
      if (!c.triggered) continue;
      const existing = db.prepare("SELECT id FROM jarvis_alerts WHERE user_id = ? AND category = ? AND acknowledged = 0 AND created_at >= datetime('now', '-30 minutes')").get(userId, c.category);
      if (!existing) {
        db.prepare('INSERT INTO jarvis_alerts (id, user_id, severity, category, message) VALUES (?, ?, ?, ?, ?)')
          .run(newId('alr'), userId, c.severity, c.category, c.message);
      }
    }
  } catch {
    // alert evaluation must never break metrics endpoint
  }

  return metrics;
}

function isBlockedPrivateIpForWebsite(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === '169.254.169.254' || h === 'metadata.google.internal') return true;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|127\.|0\.)/.test(h)) return true;
  if (h === 'localhost' || h === '::1') return true;
  return false;
}

export async function checkSingleMonitor(userId: string, monitorId: string) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM jarvis_monitors WHERE id = ? AND user_id = ?').get(monitorId, userId) as any;
  if (!row) return null;

  let status = 'down';
  let httpCode: number | null = null;
  let latencyMs: number | null = null;
  let error = '';

  try {
    const parsed = new URL(row.target_url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http/https URLs are supported');
    }
    // Block cloud metadata & internal LAN for public website checks; allow localhost ONLY for explicit dev_server monitors
    if (row.kind !== 'dev_server' && isBlockedPrivateIpForWebsite(parsed.hostname)) {
      throw new Error('Private/loopback hosts are only allowed when kind is dev_server.');
    }

    const t0 = Date.now();
    const resp = await fetch(row.target_url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(6000),
    });
    latencyMs = Date.now() - t0;
    httpCode = resp.status;
    status = resp.status >= 200 && resp.status < 400 ? 'up' : 'degraded';
  } catch (err: any) {
    error = err?.message || 'Unreachable';
    status = 'down';
  }

  db.prepare(`
    UPDATE jarvis_monitors
    SET last_status = ?, last_http_code = ?, last_latency_ms = ?, last_error = ?, last_checked_at = datetime('now')
    WHERE id = ? AND user_id = ?
  `).run(status, httpCode, latencyMs, error.slice(0, 200), monitorId, userId);

  if (status === 'down') {
    const dup = db.prepare("SELECT id FROM jarvis_alerts WHERE user_id = ? AND category = 'uptime' AND message LIKE ? AND acknowledged = 0 AND created_at >= datetime('now', '-30 minutes')")
      .get(userId, `%${row.name}%`);
    if (!dup) {
      db.prepare('INSERT INTO jarvis_alerts (id, user_id, severity, category, message) VALUES (?, ?, ?, ?, ?)')
        .run(newId('alr'), userId, 'critical', 'uptime', `Monitor down: ${row.name} (${error || `HTTP ${httpCode}`})`);
    }
  }

  return db.prepare('SELECT * FROM jarvis_monitors WHERE id = ?').get(monitorId);
}
