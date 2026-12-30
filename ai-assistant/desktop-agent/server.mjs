import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const HOST = '127.0.0.1'; // Loopback ONLY — never expose to external network
const PORT = Number(process.env.JARVIS_AGENT_PORT || 4717);
const TOKEN_FILE = path.join(__dirname, '.agent-token');
const PERMS_FILE = path.join(__dirname, 'permissions.json');

const DEFAULT_CONFIG = {
  permissions: {
    openApps: false,
    fileRead: false,
    fileWrite: false,
    screenCapture: false,
    windowManagement: false,
    openUrls: false,
    devTasks: false,
  },
  authorizedRoots: [],
};

function loadOrCreateToken() {
  if (process.env.JARVIS_AGENT_TOKEN?.trim()) return process.env.JARVIS_AGENT_TOKEN.trim();
  if (fs.existsSync(TOKEN_FILE)) {
    const existing = fs.readFileSync(TOKEN_FILE, 'utf-8').trim();
    if (existing.length >= 24) return existing;
  }
  const generated = crypto.randomBytes(32).toString('base64url');
  fs.writeFileSync(TOKEN_FILE, generated, { mode: 0o600 });
  return generated;
}

const AGENT_TOKEN = loadOrCreateToken();

function loadConfig() {
  try {
    if (!fs.existsSync(PERMS_FILE)) {
      fs.writeFileSync(PERMS_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2));
      return structuredClone(DEFAULT_CONFIG);
    }
    const raw = JSON.parse(fs.readFileSync(PERMS_FILE, 'utf-8'));
    return {
      permissions: { ...DEFAULT_CONFIG.permissions, ...(raw.permissions || {}) },
      authorizedRoots: Array.isArray(raw.authorizedRoots)
        ? raw.authorizedRoots.map((p) => path.resolve(String(p)))
        : [],
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

function saveConfig(cfg) {
  fs.writeFileSync(PERMS_FILE, JSON.stringify(cfg, null, 2));
}

function checkToken(req) {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) return false;
  const provided = Buffer.from(auth.slice(7).trim());
  const expected = Buffer.from(AGENT_TOKEN);
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

function isInsideAuthorizedRoot(targetPath, roots) {
  if (!roots.length) return false;
  const resolved = path.resolve(targetPath);
  return roots.some((root) => {
    const normRoot = path.resolve(root);
    const cmpResolved = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot;
    return cmpResolved === cmpRoot || cmpResolved.startsWith(cmpRoot + path.sep);
  });
}

// Strict allowlist of launchable apps & user folders (NO arbitrary shell command execution)
const APP_ALLOWLIST = process.platform === 'win32'
  ? {
      notepad: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.WindowsNotepad_8wekyb3d8bbwe!App'], label: 'Notepad' },
      calculator: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App'], label: 'Calculator' },
      calc: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App'], label: 'Calculator' },
      explorer: { bin: 'explorer.exe', args: [], label: 'File Manager' },
      filemanager: { bin: 'explorer.exe', args: [], label: 'File Manager' },
      files: { bin: 'explorer.exe', args: [], label: 'File Manager' },
      thispc: { bin: 'explorer.exe', args: ['shell:MyComputerFolder'], label: 'This PC' },
      downloads: { bin: 'explorer.exe', args: ['shell:Downloads'], label: 'Downloads' },
      documents: { bin: 'explorer.exe', args: ['shell:Personal'], label: 'Documents' },
      desktop: { bin: 'explorer.exe', args: ['shell:Desktop'], label: 'Desktop' },
      pictures: { bin: 'explorer.exe', args: ['shell:My Pictures'], label: 'Pictures' },
      videos: { bin: 'explorer.exe', args: ['shell:My Video'], label: 'Videos' },
      music: { bin: 'explorer.exe', args: ['shell:My Music'], label: 'Music' },
      vscode: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.VisualStudioCode'], label: 'VS Code' },
      chrome: { bin: 'cmd.exe', args: ['/c', 'start', '', 'chrome'], label: 'Google Chrome' },
      edge: { bin: 'cmd.exe', args: ['/c', 'start', '', 'msedge'], label: 'Microsoft Edge' },
      terminal: { bin: 'cmd.exe', args: ['/c', 'start', '', 'wt'], label: 'Windows Terminal' },
      cmd: { bin: 'cmd.exe', args: ['/c', 'start', '', 'cmd'], label: 'Command Prompt' },
      settings: { bin: 'explorer.exe', args: ['ms-settings:'], label: 'Windows Settings' },
      taskmgr: { bin: 'taskmgr.exe', args: [], label: 'Task Manager' },
      whatsapp: { bin: 'explorer.exe', args: ['shell:AppsFolder\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App'], label: 'WhatsApp' },
      spotify: { bin: 'explorer.exe', args: ['shell:AppsFolder\\C:\\Users\\asus\\AppData\\Roaming\\Spotify\\Spotify.exe'], label: 'Spotify' },
      paint: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.Paint_8wekyb3d8bbwe!App'], label: 'Paint' },
      photos: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.OneDrive.Photos_8wekyb3d8bbwe!OneDrive.App'], label: 'Photos' },
      camera: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.WindowsCamera_8wekyb3d8bbwe!App'], label: 'Camera' },
      store: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.WindowsStore_8wekyb3d8bbwe!App'], label: 'Microsoft Store' },
      word: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.Office.WINWORD.EXE.15'], label: 'Microsoft Word' },
      excel: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.Office.EXCEL.EXE.15'], label: 'Microsoft Excel' },
      powerpoint: { bin: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.Office.POWERPNT.EXE.15'], label: 'Microsoft PowerPoint' },
    }
  : {
      vscode: { bin: 'code', args: [], label: 'VS Code' },
      terminal: { bin: process.platform === 'darwin' ? 'open' : 'x-terminal-emulator', args: process.platform === 'darwin' ? ['-a', 'Terminal'] : [], label: 'Terminal' },
    };

async function findInstalledStartApp(query) {
  if (process.platform !== 'win32') return null;
  // Strictly sanitize to letters/numbers/spaces only — zero shell injection possible!
  const clean = String(query || '').replace(/[^a-zA-Z0-9 ]+/g, ' ').trim();
  if (clean.length < 2 || clean.length > 40) return null;
  try {
    const ps = `$q = '${clean}'; Get-StartApps | Where-Object { $_.Name -like "*$q*" } | Select-Object -First 1 Name,AppID | ConvertTo-Json -Compress`;
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 5000, windowsHide: true });
    if (!stdout.trim()) return null;
    const match = JSON.parse(stdout.trim());
    if (match?.AppID) return { name: String(match.Name || clean), appId: String(match.AppID) };
  } catch { /* ignore */ }
  return null;
}

// Strict allowlist of dev server tasks inside authorizedRoots
const DEV_TASKS = {
  npm_dev: { bin: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'dev'], label: 'npm run dev' },
  npm_start: { bin: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['start'], label: 'npm start' },
  vite_dev: { bin: process.platform === 'win32' ? 'npx.cmd' : 'npx', args: ['vite'], label: 'Vite dev server' },
  python_http: { bin: 'python', args: ['-m', 'http.server', '8080'], label: 'Python HTTP Server (8080)' },
};

const devProcesses = new Map();
let activeOverlayChild = null;

const CATEGORY_BY_EXT = {
  '.pdf': 'Documents', '.doc': 'Documents', '.docx': 'Documents', '.txt': 'Documents', '.md': 'Documents', '.pptx': 'Documents',
  '.csv': 'Data', '.xlsx': 'Data', '.json': 'Data', '.sql': 'Data',
  '.png': 'Images', '.jpg': 'Images', '.jpeg': 'Images', '.webp': 'Images', '.svg': 'Images', '.gif': 'Images',
  '.mp4': 'Videos', '.mov': 'Videos', '.mkv': 'Videos',
  '.mp3': 'Audio', '.wav': 'Audio', '.m4a': 'Audio',
  '.zip': 'Archives', '.tar': 'Archives', '.gz': 'Archives', '.7z': 'Archives',
  '.js': 'Code', '.ts': 'Code', '.tsx': 'Code', '.py': 'Code', '.html': 'Code', '.css': 'Code',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function sampleCpuPct() {
  const snap = () => os.cpus().reduce((acc, c) => {
    const t = c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    return { idle: acc.idle + c.times.idle, total: acc.total + t };
  }, { idle: 0, total: 0 });
  const a = snap();
  return new Promise((resolve) => {
    setTimeout(() => {
      const b = snap();
      const dt = b.total - a.total;
      const di = b.idle - a.idle;
      resolve(dt > 0 ? Math.max(0, Math.min(100, Math.round(((dt - di) / dt) * 1000) / 10)) : 0);
    }, 120);
  });
}

async function getSystemMetrics() {
  const cpuPct = await sampleCpuPct();
  const totalMem = os.totalmem();
  const usedMem = Math.max(0, totalMem - os.freemem());
  const drive = process.platform === 'win32' ? 'C:\\' : '/';
  let disk = { drive, totalBytes: 0, freeBytes: 0, usedBytes: 0, usagePct: 0 };
  try {
    const s = await fs.promises.statfs(drive);
    const total = Number(s.blocks) * Number(s.bsize);
    const free = Number(s.bavail) * Number(s.bsize);
    const used = Math.max(0, total - free);
    disk = { drive, totalBytes: total, freeBytes: free, usedBytes: used, usagePct: total > 0 ? Math.round((used / total) * 1000) / 10 : 0 };
  } catch { /* ignore */ }

  let battery = { available: false, percent: null, charging: null };
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress'],
        { timeout: 3000, windowsHide: true }
      );
      if (stdout.trim()) {
        const b = JSON.parse(stdout.trim());
        battery = { available: true, percent: b.EstimatedChargeRemaining ?? null, charging: b.BatteryStatus === 2 };
      }
    } catch { /* ignore */ }
  }

  const ifaces = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) ifaces.push({ name, address: a.address });
    }
  }

  return {
    source: 'desktop_agent',
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.release()}`,
    uptimeSeconds: Math.round(os.uptime()),
    cpu: { usagePct: cpuPct, cores: os.cpus().length, model: os.cpus()[0]?.model?.trim() || 'CPU' },
    memory: { usedBytes: usedMem, totalBytes: totalMem, usagePct: Math.round((usedMem / totalMem) * 1000) / 10 },
    disk,
    battery,
    network: { connected: ifaces.length > 0, interfaces: ifaces.slice(0, 6) },
    collectedAt: new Date().toISOString(),
  };
}

async function listVisibleWindows() {
  if (process.platform !== 'win32') return [];
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', "Get-Process | Where-Object { $_.MainWindowTitle -ne '' } | Select-Object Id,ProcessName,MainWindowTitle | ConvertTo-Json -Compress"],
    { timeout: 4000, windowsHide: true }
  );
  if (!stdout.trim()) return [];
  const parsed = JSON.parse(stdout.trim());
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr.map((w) => ({ pid: w.Id, process: w.ProcessName, title: w.MainWindowTitle }));
}

async function captureScreenOnce() {
  if (process.platform !== 'win32') {
    throw new Error('Screen capture helper currently supports Windows hosts; use browser screen-share consent on macOS/Linux.');
  }
  const tmpFile = path.join(os.tmpdir(), `jarvis-cap-${crypto.randomUUID()}.png`);
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save('${tmpFile.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
`;
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 10000, windowsHide: true });
    const buf = fs.readFileSync(tmpFile);
    return { imageDataUrl: `data:image/png;base64,${buf.toString('base64')}`, bytes: buf.length, capturedAt: new Date().toISOString() };
  } finally {
    try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch { /* ignore */ }
  }
}

function walkSearch(dir, query, results, limit, depth = 0) {
  if (depth > 4 || results.length >= limit) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (results.length >= limit) return;
    if (e.name === 'node_modules' || e.name === '.git' || e.name === '__pycache__') continue;
    const full = path.join(dir, e.name);
    if (e.name.toLowerCase().includes(query)) {
      let size = 0;
      try { if (e.isFile()) size = fs.statSync(full).size; } catch { /* ignore */ }
      results.push({ name: e.name, path: full, isDir: e.isDirectory(), size });
    }
    if (e.isDirectory()) walkSearch(full, query, results, limit, depth + 1);
  }
}

const server = http.createServer(async (req, res) => {
  if (!checkToken(req)) {
    sendJson(res, 401, { error: 'Unauthorized: valid JARVIS Desktop Agent Bearer token required.' });
    return;
  }

  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const cfg = loadConfig();

  try {
    if (req.method === 'GET' && url.pathname === '/status') {
      sendJson(res, 200, {
        service: 'aura-jarvis-desktop-agent',
        version: '1.0.0',
        platform: process.platform,
        hostname: os.hostname(),
        permissions: cfg.permissions,
        authorizedRoots: cfg.authorizedRoots,
        allowlistedApps: Object.keys(APP_ALLOWLIST),
        allowlistedDevTasks: Object.keys(DEV_TASKS),
        runningDevServers: Array.from(devProcesses.values()).map((d) => ({ id: d.id, task: d.task, cwd: d.cwd, pid: d.pid, startedAt: d.startedAt })),
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/system') {
      sendJson(res, 200, await getSystemMetrics());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/apps') {
      sendJson(res, 200, { apps: Object.entries(APP_ALLOWLIST).map(([id, a]) => ({ id, label: a.label })) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/apps/open') {
      if (!cfg.permissions.openApps) return sendJson(res, 403, { error: 'Agent permissions.json has openApps=false.' });
      const body = await readJsonBody(req);
      const rawKey = String(body.app || '').toLowerCase().trim();
      const normKey = rawKey.replace(/\s+/g, '');
      const entry = APP_ALLOWLIST[rawKey] || APP_ALLOWLIST[normKey];
      if (rawKey === 'whatsapp' || normKey === 'whatsapp') {
        if (!cfg.permissions.openApps) return sendJson(res, 403, { error: 'Agent permissions.json has openApps=false.' });
        const psFocus = path.join(__dirname, 'focus-whatsapp.ps1');
        spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psFocus], {
          detached: true, stdio: 'ignore', windowsHide: true,
        }).unref();
        sendJson(res, 200, { ok: true, launched: 'whatsapp', label: 'WhatsApp' });
        return;
      }
      if (entry) {
        const child = spawn(entry.bin, entry.args, { detached: true, stdio: 'ignore', windowsHide: true });
        child.unref();
        sendJson(res, 200, { ok: true, launched: normKey, label: entry.label });
        return;
      }
      // Safe dynamic lookup for any other installed Windows Start Menu app (e.g. Telegram, Discord, Zoom, Canva, etc.)
      const found = await findInstalledStartApp(rawKey);
      if (found) {
        if (found.appId.toLowerCase().endsWith('.exe') && fs.existsSync(found.appId)) {
          spawn(found.appId, [], { detached: true, stdio: 'ignore' }).unref();
        } else {
          spawn('explorer.exe', [`shell:AppsFolder\\${found.appId}`], { detached: true, stdio: 'ignore' }).unref();
        }
        sendJson(res, 200, { ok: true, launched: found.name, label: found.name, appId: found.appId });
        return;
      }
      return sendJson(res, 404, { error: `App '${rawKey}' not found on this PC.` });
    }

    if (req.method === 'POST' && url.pathname === '/browser/open') {
      if (!cfg.permissions.openUrls) return sendJson(res, 403, { error: 'Agent permissions.json has openUrls=false.' });
      const body = await readJsonBody(req);
      const parsed = new URL(String(body.url || ''));
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return sendJson(res, 400, { error: 'Only http/https URLs are permitted.' });
      }
      if (process.platform === 'win32') {
        // Use rundll32 url.dll,FileProtocolHandler or explorer.exe so Windows brings a real browser tab to front reliably
        spawn('explorer.exe', [parsed.toString()], { detached: true, stdio: 'ignore' }).unref();
      } else if (process.platform === 'darwin') {
        spawn('open', [parsed.toString()], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('xdg-open', [parsed.toString()], { detached: true, stdio: 'ignore' }).unref();
      }
      sendJson(res, 200, { ok: true, opened: parsed.toString() });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/windows') {
      if (!cfg.permissions.windowManagement) return sendJson(res, 403, { error: 'Agent permissions.json has windowManagement=false.' });
      sendJson(res, 200, { windows: await listVisibleWindows() });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/windows/focus-jarvis') {
      if (!cfg.permissions.windowManagement) return sendJson(res, 403, { error: 'Agent permissions.json has windowManagement=false.' });
      if (process.platform !== 'win32') return sendJson(res, 501, { error: 'Window focus supported on Windows hosts.' });
      const psFocus = path.join(__dirname, 'focus-jarvis.ps1');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psFocus],
        { timeout: 5000, windowsHide: true }
      );
      sendJson(res, 200, { ok: true, detail: stdout.trim() });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/windows/focus') {
      if (!cfg.permissions.windowManagement) return sendJson(res, 403, { error: 'Agent permissions.json has windowManagement=false.' });
      const body = await readJsonBody(req);
      const pid = Number(body.pid);
      if (!Number.isInteger(pid) || pid <= 0) return sendJson(res, 400, { error: 'Valid numeric pid required.' });
      if (process.platform !== 'win32') return sendJson(res, 501, { error: 'Window focus supported on Windows hosts.' });
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject WScript.Shell).AppActivate(${pid})`],
        { timeout: 4000, windowsHide: true }
      );
      sendJson(res, 200, { ok: true, pid });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/files/search') {
      if (!cfg.permissions.fileRead) return sendJson(res, 403, { error: 'Agent permissions.json has fileRead=false.' });
      const body = await readJsonBody(req);
      const q = String(body.query || '').trim().toLowerCase();
      if (!q) return sendJson(res, 400, { error: 'Search query required.' });
      const roots = body.root ? [path.resolve(String(body.root))] : cfg.authorizedRoots;
      const safeRoots = roots.filter((r) => isInsideAuthorizedRoot(r, cfg.authorizedRoots));
      if (!safeRoots.length) return sendJson(res, 403, { error: 'No authorizedRoots configured in desktop-agent/permissions.json.' });
      const results = [];
      for (const r of safeRoots) walkSearch(r, q, results, 50);
      sendJson(res, 200, { query: q, results });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/files/organize') {
      const body = await readJsonBody(req);
      const dryRun = body.dryRun !== false;
      if (!dryRun && !cfg.permissions.fileWrite) return sendJson(res, 403, { error: 'Agent permissions.json has fileWrite=false.' });
      if (dryRun && !cfg.permissions.fileRead) return sendJson(res, 403, { error: 'Agent permissions.json has fileRead=false.' });
      const folder = path.resolve(String(body.folder || cfg.authorizedRoots[0] || ''));
      if (!isInsideAuthorizedRoot(folder, cfg.authorizedRoots)) {
        return sendJson(res, 403, { error: 'Folder is outside authorizedRoots.' });
      }
      const moves = [];
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        const cat = CATEGORY_BY_EXT[ext];
        if (!cat) continue;
        const from = path.join(folder, entry.name);
        const destDir = path.join(folder, cat);
        const to = path.join(destDir, entry.name);
        moves.push({ file: entry.name, category: cat, from, to });
        if (!dryRun) {
          fs.mkdirSync(destDir, { recursive: true });
          if (!fs.existsSync(to)) fs.renameSync(from, to);
        }
      }
      sendJson(res, 200, { ok: true, dryRun, folder, moves });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/files/delete') {
      if (!cfg.permissions.fileWrite) return sendJson(res, 403, { error: 'Agent permissions.json has fileWrite=false.' });
      const body = await readJsonBody(req);
      if (body.confirmed !== true) return sendJson(res, 409, { error: 'Explicit confirmation required before deletion.' });
      const target = path.resolve(String(body.path || ''));
      if (!isInsideAuthorizedRoot(target, cfg.authorizedRoots)) {
        return sendJson(res, 403, { error: 'Target path is outside authorizedRoots.' });
      }
      if (!fs.existsSync(target)) return sendJson(res, 404, { error: 'File not found.' });
      fs.unlinkSync(target);
      sendJson(res, 200, { ok: true, deleted: target });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/screen/capture') {
      if (!cfg.permissions.screenCapture) return sendJson(res, 403, { error: 'Agent permissions.json has screenCapture=false.' });
      if (req.headers['x-user-consent'] !== 'true') {
        return sendJson(res, 403, { error: 'Explicit user consent header (x-user-consent: true) required. Silent capture is forbidden.' });
      }
      sendJson(res, 200, await captureScreenOnce());
      return;
    }

    if (req.method === 'POST' && url.pathname === '/screen/click') {
      if (!cfg.permissions.screenCapture) return sendJson(res, 403, { error: 'Agent permissions.json has screenCapture=false.' });
      if (process.platform !== 'win32') return sendJson(res, 501, { error: 'Screen click currently supports Windows hosts.' });
      const body = await readJsonBody(req);
      if (body.confirmed !== true) return sendJson(res, 409, { error: 'Explicit user opt-in (confirmed: true) required.' });
      const xPct = Math.max(0, Math.min(100, Number(body.xPct)));
      const yPct = Math.max(0, Math.min(100, Number(body.yPct)));
      if (!Number.isFinite(xPct) || !Number.isFinite(yPct)) return sendJson(res, 400, { error: 'Valid xPct and yPct required.' });
      const psClick = path.join(__dirname, 'screen-click.ps1');
      const { stdout: resOut } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; Write-Output "$($b.Width),$($b.Height)"'],
        { timeout: 4000, windowsHide: true }
      );
      const [w, h] = resOut.trim().split(',').map(Number);
      const x = Math.round(((w || 1920) * xPct) / 100);
      const y = Math.round(((h || 1080) * yPct) / 100);
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psClick, '-X', String(x), '-Y', String(y)],
        { timeout: 6000, windowsHide: true }
      );
      sendJson(res, 200, { ok: true, x, y, detail: stdout.trim() });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/screen/highlight') {
      if (!cfg.permissions.screenCapture) return sendJson(res, 403, { error: 'Agent permissions.json has screenCapture=false.' });
      if (process.platform !== 'win32') return sendJson(res, 501, { error: 'Screen highlight currently supports Windows hosts.' });
      const body = await readJsonBody(req);
      const xPct = Math.max(0, Math.min(98, Number(body.xPct ?? 50)));
      const yPct = Math.max(0, Math.min(98, Number(body.yPct ?? 50)));
      const wPct = Math.max(4, Math.min(50, Number(body.wPct ?? 12)));
      const hPct = Math.max(3, Math.min(30, Number(body.hPct ?? 6)));
      const label = String(body.label || 'JARVIS: Click here').slice(0, 60);
      const { stdout: resOut } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; Write-Output "$($b.Width),$($b.Height)"'],
        { timeout: 4000, windowsHide: true }
      );
      const [sw, sh] = resOut.trim().split(',').map(Number);
      const W = Math.round(((sw || 1920) * wPct) / 100);
      const H = Math.round(((sh || 1080) * hPct) / 100);
      const X = Math.round(((sw || 1920) * xPct) / 100 - W / 2);
      const Y = Math.round(((sh || 1080) * yPct) / 100 - H / 2);
      if (activeOverlayChild) {
        try { activeOverlayChild.kill(); } catch { /* ignore */ }
        activeOverlayChild = null;
      }
      const psOverlay = path.join(__dirname, 'highlight-overlay.ps1');
      activeOverlayChild = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', psOverlay, '-X', String(X), '-Y', String(Y), '-W', String(W), '-H', String(H), '-Label', label, '-DurationMs', '7000'],
        { detached: true, stdio: 'ignore', windowsHide: true }
      );
      activeOverlayChild.unref();
      sendJson(res, 200, { ok: true, x: X, y: Y, w: W, h: H, label });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/dev/list') {
      sendJson(res, 200, {
        tasks: Object.entries(DEV_TASKS).map(([id, t]) => ({ id, label: t.label })),
        running: Array.from(devProcesses.values()).map((d) => ({ id: d.id, task: d.task, cwd: d.cwd, pid: d.pid, startedAt: d.startedAt, recentLog: d.logs.slice(-15) })),
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/dev/start') {
      if (!cfg.permissions.devTasks) return sendJson(res, 403, { error: 'Agent permissions.json has devTasks=false.' });
      const body = await readJsonBody(req);
      const taskKey = String(body.task || '').trim();
      const spec = DEV_TASKS[taskKey];
      if (!spec) return sendJson(res, 400, { error: `Dev task '${taskKey}' is not allowlisted.` });
      const cwd = path.resolve(String(body.cwd || cfg.authorizedRoots[0] || ''));
      if (!isInsideAuthorizedRoot(cwd, cfg.authorizedRoots)) {
        return sendJson(res, 403, { error: 'Project directory must be inside authorizedRoots.' });
      }
      const id = `dev_${crypto.randomUUID().slice(0, 8)}`;
      const child = spawn(spec.bin, spec.args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const entry = { id, task: taskKey, cwd, pid: child.pid, startedAt: new Date().toISOString(), child, logs: [] };
      const pushLog = (chunk) => {
        entry.logs.push(chunk.toString('utf-8').slice(0, 300));
        if (entry.logs.length > 40) entry.logs.shift();
      };
      child.stdout?.on('data', pushLog);
      child.stderr?.on('data', pushLog);
      child.on('exit', () => { devProcesses.delete(id); });
      devProcesses.set(id, entry);
      sendJson(res, 201, { ok: true, id, task: taskKey, cwd, pid: child.pid });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/dev/stop') {
      const body = await readJsonBody(req);
      const id = String(body.id || '');
      const entry = devProcesses.get(id);
      if (!entry) return sendJson(res, 404, { error: 'Dev server process not found.' });
      entry.child.kill();
      devProcesses.delete(id);
      sendJson(res, 200, { ok: true, stopped: id });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/system/control') {
      if (!cfg.permissions.openApps) return sendJson(res, 403, { error: 'Enable openApps permission in desktop-agent/permissions.json & Security settings for Quick Controls.' });
      if (process.platform !== 'win32') return sendJson(res, 501, { error: 'Quick system controls currently support Windows hosts.' });
      const body = await readJsonBody(req);
      const action = String(body.action || '').trim();
      const allowed = new Set(['volume_up', 'volume_down', 'volume_set', 'mute', 'play_pause', 'brightness_up', 'brightness_down', 'brightness_set', 'lock_screen']);
      if (!allowed.has(action)) return sendJson(res, 400, { error: `Unsupported quick control action: ${action}` });
      const valNum = Number.isFinite(Number(body.value)) ? Math.round(Number(body.value)) : -1;
      const psPath = path.join(__dirname, 'system-control.ps1');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psPath, '-Action', action, '-Value', String(valNum)],
        { timeout: 10000, windowsHide: true }
      );
      const parsed = (() => { try { return JSON.parse(stdout.trim()); } catch { return { ok: true, action, message: stdout.trim() }; } })();
      sendJson(res, 200, parsed);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/system/urgent-ring') {
      if (process.platform !== 'win32') return sendJson(res, 200, { ok: true, note: 'Non-Windows host' });
      const body = await readJsonBody(req);
      const sender = String(body.sender || 'WhatsApp Contact').slice(0, 60);
      const msg = String(body.message || 'Urgent message').slice(0, 160);
      const psRing = path.join(__dirname, 'urgent-ring.ps1');
      spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psRing, '-Sender', sender, '-Message', msg],
        { detached: true, stdio: 'ignore', windowsHide: true }
      ).unref();
      sendJson(res, 200, { ok: true, ringing: true });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/system/power') {
      if (!cfg.permissions.openApps) return sendJson(res, 403, { error: 'Enable openApps permission in desktop-agent/permissions.json & Security settings for power actions.' });
      if (process.platform !== 'win32') return sendJson(res, 501, { error: 'System power controls currently support Windows hosts.' });
      const body = await readJsonBody(req);
      const action = String(body.action || '').trim();
      const allowed = new Set(['shutdown', 'restart', 'sleep', 'cancel_shutdown']);
      if (!allowed.has(action)) return sendJson(res, 400, { error: `Unsupported power action: ${action}` });
      if (action !== 'cancel_shutdown' && body.confirmed !== true) {
        return sendJson(res, 409, { error: 'Explicit user confirmation (confirmed: true) is required before shutdown, restart, or sleep.' });
      }
      const delaySec = Number.isFinite(Number(body.delaySeconds)) ? Math.max(5, Math.min(300, Math.round(Number(body.delaySeconds)))) : 15;
      const psPath = path.join(__dirname, 'system-control.ps1');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psPath, '-Action', action, '-Value', String(delaySec)],
        { timeout: 10000, windowsHide: true }
      );
      const parsed = (() => { try { return JSON.parse(stdout.trim()); } catch { return { ok: true, action, message: stdout.trim() }; } })();
      sendJson(res, 200, parsed);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/system/urgent-ring') {
      if (process.platform !== 'win32') return sendJson(res, 200, { ok: true, note: 'Non-Windows host' });
      const body = await readJsonBody(req);
      const sender = String(body.sender || 'WhatsApp Contact').slice(0, 60);
      const msg = String(body.message || 'Urgent message').slice(0, 160);
      const psRing = path.join(__dirname, 'urgent-ring.ps1');
      spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psRing, '-Sender', sender, '-Message', msg],
        { detached: true, stdio: 'ignore', windowsHide: true }
      ).unref();
      sendJson(res, 200, { ok: true, ringing: true });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/whatsapp/send') {
      if (!cfg.permissions.openApps) return sendJson(res, 403, { error: 'Enable openApps permission in Security settings & permissions.json to use WhatsApp automation.' });
      if (process.platform !== 'win32') return sendJson(res, 501, { error: 'WhatsApp Desktop automation currently supports Windows hosts.' });
      const body = await readJsonBody(req);
      // Allow either explicit per-request confirmed=true OR explicit user opt-in autoSendWhatsApp=true in permissions.json
      if (body.confirmed !== true && cfg.permissions.autoSendWhatsApp !== true) {
        return sendJson(res, 409, { error: 'Explicit user confirmation or permissions.autoSendWhatsApp=true is required.' });
      }
      const recipient = String(body.recipient || '').trim();
      const message = String(body.message || '').trim();
      const autoSend = body.autoSend !== false;
      if (!recipient || !message) return sendJson(res, 400, { error: 'Both recipient and message are required.' });

      const rawDigits = recipient.replace(/[^\d]/g, '');
      const normalizedDigits = rawDigits.length === 11 && rawDigits.startsWith('0') ? rawDigits.slice(1) : rawDigits;
      const isPhone = /^\+?[\d\s()-]{8,20}$/.test(recipient) && normalizedDigits.length >= 10 && normalizedDigits.length <= 15;
      const phone = isPhone ? (normalizedDigits.length === 10 ? `91${normalizedDigits}` : normalizedDigits) : '';

      const recB64 = Buffer.from(recipient, 'utf8').toString('base64');
      const msgB64 = Buffer.from(message, 'utf8').toString('base64');
      const psPath = path.join(__dirname, 'whatsapp-send.ps1');

      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA',
          '-File', psPath,
          '-RecipientB64', recB64,
          '-MessageB64', msgB64,
          '-AutoSend', autoSend ? 'true' : 'false',
          '-Phone', phone,
        ],
        { timeout: 40000, windowsHide: true }
      );
      sendJson(res, 200, {
        ok: true,
        mode: isPhone ? 'phone_deeplink' : 'desktop_app',
        recipient: isPhone ? phone : recipient,
        message,
        sent: autoSend,
        detail: stdout.trim(),
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/emergency-stop') {
      let killed = 0;
      for (const [id, entry] of devProcesses.entries()) {
        try { entry.child.kill(); killed++; } catch { /* ignore */ }
        devProcesses.delete(id);
      }
      saveConfig(structuredClone(DEFAULT_CONFIG));
      sendJson(res, 200, { ok: true, stoppedDevServers: killed, permissionsResetToFalse: true });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || 'Internal agent error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[JARVIS Desktop Agent] Listening strictly on http://${HOST}:${PORT}`);
  console.log(`[JARVIS Desktop Agent] Pairing token file: ${TOKEN_FILE}`);
  console.log(`[JARVIS Desktop Agent] Permissions file: ${PERMS_FILE}`);
  console.log('[JARVIS Desktop Agent] All permissions default to FALSE until explicitly enabled.');
});
