import { env } from '../config/env.js';
import { isPineconeConfigured } from '../services/vectorMemory.js';
import { listGitHubRepos, pushFileToGitHub, sendSlackWebhook, sendWhatsAppWebhook } from '../services/jarvis/actionApis.js';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../database/db.js';
import { newId } from '../utils/crypto.js';
import { requireAuth } from '../middleware/auth.js';
import { writeAudit } from '../utils/audit.js';
import { listConfiguredModels } from '../providers/aiOrchestrator.js';
import { isElevenLabsConfigured } from '../services/elevenlabs.js';
import { emergencyStopUser, listActiveRuns, stopRun } from '../services/jarvis/security.js';
import {
  buildWhatsAppDeepLink,
  clearMobileActionHistory,
  draftMobileWhatsAppMessage,
  listMobileActionHistory,
  parseMobileOperatorIntent,
  recordMobileActionResult,
  validateAndFormatPhone,
} from '../services/jarvis/mobileOperator.js';
import {
  createDeviceHandoffTask,
  getLostMode,
  listDeviceLocations,
  listUserDevices,
  registerUserDevice,
  setLostMode,
  upsertDeviceLocation,
} from '../services/jarvis/deviceSync.js';
import { callDesktopAgent, DEFAULT_DESKTOP_PERMISSIONS, getDesktopAgentStatus, getUserDesktopPermissions } from '../services/jarvis/desktopBridge.js';
import { checkSingleMonitor, collectSystemMetrics } from '../services/jarvis/systemMonitor.js';
import { analyzeScreenImage, isVisionConfigured } from '../services/jarvis/screenAnalyzer.js';
import { isHomeAssistantConfigured, sendSmartDeviceCommand } from '../services/jarvis/smartHome.js';
import { getAgentRosterWithStatus, getJarvisRun, runJarvisOrchestrator } from '../services/jarvis/orchestrator.js';
import { ackReminder, listReminders } from '../services/jarvis/reminders.js';
import { executeWorkflow } from '../services/jarvis/automationEngine.js';
import {
  addProtectedChat,
  ackUrgentAlert,
  approveAndSendWhatsAppReply,
  connectWhatsApp,
  disconnectWhatsApp,
  getUserLiveAvailability,
  getWhatsAppStatus,
  listProtectedChats,
  listUrgentAlerts,
  listWhatsAppInbox,
  reconnectWhatsApp,
  removeProtectedChat,
  requestWhatsAppPairingCode,
  setUserLiveAvailability,
  setWhatsAppAutoReply,
  skipWhatsAppReply,
} from '../services/jarvis/whatsappBridge.js';
import {
  analyzeCertificateForLinkedIn,
  approveSocialInboxItem,
  buildOAuthStartUrl,
  completeOAuthCallback,
  createCalendarEvent,
  disconnectHubProvider,
  draftEmailWithAI,
  listCalendarEvents,
  listConnectionsStatus,
  listSocialInbox,
  publishFacebookPost,
  publishLinkedInPost,
  saveConnectionCredentials,
  sendGmailEmail,
  skipSocialInboxItem,
  syncSocialInbox,
  type HubProvider,
} from '../services/jarvis/socialHub.js';
import { generateProjectDocumentationPdf, resolveSafePdfPath } from '../services/jarvis/pdfDocs.js';

export const jarvisRouter = Router();
jarvisRouter.use(requireAuth);

function ensureSettings(userId: string) {
  const db = getDb();
  db.prepare('INSERT OR IGNORE INTO jarvis_settings (user_id) VALUES (?)').run(userId);
  const row = db.prepare('SELECT * FROM jarvis_settings WHERE user_id = ?').get(userId) as any;
  return {
    ...row,
    desktop_permissions: (() => {
      try { return { ...DEFAULT_DESKTOP_PERMISSIONS, ...JSON.parse(row.desktop_permissions_json || '{}') }; }
      catch { return { ...DEFAULT_DESKTOP_PERMISSIONS }; }
    })(),
  };
}

// ---- Overall Status ----
jarvisRouter.get('/status', async (req, res) => {
  const userId = req.user!.id;
  const db = getDb();
  const settings = ensureSettings(userId);
  const desktop = await getDesktopAgentStatus(userId);
  const vision = isVisionConfigured();
  const models = listConfiguredModels().filter((m) => m.configured);
  const unackAlerts = (db.prepare('SELECT COUNT(*) AS c FROM jarvis_alerts WHERE user_id = ? AND acknowledged = 0').get(userId) as any).c;
  const activeRuns = listActiveRuns(userId);

  res.json({
    online: true,
    aiConfigured: models.length > 0,
    configuredModelCount: models.length,
    elevenlabsConfigured: isElevenLabsConfigured(),
    vision,
    desktopAgent: desktop,
    smartHome: {
      homeAssistantConfigured: isHomeAssistantConfigured(),
      registeredDevices: (db.prepare('SELECT COUNT(*) AS c FROM jarvis_smart_devices WHERE user_id = ?').get(userId) as any).c,
    },
    unacknowledgedAlerts: unackAlerts,
    activeRuns,
    wakeWord: settings.wake_word,
    wakeWordEnabled: Boolean(settings.wake_word_enabled),
  });
});

// ---- Settings & Permissions ----
jarvisRouter.get('/settings', (req, res) => {
  res.json({ settings: ensureSettings(req.user!.id) });
});

jarvisRouter.patch('/settings', (req, res) => {
  const schema = z.object({
    wake_word: z.string().min(2).max(40).optional(),
    wake_word_enabled: z.boolean().optional(),
    continuous_voice: z.boolean().optional(),
    response_style: z.enum(['concise', 'balanced', 'detailed']).optional(),
    language: z.enum(['en', 'hi', 'hinglish']).optional(),
    voice_id: z.string().max(80).optional(),
    voice_model_id: z.enum(['eleven_multilingual_v2', 'eleven_flash_v2_5']).optional(),
    voice_speed: z.number().min(0.7).max(1.2).optional(),
    voice_stability: z.number().min(0).max(1).optional(),
    voice_volume: z.number().min(0).max(1).optional(),
    agent_url: z.string().url().max(200).optional(),
    agent_enabled: z.boolean().optional(),
    cpu_alert_pct: z.number().int().min(30).max(100).optional(),
    ram_alert_pct: z.number().int().min(30).max(100).optional(),
    disk_alert_pct: z.number().int().min(30).max(100).optional(),
    battery_alert_pct: z.number().int().min(5).max(80).optional(),
    desktop_permissions: z.object({
      openApps: z.boolean().optional(),
      fileRead: z.boolean().optional(),
      fileWrite: z.boolean().optional(),
      screenCapture: z.boolean().optional(),
      windowManagement: z.boolean().optional(),
      openUrls: z.boolean().optional(),
      devTasks: z.boolean().optional(),
      autoSendWhatsApp: z.boolean().optional(),
    }).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid JARVIS settings', details: parsed.error.flatten() }); return; }

  const userId = req.user!.id;
  const current = ensureSettings(userId);
  const d = parsed.data;
  const db = getDb();

  if (d.agent_url) {
    try {
      const u = new URL(d.agent_url);
      if (!['127.0.0.1', 'localhost', '::1'].includes(u.hostname.toLowerCase())) {
        res.status(400).json({ error: 'Desktop agent URL must be a loopback address (127.0.0.1 or localhost).' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Invalid agent URL.' });
      return;
    }
  }

  const nextPerms = d.desktop_permissions ? { ...current.desktop_permissions, ...d.desktop_permissions } : current.desktop_permissions;
  db.prepare(`
    UPDATE jarvis_settings SET
      wake_word = ?, wake_word_enabled = ?, continuous_voice = ?, response_style = ?, language = ?,
      voice_id = ?, voice_model_id = ?, voice_speed = ?, voice_stability = ?, voice_volume = ?, agent_url = ?, agent_enabled = ?,
      cpu_alert_pct = ?, ram_alert_pct = ?, disk_alert_pct = ?, battery_alert_pct = ?,
      desktop_permissions_json = ?, updated_at = datetime('now')
    WHERE user_id = ?
  `).run(
    d.wake_word ?? current.wake_word,
    d.wake_word_enabled !== undefined ? (d.wake_word_enabled ? 1 : 0) : current.wake_word_enabled,
    d.continuous_voice !== undefined ? (d.continuous_voice ? 1 : 0) : current.continuous_voice,
    d.response_style ?? current.response_style,
    d.language ?? current.language,
    d.voice_id ?? current.voice_id,
    d.voice_model_id ?? current.voice_model_id ?? 'eleven_multilingual_v2',
    d.voice_speed ?? current.voice_speed,
    d.voice_stability ?? current.voice_stability,
    d.voice_volume ?? current.voice_volume ?? 1.0,
    d.agent_url ?? current.agent_url,
    d.agent_enabled !== undefined ? (d.agent_enabled ? 1 : 0) : current.agent_enabled,
    d.cpu_alert_pct ?? current.cpu_alert_pct,
    d.ram_alert_pct ?? current.ram_alert_pct,
    d.disk_alert_pct ?? current.disk_alert_pct,
    d.battery_alert_pct ?? current.battery_alert_pct,
    JSON.stringify(nextPerms),
    userId
  );

  if (d.desktop_permissions) {
    writeAudit('jarvis.permissions.updated', { userId, details: nextPerms });
  }
  res.json({ settings: ensureSettings(userId) });
});

// ---- Multi-Agent Roster & Orchestrator ----
jarvisRouter.get('/agents', (req, res) => {
  res.json({ agents: getAgentRosterWithStatus(req.user!.id) });
});

jarvisRouter.post('/orchestrate', async (req, res) => {
  if (req.user?.chat_enabled === 0) {
    res.status(403).json({ error: 'Your talk/chat access has been paused by Super Admin.' });
    return;
  }
  const schema = z.object({
    prompt: z.string().min(1).max(4000),
    confirmed: z.boolean().optional(),
    providerId: z.string().optional(),
    modelName: z.string().optional(),
    language: z.enum(['en', 'hi', 'hinglish']).optional(),
    responseStyle: z.enum(['concise', 'balanced', 'detailed']).optional(),
    agentId: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Prompt is required.' }); return; }

  const run = await runJarvisOrchestrator(req.user!.id, parsed.data);
  res.status(201).json({ run });
});

jarvisRouter.post('/orchestrate/confirm/:runId', async (req, res) => {
  const approve = req.body?.approve === true;
  const db = getDb();
  const existing = db.prepare('SELECT * FROM jarvis_agent_runs WHERE id = ? AND user_id = ?').get(req.params.runId, req.user!.id) as any;
  if (!existing) { res.status(404).json({ error: 'Run not found.' }); return; }
  if (existing.status !== 'awaiting_confirmation') {
    res.status(400).json({ error: 'This run is not awaiting confirmation.' });
    return;
  }
  if (!approve) {
    db.prepare("UPDATE jarvis_agent_runs SET status = 'stopped', result = 'Action cancelled by user.', ended_at = datetime('now') WHERE id = ?").run(existing.id);
    writeAudit('jarvis.orchestrate.cancelled', { userId: req.user!.id, resource: existing.id });
    res.json({ run: getJarvisRun(req.user!.id, existing.id) });
    return;
  }
  db.prepare("UPDATE jarvis_agent_runs SET status = 'approved', ended_at = datetime('now') WHERE id = ?").run(existing.id);
  const run = await runJarvisOrchestrator(req.user!.id, { prompt: existing.prompt, confirmed: true });
  res.json({ run });
});

jarvisRouter.get('/runs', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM jarvis_agent_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT 30').all(req.user!.id) as any[];
  res.json({
    runs: rows.map((r) => ({
      ...r,
      selected_agents: (() => { try { return JSON.parse(r.selected_agents_json || '[]'); } catch { return []; } })(),
    })),
    activeRuns: listActiveRuns(req.user!.id),
  });
});

jarvisRouter.get('/runs/:id', (req, res) => {
  const run = getJarvisRun(req.user!.id, req.params.id);
  if (!run) { res.status(404).json({ error: 'Run not found.' }); return; }
  res.json({ run });
});

jarvisRouter.post('/stop/:runId', (req, res) => {
  const stopped = stopRun(req.user!.id, req.params.runId);
  writeAudit('jarvis.stop_run', { userId: req.user!.id, resource: req.params.runId, details: { stopped } });
  res.json({ ok: true, stopped });
});

jarvisRouter.post('/emergency-stop', async (req, res) => {
  const userId = req.user!.id;
  const aborted = emergencyStopUser(userId);
  // Pause all backend-side desktop permissions immediately on emergency stop
  const perms = Object.fromEntries(Object.keys(DEFAULT_DESKTOP_PERMISSIONS).map((k) => [k, false]));
  getDb().prepare("UPDATE jarvis_settings SET desktop_permissions_json = ?, wake_word_enabled = 0, continuous_voice = 0, updated_at = datetime('now') WHERE user_id = ?")
    .run(JSON.stringify(perms), userId);
  const agentStop = await callDesktopAgent(userId, '/emergency-stop', { method: 'POST', timeoutMs: 3000 });
  writeAudit('jarvis.emergency_stop', { userId, details: { abortedRuns: aborted.stoppedCount, agentNotified: agentStop.ok } });
  res.json({
    ok: true,
    abortedRuns: aborted.stoppedCount,
    desktopPermissionsReset: true,
    desktopAgentStopped: agentStop.ok,
  });
});

// ---- System Monitoring & Uptime ----
jarvisRouter.get('/system/metrics', async (req, res) => {
  const metrics = await collectSystemMetrics(req.user!.id);
  res.json({ metrics });
});

jarvisRouter.get('/monitors', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM jarvis_monitors WHERE user_id = ? ORDER BY created_at DESC').all(req.user!.id);
  res.json({ monitors: rows });
});

jarvisRouter.post('/monitors', async (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(80),
    target_url: z.string().url().max(400),
    kind: z.enum(['website', 'dev_server']).default('website'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Valid name and URL are required.' }); return; }
  const id = newId('mon');
  getDb().prepare('INSERT INTO jarvis_monitors (id, user_id, name, target_url, kind) VALUES (?, ?, ?, ?, ?)')
    .run(id, req.user!.id, parsed.data.name.trim(), parsed.data.target_url.trim(), parsed.data.kind);
  const checked = await checkSingleMonitor(req.user!.id, id);
  res.status(201).json({ monitor: checked });
});

jarvisRouter.delete('/monitors/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM jarvis_monitors WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Monitor not found.' }); return; }
  res.json({ ok: true });
});

jarvisRouter.post('/monitors/check', async (req, res) => {
  const rows = getDb().prepare('SELECT id FROM jarvis_monitors WHERE user_id = ? AND enabled = 1').all(req.user!.id) as Array<{ id: string }>;
  const results = [];
  for (const r of rows) {
    results.push(await checkSingleMonitor(req.user!.id, r.id));
  }
  res.json({ monitors: results });
});

jarvisRouter.get('/alerts', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM jarvis_alerts WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(req.user!.id);
  res.json({ alerts: rows });
});

jarvisRouter.patch('/alerts/:id/ack', (req, res) => {
  getDb().prepare('UPDATE jarvis_alerts SET acknowledged = 1 WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  res.json({ ok: true });
});

// ---- Desktop Agent Bridge (Strictly Permission-Gated) ----
jarvisRouter.get('/desktop/status', async (req, res) => {
  res.json(await getDesktopAgentStatus(req.user!.id));
});

jarvisRouter.get('/desktop/apps', async (req, res) => {
  const r = await callDesktopAgent(req.user!.id, '/apps');
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/apps/open', async (req, res) => {
  const appName = String(req.body?.app || '').trim();
  if (!appName) { res.status(400).json({ error: 'App identifier required.' }); return; }
  const r = await callDesktopAgent(req.user!.id, '/apps/open', { method: 'POST', permissionKey: 'openApps', body: { app: appName } });
  writeAudit('jarvis.desktop.open_app', { userId: req.user!.id, resource: appName, details: { ok: r.ok } });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/browser/open', async (req, res) => {
  const schema = z.object({ url: z.string().url().max(1000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Valid http/https URL required.' }); return; }
  const r = await callDesktopAgent(req.user!.id, '/browser/open', { method: 'POST', permissionKey: 'openUrls', body: { url: parsed.data.url } });
  writeAudit('jarvis.desktop.open_url', { userId: req.user!.id, resource: parsed.data.url, details: { ok: r.ok } });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.get('/desktop/windows', async (req, res) => {
  const r = await callDesktopAgent(req.user!.id, '/windows', { permissionKey: 'windowManagement' });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/windows/focus', async (req, res) => {
  const r = await callDesktopAgent(req.user!.id, '/windows/focus', { method: 'POST', permissionKey: 'windowManagement', body: req.body });
  writeAudit('jarvis.desktop.focus_window', { userId: req.user!.id, details: { ok: r.ok, target: req.body?.pid || req.body?.title } });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/windows/focus-jarvis', async (req, res) => {
  const r = await callDesktopAgent(req.user!.id, '/windows/focus-jarvis', { method: 'POST', permissionKey: 'windowManagement', timeoutMs: 6000 });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/files/search', async (req, res) => {
  const r = await callDesktopAgent(req.user!.id, '/files/search', { method: 'POST', permissionKey: 'fileRead', body: req.body });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/files/organize', async (req, res) => {
  const dryRun = req.body?.dryRun !== false;
  const r = await callDesktopAgent(req.user!.id, '/files/organize', {
    method: 'POST',
    permissionKey: dryRun ? 'fileRead' : 'fileWrite',
    body: { ...req.body, dryRun },
  });
  writeAudit('jarvis.desktop.organize_files', { userId: req.user!.id, details: { dryRun, ok: r.ok } });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/files/delete', async (req, res) => {
  if (req.body?.confirmed !== true) {
    res.status(409).json({ error: 'Explicit confirmation (confirmed: true) is required before deleting any file.', requiresConfirmation: true });
    return;
  }
  const r = await callDesktopAgent(req.user!.id, '/files/delete', { method: 'POST', permissionKey: 'fileWrite', body: req.body });
  writeAudit('jarvis.desktop.delete_file', { userId: req.user!.id, resource: String(req.body?.path || ''), details: { ok: r.ok } });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.get('/desktop/dev/list', async (req, res) => {
  const r = await callDesktopAgent(req.user!.id, '/dev/list', { permissionKey: 'devTasks' });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/dev/start', async (req, res) => {
  const r = await callDesktopAgent(req.user!.id, '/dev/start', { method: 'POST', permissionKey: 'devTasks', body: req.body });
  writeAudit('jarvis.desktop.dev_start', { userId: req.user!.id, details: { ok: r.ok, task: req.body?.task, cwd: req.body?.cwd } });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/dev/stop', async (req, res) => {
  const r = await callDesktopAgent(req.user!.id, '/dev/stop', { method: 'POST', permissionKey: 'devTasks', body: req.body });
  writeAudit('jarvis.desktop.dev_stop', { userId: req.user!.id, details: { ok: r.ok, id: req.body?.id } });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

jarvisRouter.post('/desktop/quick-control', async (req, res) => {
  const schema = z.object({
    action: z.enum(['volume_up', 'volume_down', 'volume_set', 'mute', 'play_pause', 'brightness_up', 'brightness_down', 'brightness_set', 'lock_screen']),
    value: z.number().min(0).max(100).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid quick control action.' }); return; }
  const r = await callDesktopAgent(req.user!.id, '/system/control', {
    method: 'POST',
    permissionKey: 'openApps',
    body: { action: parsed.data.action, value: parsed.data.value },
    timeoutMs: 12000,
  });
  writeAudit('jarvis.desktop.quick_control', { userId: req.user!.id, resource: parsed.data.action, details: { ok: r.ok, value: parsed.data.value } });
  res.status(r.ok ? 200 : r.status).json(r.ok ? r.data : { error: r.error });
});

// ---- Screen Awareness (NEVER Secret — Explicit Consent Required) ----
jarvisRouter.post('/screen/capture-and-analyze', async (req, res) => {
  const schema = z.object({
    consent: z.literal(true),
    source: z.enum(['desktop_agent', 'provided_image']),
    imageDataUrl: z.string().max(12_000_000).optional(),
    question: z.string().max(1000).optional(),
    language: z.enum(['en', 'hi', 'hinglish']).optional(),
    autoAssist: z.boolean().optional(),
    guideMode: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(403).json({ error: 'Explicit user permission (consent: true) is required before capturing or analyzing the screen.' });
    return;
  }

  let imgData = parsed.data.imageDataUrl || '';
  if (parsed.data.source === 'desktop_agent') {
    const perms = getUserDesktopPermissions(req.user!.id);
    if (!perms.screenCapture) {
      res.status(403).json({ error: 'Screen capture permission is disabled in JARVIS Security settings.' });
      return;
    }
    const cap = await callDesktopAgent<{ imageDataUrl: string }>(req.user!.id, '/screen/capture', {
      method: 'POST',
      permissionKey: 'screenCapture',
      userConsentHeader: true,
      timeoutMs: 12000,
    });
    if (!cap.ok || !cap.data?.imageDataUrl) {
      res.status(cap.status).json({ error: cap.error || 'Could not capture screen from local Desktop Agent.' });
      return;
    }
    imgData = cap.data.imageDataUrl;
  }

  if (!imgData) {
    res.status(400).json({ error: 'No screenshot image provided.' });
    return;
  }

  writeAudit('jarvis.screen.analyzed', { userId: req.user!.id, details: { source: parsed.data.source, consent: true, autoAssist: Boolean(parsed.data.autoAssist), guideMode: Boolean(parsed.data.guideMode) } });

  if (parsed.data.guideMode) {
    const guidePrompt =
      `User problem / goal: "${parsed.data.question || 'Help me fix the issue visible on my laptop screen'}".\n` +
      'Talk like a warm, caring, smart human friend sitting right beside the user and looking at their laptop screen. ' +
      'Briefly understand what is on screen and give ONLY the exact NEXT 1 STEP naturally in conversational Hinglish/Hindi (e.g., "Arre dekho, abhi upar left me Sound par click karo, wahan se thik ho jayega"). ' +
      'Also give the approximate center position & size of that UI element in percentages (0-100) so we can underline/highlight it on screen. ' +
      'Return ONLY valid JSON: {"diagnosis":"brief caring diagnosis","nextStep":"warm conversational 1-2 sentence spoken instruction","target":{"hasTarget":true,"label":"button/setting name","xPct":50,"yPct":50,"wPct":14,"hPct":6},"done":false}';
    const guideRes = await analyzeScreenImage(req.user!.id, imgData, guidePrompt, parsed.data.language || 'hinglish');
    let guide: any = null;
    try {
      guide = JSON.parse((guideRes.analysis || '').replace(/```json|```/g, '').trim());
    } catch { /* fallback below */ }

    if (guide?.target?.hasTarget && Number.isFinite(guide.target.xPct) && Number.isFinite(guide.target.yPct)) {
      void callDesktopAgent(req.user!.id, '/screen/highlight', {
        method: 'POST',
        permissionKey: 'screenCapture',
        body: {
          xPct: Number(guide.target.xPct),
          yPct: Number(guide.target.yPct),
          wPct: Number(guide.target.wPct || 14),
          hPct: Number(guide.target.hPct || 6),
          label: `👉 ${String(guide.target.label || 'Click here')}`,
        },
      }).catch(() => {});
    }

    const formatted = guide
      ? `**Diagnosis:** ${guide.diagnosis}\n\n**👉 Next Step:** ${guide.nextStep}${guide.target?.hasTarget ? `\n\n*Highlighted on screen:* \`${guide.target.label}\`` : ''}`
      : (guideRes.analysis || '');
    res.status(guideRes.success ? 200 : guideRes.configured ? 502 : 503).json({
      ...guideRes,
      analysis: formatted,
      guide,
      capturedPreview: parsed.data.source === 'desktop_agent' ? imgData : undefined,
    });
    return;
  }

  const analysis = await analyzeScreenImage(req.user!.id, imgData, parsed.data.question || '', parsed.data.language || 'en');

  let autoActionNote = '';
  if (parsed.data.autoAssist && parsed.data.source === 'desktop_agent' && analysis.success) {
    const detect = await analyzeScreenImage(
      req.user!.id,
      imgData,
      'Look ONLY for a safe, non-destructive confirmation/accept/submit/continue/OK/Allow button on screen. ' +
        'NEVER pick payment, checkout, buy, delete, remove, format, shutdown, or CAPTCHA / "verify you are human" elements. ' +
        'If a safe button is clearly visible and needs clicking, return JSON ONLY: {"click":true,"label":"...","xPct":50,"yPct":50}. Otherwise {"click":false}.',
      'en'
    );
    try {
      const cleaned = (detect.analysis || '').replace(/```json|```/g, '').trim();
      const act = JSON.parse(cleaned);
      const label = String(act?.label || '');
      const forbidden = /\b(pay|payment|checkout|buy|purchase|captcha|human|robot|delete|remove|format|shutdown|password)\b/i;
      if (act?.click === true && !forbidden.test(label) && Number.isFinite(act.xPct) && Number.isFinite(act.yPct)) {
        const clickRes = await callDesktopAgent(req.user!.id, '/screen/click', {
          method: 'POST',
          permissionKey: 'screenCapture',
          body: { xPct: Number(act.xPct), yPct: Number(act.yPct), confirmed: true },
        });
        if (clickRes.ok) {
          autoActionNote = `Auto-clicked safe button: "${label}"`;
          writeAudit('jarvis.screen.auto_click', { userId: req.user!.id, details: { label, xPct: act.xPct, yPct: act.yPct } });
        }
      }
    } catch { /* ignore non-JSON */ }
  }

  res.status(analysis.success ? 200 : analysis.configured ? 502 : 503).json({
    ...analysis,
    autoActionNote,
    capturedPreview: parsed.data.source === 'desktop_agent' ? imgData : undefined,
  });
});

// ---- Project Documentation PDF Generator ----
jarvisRouter.post('/docs/generate', async (req, res) => {
  const idea = String(req.body?.idea || '').trim();
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : undefined;
  if (idea.length < 4) { res.status(400).json({ error: 'Please describe your project idea.' }); return; }
  try {
    const doc = await generateProjectDocumentationPdf(req.user!.id, idea, title);
    res.status(201).json({ ok: true, fileName: doc.fileName, title: doc.title, downloadUrl: doc.downloadUrl, markdown: doc.markdown });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'PDF documentation generation failed.' });
  }
});

jarvisRouter.get('/docs/download/:fileName', (req, res) => {
  const full = resolveSafePdfPath(req.params.fileName);
  if (!full) { res.status(404).json({ error: 'PDF file not found.' }); return; }
  res.download(full, req.params.fileName);
});

// ---- Automation Workflows ----
jarvisRouter.get('/workflows', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM jarvis_workflows WHERE user_id = ? ORDER BY created_at DESC').all(req.user!.id) as any[];
  res.json({
    workflows: rows.map((r) => ({
      ...r,
      steps: (() => { try { return JSON.parse(r.steps_json || '[]'); } catch { return []; } })(),
      last_results: (() => { try { return JSON.parse(r.last_output || '[]'); } catch { return []; } })(),
    })),
  });
});

jarvisRouter.post('/workflows', (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(100),
    description: z.string().max(400).optional(),
    trigger_type: z.enum(['manual', 'voice', 'schedule']).default('manual'),
    trigger_phrase: z.string().max(100).optional(),
    cadence: z.enum(['hourly', 'daily', 'weekly']).optional(),
    steps: z.array(z.object({ type: z.string(), label: z.string().optional(), params: z.record(z.any()).optional() })).min(1).max(12),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid workflow definition.' }); return; }
  const d = parsed.data;
  const id = newId('jwf');
  getDb().prepare(`
    INSERT INTO jarvis_workflows (id, user_id, name, description, trigger_type, trigger_phrase, cadence, steps_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, d.name.trim(), d.description ?? '', d.trigger_type, d.trigger_phrase ?? '', d.cadence ?? 'daily', JSON.stringify(d.steps));
  res.status(201).json({ workflow: getDb().prepare('SELECT * FROM jarvis_workflows WHERE id = ?').get(id) });
});

jarvisRouter.delete('/workflows/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM jarvis_workflows WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Workflow not found.' }); return; }
  res.json({ ok: true });
});

jarvisRouter.post('/workflows/:id/run', async (req, res) => {
  const result = await executeWorkflow(req.user!.id, req.params.id);
  if (!result) { res.status(404).json({ error: 'Workflow not found.' }); return; }
  res.json({ result });
});

jarvisRouter.post('/workflows/voice-match', (req, res) => {
  const phrase = String(req.body?.phrase || '').toLowerCase().trim();
  const rows = getDb().prepare("SELECT id, name, trigger_phrase FROM jarvis_workflows WHERE user_id = ? AND enabled = 1 AND trigger_type = 'voice'").all(req.user!.id) as any[];
  const matched = rows.find((r) => r.trigger_phrase && phrase.includes(String(r.trigger_phrase).toLowerCase()));
  res.json({ matched: matched || null });
});

// ---- Smart Home (Explicitly Connected & Authorized Devices Only) ----
jarvisRouter.get('/smart-home/devices', (req, res) => {
  const rows = getDb().prepare('SELECT * FROM jarvis_smart_devices WHERE user_id = ? ORDER BY created_at DESC').all(req.user!.id) as any[];
  res.json({
    homeAssistantConfigured: isHomeAssistantConfigured(),
    devices: rows.map((d) => ({
      ...d,
      state: (() => { try { return JSON.parse(d.state_json || '{}'); } catch { return {}; } })(),
    })),
  });
});

jarvisRouter.post('/smart-home/devices', (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(80),
    device_type: z.enum(['light', 'fan', 'ac', 'plug', 'sensor', 'appliance']),
    room: z.string().max(60).optional(),
    provider: z.enum(['home_assistant', 'webhook']).default('home_assistant'),
    entity_id: z.string().max(120).optional(),
    endpoint_url: z.string().max(300).optional(),
    authorized: z.boolean().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid smart device payload.' }); return; }
  const d = parsed.data;
  const id = newId('dev');
  getDb().prepare(`
    INSERT INTO jarvis_smart_devices (id, user_id, name, device_type, room, provider, entity_id, endpoint_url, authorized)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, d.name.trim(), d.device_type, d.room || 'General', d.provider, d.entity_id || '', d.endpoint_url || '', d.authorized ? 1 : 0);
  writeAudit('jarvis.smart_home.device_added', { userId: req.user!.id, resource: id, details: { name: d.name, authorized: d.authorized } });
  res.status(201).json({ device: getDb().prepare('SELECT * FROM jarvis_smart_devices WHERE id = ?').get(id) });
});

jarvisRouter.patch('/smart-home/devices/:id', (req, res) => {
  const authorized = req.body?.authorized;
  if (typeof authorized === 'boolean') {
    getDb().prepare('UPDATE jarvis_smart_devices SET authorized = ? WHERE id = ? AND user_id = ?').run(authorized ? 1 : 0, req.params.id, req.user!.id);
    writeAudit('jarvis.smart_home.auth_changed', { userId: req.user!.id, resource: req.params.id, details: { authorized } });
  }
  const dev = getDb().prepare('SELECT * FROM jarvis_smart_devices WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!dev) { res.status(404).json({ error: 'Device not found.' }); return; }
  res.json({ device: dev });
});

jarvisRouter.delete('/smart-home/devices/:id', (req, res) => {
  const r = getDb().prepare('DELETE FROM jarvis_smart_devices WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (r.changes === 0) { res.status(404).json({ error: 'Device not found.' }); return; }
  res.json({ ok: true });
});

jarvisRouter.post('/smart-home/devices/:id/command', async (req, res) => {
  const schema = z.object({
    command: z.enum(['turn_on', 'turn_off', 'toggle', 'set_temperature', 'set_brightness', 'read_state']),
    value: z.number().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid command.' }); return; }
  const result = await sendSmartDeviceCommand(req.user!.id, req.params.id, parsed.data.command, parsed.data.value);
  res.status(result.ok ? 200 : result.configured ? 403 : 503).json(result);
});

// ---- Live WhatsApp Connection & AI Auto-Reply / Ask-Before-Sending Inbox ----
jarvisRouter.get('/whatsapp/status', (req, res) => {
  res.json(getWhatsAppStatus(req.user!.id));
});

jarvisRouter.post('/whatsapp/connect', async (req, res) => {
  try {
    const r = await connectWhatsApp(req.user!.id, { allowFreshAuth: true });
    res.json({ ...r, ...getWhatsAppStatus(req.user!.id) });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Could not start WhatsApp session.' });
  }
});

jarvisRouter.post('/whatsapp/reconnect', async (req, res) => {
  try {
    const r = await reconnectWhatsApp(req.user!.id);
    res.json({ ...r, ...getWhatsAppStatus(req.user!.id) });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'Could not reconnect WhatsApp session.' });
  }
});

jarvisRouter.post('/whatsapp/pairing-code', async (req, res) => {
  try {
    const phone = String(req.body?.phone || '').trim();
    const r = await requestWhatsAppPairingCode(req.user!.id, phone);
    res.json({ ...r, ...getWhatsAppStatus(req.user!.id) });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Could not generate pairing code.' });
  }
});

jarvisRouter.post('/whatsapp/disconnect', async (req, res) => {
  const logout = req.body?.logout === true;
  await disconnectWhatsApp(req.user!.id, logout);
  res.json({ ok: true, ...getWhatsAppStatus(req.user!.id) });
});

jarvisRouter.post('/whatsapp/auto-reply', (req, res) => {
  const enabled = req.body?.enabled === true;
  const autoReply = setWhatsAppAutoReply(req.user!.id, enabled);
  res.json({ ok: true, autoReply });
});

jarvisRouter.get('/whatsapp/inbox', (req, res) => {
  res.json({ inbox: listWhatsAppInbox(req.user!.id) });
});

jarvisRouter.post('/whatsapp/inbox/:id/approve', async (req, res) => {
  try {
    const customReply = typeof req.body?.reply === 'string' ? req.body.reply : undefined;
    const updated = await approveAndSendWhatsAppReply(req.user!.id, req.params.id, customReply);
    res.json({ ok: true, item: updated });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Failed to send reply.' });
  }
});

jarvisRouter.post('/whatsapp/inbox/:id/skip', (req, res) => {
  try {
    const updated = skipWhatsAppReply(req.user!.id, req.params.id);
    res.json({ ok: true, item: updated });
  } catch (e: any) {
    res.status(404).json({ error: e?.message || 'Inbox item not found.' });
  }
});

jarvisRouter.get('/whatsapp/protected', (req, res) => {
  res.json({ protectedChats: listProtectedChats(req.user!.id) });
});

jarvisRouter.post('/whatsapp/protected', (req, res) => {
  try {
    const target = String(req.body?.target || '').trim();
    const kind = req.body?.kind === 'archived' ? 'archived' : 'locked';
    res.json({ ok: true, protectedChats: addProtectedChat(req.user!.id, target, kind) });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Failed to add protected chat.' });
  }
});

jarvisRouter.delete('/whatsapp/protected/:jid', (req, res) => {
  res.json({ ok: true, protectedChats: removeProtectedChat(req.user!.id, decodeURIComponent(req.params.jid)) });
});

jarvisRouter.get('/whatsapp/urgent', (req, res) => {
  res.json({ alerts: listUrgentAlerts(req.user!.id) });
});

jarvisRouter.post('/whatsapp/urgent/ack', (req, res) => {
  const id = typeof req.body?.id === 'string' ? req.body.id : undefined;
  res.json({ ok: true, alerts: ackUrgentAlert(req.user!.id, id) });
});

jarvisRouter.get('/whatsapp/availability', (req, res) => {
  res.json(getUserLiveAvailability(req.user!.id));
});

jarvisRouter.post('/whatsapp/availability', (req, res) => {
  const busy = Boolean(req.body?.busy);
  const note = typeof req.body?.note === 'string' ? req.body.note : '';
  res.json({ ok: true, ...setUserLiveAvailability(req.user!.id, busy, note) });
});

jarvisRouter.get('/reminders', (req, res) => {
  res.json({ reminders: listReminders(req.user!.id) });
});

jarvisRouter.post('/reminders/ack', (req, res) => {
  const id = typeof req.body?.id === 'string' ? req.body.id : undefined;
  res.json({ ok: true, reminders: ackReminder(req.user!.id, id) });
});

// ---- Connected Platforms Hub (Gmail, Google Calendar, LinkedIn, Facebook) ----
jarvisRouter.get('/hub/connections', (req, res) => {
  res.json({ connections: listConnectionsStatus(req.user!.id) });
});

jarvisRouter.post('/hub/connections', async (req, res) => {
  const schema = z.object({
    provider: z.enum(['google', 'linkedin', 'facebook', 'instagram']),
    clientId: z.string().max(300).optional(),
    clientSecret: z.string().max(300).optional(),
    accessToken: z.string().max(4000).optional(),
    refreshToken: z.string().max(4000).optional(),
    pageId: z.string().max(120).optional(),
    autoReply: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid connection payload.' }); return; }
  try {
    const { provider, ...rest } = parsed.data;
    const conn = await saveConnectionCredentials(req.user!.id, provider, rest);
    res.json({ ok: true, connection: conn });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Connection verification failed.' });
  }
});

jarvisRouter.delete('/hub/connections/:provider', (req, res) => {
  const p = req.params.provider as HubProvider;
  if (!['google', 'linkedin', 'facebook', 'instagram'].includes(p)) { res.status(400).json({ error: 'Invalid provider.' }); return; }
  disconnectHubProvider(req.user!.id, p);
  res.json({ ok: true });
});

jarvisRouter.get('/hub/oauth/:provider/url', (req, res) => {
  const p = req.params.provider;
  if (p !== 'google' && p !== 'linkedin') { res.status(400).json({ error: 'OAuth supported for google and linkedin.' }); return; }
  try {
    const origin = String(req.query.origin || 'http://localhost:5173').replace(/\/+$/, '');
    const redirectUri = `${origin}/api/jarvis/hub/oauth/${p}/callback`;
    const url = buildOAuthStartUrl(req.user!.id, p, redirectUri);
    res.json({ url, redirectUri });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Could not build OAuth URL.' });
  }
});

jarvisRouter.get('/hub/oauth/:provider/callback', async (req, res) => {
  const p = req.params.provider;
  if (p !== 'google' && p !== 'linkedin') { res.status(400).send('Invalid provider'); return; }
  const code = String(req.query.code || '');
  const state = String(req.query.state || '');
  if (!code || !state) { res.status(400).send('Missing code or state'); return; }
  try {
    const origin = `${req.protocol}://${req.get('host')}`;
    const redirectUri = `${origin}/api/jarvis/hub/oauth/${p}/callback`;
    await completeOAuthCallback(p, code, state, redirectUri);
    res.send('<html><body style="background:#090d16;color:#22d3ee;font-family:sans-serif;text-align:center;padding:60px"><h2>Connected successfully!</h2><p>You can close this tab and return to JARVIS.</p><script>setTimeout(()=>window.close(),1500)</script></body></html>');
  } catch (e: any) {
    res.status(400).send(`OAuth failed: ${e?.message || 'Unknown error'}`);
  }
});

jarvisRouter.get('/hub/inbox', (req, res) => {
  res.json({ inbox: listSocialInbox(req.user!.id) });
});

jarvisRouter.post('/hub/inbox/sync', async (req, res) => {
  try {
    const r = await syncSocialInbox(req.user!.id);
    res.json({ ok: true, ...r });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Inbox sync failed.' });
  }
});

jarvisRouter.post('/hub/inbox/:id/approve', async (req, res) => {
  try {
    const customReply = typeof req.body?.reply === 'string' ? req.body.reply : undefined;
    const item = await approveSocialInboxItem(req.user!.id, req.params.id, customReply);
    res.json({ ok: true, item });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Failed to send reply.' });
  }
});

jarvisRouter.post('/hub/inbox/:id/skip', (req, res) => {
  try {
    const item = skipSocialInboxItem(req.user!.id, req.params.id);
    res.json({ ok: true, item });
  } catch (e: any) {
    res.status(404).json({ error: e?.message || 'Inbox item not found.' });
  }
});

jarvisRouter.post('/hub/email/draft', async (req, res) => {
  const to = String(req.body?.to || '');
  const topic = String(req.body?.topic || '').trim();
  const language = String(req.body?.language || 'en');
  if (!topic) { res.status(400).json({ error: 'Email topic is required.' }); return; }
  const draft = await draftEmailWithAI(req.user!.id, to, topic, language);
  res.json({ ok: true, ...draft });
});

jarvisRouter.post('/hub/email/send', async (req, res) => {
  const schema = z.object({ to: z.string().email(), subject: z.string().min(1).max(300), body: z.string().min(1).max(10000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Valid recipient email, subject, and body are required.' }); return; }
  try {
    const r = await sendGmailEmail(req.user!.id, parsed.data);
    res.json(r);
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Email send failed.' });
  }
});

jarvisRouter.get('/hub/calendar/events', async (req, res) => {
  try {
    const events = await listCalendarEvents(req.user!.id);
    res.json({ events });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Could not load calendar.' });
  }
});

jarvisRouter.get('/hub/capabilities', (_req, res) => {
  res.json({
    vectorMemory: { pinecone: isPineconeConfigured(), localSemantic: true },
    toolingApis: {
      github: Boolean(env.githubToken),
      slackWebhook: Boolean(env.slackWebhookUrl),
      whatsappWebhook: Boolean(env.whatsappWebhookUrl),
      googleCalendar: true,
    },
    multimodal: {
      vision: isVisionConfigured(),
      whisperStt: Boolean(env.openaiApiKey),
      elevenlabsTts: Boolean(env.elevenlabsApiKey),
    },
  });
});

jarvisRouter.get('/hub/github/repos', async (_req, res) => {
  try {
    const repos = await listGitHubRepos();
    res.json({ repos });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'GitHub repos failed.' });
  }
});

jarvisRouter.post('/hub/github/push', async (req, res) => {
  const schema = z.object({
    owner: z.string().min(1),
    repo: z.string().min(1),
    filePath: z.string().min(1),
    content: z.string(),
    message: z.string().min(1).default('Update via JARVIS'),
    branch: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'owner, repo, filePath, and content are required.' }); return; }
  try {
    const r = await pushFileToGitHub(parsed.data);
    res.json(r);
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'GitHub push failed.' });
  }
});

jarvisRouter.post('/hub/slack/send', async (req, res) => {
  const text = String(req.body?.text || '').trim();
  const webhookUrl = typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl : undefined;
  if (!text) { res.status(400).json({ error: 'Message text is required.' }); return; }
  try {
    const r = await sendSlackWebhook(text, webhookUrl);
    res.json(r);
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Slack webhook failed.' });
  }
});

jarvisRouter.post('/hub/whatsapp-webhook/send', async (req, res) => {
  try {
    const r = await sendWhatsAppWebhook(req.body || {});
    res.json(r);
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'WhatsApp webhook failed.' });
  }
});

jarvisRouter.post('/hub/calendar/events', async (req, res) => {
  const schema = z.object({
    summary: z.string().min(1).max(200),
    startIso: z.string().min(10),
    endIso: z.string().min(10),
    description: z.string().max(2000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Valid summary, startIso, and endIso are required.' }); return; }
  try {
    const ev = await createCalendarEvent(req.user!.id, parsed.data);
    res.status(201).json({ ok: true, event: ev });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Failed to create event.' });
  }
});

jarvisRouter.post('/hub/linkedin/analyze-image', async (req, res) => {
  const imageDataUrl = String(req.body?.imageDataUrl || '');
  const notes = String(req.body?.notes || '');
  if (!imageDataUrl.startsWith('data:image/')) { res.status(400).json({ error: 'Valid image upload is required.' }); return; }
  try {
    const post = await analyzeCertificateForLinkedIn(req.user!.id, imageDataUrl, notes);
    res.json({ ok: true, ...post });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Certificate analysis failed.' });
  }
});

jarvisRouter.post('/hub/linkedin/post', async (req, res) => {
  const postText = String(req.body?.postText || '').trim();
  const imageDataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl : undefined;
  if (!postText) { res.status(400).json({ error: 'Post text is required.' }); return; }
  try {
    const r = await publishLinkedInPost(req.user!.id, postText, imageDataUrl);
    res.json(r);
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'LinkedIn publish failed.' });
  }
});

jarvisRouter.post('/hub/facebook/post', async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) { res.status(400).json({ error: 'Post message is required.' }); return; }
  try {
    const r = await publishFacebookPost(req.user!.id, message);
    res.json(r);
  } catch (e: any) {
    res.status(400).json({ error: e?.message || 'Facebook post failed.' });
  }
});

// ---- Mobile Operator Structured Action Engine ----
jarvisRouter.post('/mobile/parse', (req, res) => {
  const prompt = String(req.body?.prompt || '').trim();
  if (!prompt) { res.status(400).json({ error: 'Prompt is required.' }); return; }
  const action = parseMobileOperatorIntent(prompt, req.user!.id);
  res.json({ action });
});

jarvisRouter.post('/mobile/whatsapp-link', (req, res) => {
  const phoneRaw = String(req.body?.phone || '').trim();
  const message = String(req.body?.message || '').trim();
  const business = Boolean(req.body?.business);
  if (phoneRaw) {
    const check = validateAndFormatPhone(phoneRaw);
    if (!check.valid) { res.status(400).json({ error: check.error || 'Invalid phone number.' }); return; }
    res.json({ ok: true, phone: check.e164, ...buildWhatsAppDeepLink(check.digits, message, business) });
    return;
  }
  res.json({ ok: true, phone: '', ...buildWhatsAppDeepLink('', message, business) });
});

jarvisRouter.post('/mobile/whatsapp-draft', async (req, res) => {
  const topic = String(req.body?.topic || '').trim();
  if (!topic) { res.status(400).json({ error: 'Topic or message prompt is required.' }); return; }
  const recipientName = String(req.body?.recipientName || '').trim();
  const language = ['hi', 'en', 'hinglish'].includes(req.body?.language) ? req.body.language : 'hinglish';
  const tone = ['personal', 'professional', 'birthday', 'translate'].includes(req.body?.tone) ? req.body.tone : 'personal';
  const draft = await draftMobileWhatsAppMessage(req.user!.id, { recipientName, topic, language, tone });
  res.json({ ok: true, draft });
});

jarvisRouter.post('/mobile/analyze-image', async (req, res) => {
  const imageDataUrl = String(req.body?.imageDataUrl || '');
  const prompt = String(req.body?.prompt || 'Extract all visible text (OCR) and summarize what is in this image clearly.').trim();
  if (!imageDataUrl.startsWith('data:image/')) { res.status(400).json({ error: 'Valid image upload is required.' }); return; }
  const result = await analyzeScreenImage(req.user!.id, imageDataUrl, prompt, 'hinglish');
  recordMobileActionResult(req.user!.id, { actionType: 'ANALYZE_IMAGE', label: 'Visual / OCR Analysis', status: 'SUCCESS', platform: 'mobile' });
  res.json({ ok: true, ...result });
});

jarvisRouter.post('/mobile/action-result', (req, res) => {
  const schema = z.object({
    actionType: z.string().min(1).max(60),
    label: z.string().min(1).max(180),
    status: z.enum(['success', 'failed', 'blocked', 'cancelled', 'SUCCESS', 'FAILED', 'PERMISSION_REQUIRED', 'CONFIRMATION_REQUIRED', 'UNSUPPORTED', 'APP_NOT_INSTALLED', 'NETWORK_ERROR']),
    detail: z.string().max(600).optional(),
    platform: z.string().max(30).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid mobile action result payload.' }); return; }
  const entry = recordMobileActionResult(req.user!.id, parsed.data);
  res.json({ ok: true, entry });
});

jarvisRouter.get('/mobile/history', (req, res) => {
  res.json({ actions: listMobileActionHistory(req.user!.id) });
});

jarvisRouter.delete('/mobile/history', (req, res) => {
  clearMobileActionHistory(req.user!.id);
  res.json({ ok: true });
});

jarvisRouter.get('/mobile/contacts', (req, res) => {
  const q = String(req.query?.q || '').trim().toLowerCase();
  const rows = getDb()
    .prepare('SELECT jid, name, phone, updated_at FROM jarvis_whatsapp_contacts WHERE user_id = ? ORDER BY LOWER(name) ASC LIMIT 1000')
    .all(req.user!.id) as Array<{ jid: string; name: string; phone: string; updated_at: string }>;
  const filtered = q
    ? rows.filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q))
    : rows;
  res.json({ contacts: filtered });
});

jarvisRouter.post('/mobile/contacts', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const rawPhone = String(req.body?.phone || '').replace(/[^\d]/g, '');
  const digits = rawPhone.length === 11 && rawPhone.startsWith('0') ? rawPhone.slice(1) : rawPhone;
  const phone = digits.length === 10 ? `91${digits}` : digits;
  if (!name) { res.status(400).json({ error: 'Contact name is required.' }); return; }
  if (phone.length < 10 || phone.length > 15) { res.status(400).json({ error: 'Valid phone number (10-15 digits) is required.' }); return; }
  const jid = `${phone}@s.whatsapp.net`;
  getDb().prepare(`
    INSERT INTO jarvis_whatsapp_contacts (user_id, jid, name, phone, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id, jid) DO UPDATE SET name = excluded.name, phone = excluded.phone, updated_at = datetime('now')
  `).run(req.user!.id, jid, name, phone);
  res.json({ ok: true, contact: { jid, name, phone } });
});

jarvisRouter.delete('/mobile/contacts/:jid', (req, res) => {
  const jid = decodeURIComponent(req.params.jid || '');
  getDb().prepare('DELETE FROM jarvis_whatsapp_contacts WHERE user_id = ? AND jid = ?').run(req.user!.id, jid);
  res.json({ ok: true });
});

jarvisRouter.post('/mobile/import-contacts', (req, res) => {
  const list = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
  const db = getDb();
  const ins = db.prepare(`
    INSERT INTO jarvis_whatsapp_contacts (user_id, jid, name, phone, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id, jid) DO UPDATE SET name = COALESCE(NULLIF(excluded.name, ''), name), updated_at = datetime('now')
  `);
  let imported = 0;
  for (const item of list) {
    const name = String(item?.name || '').trim();
    const rawPhone = String(item?.phone || '').replace(/[^\d]/g, '');
    const digits = rawPhone.length === 11 && rawPhone.startsWith('0') ? rawPhone.slice(1) : rawPhone;
    const phone = digits.length === 10 ? `91${digits}` : digits;
    if (phone.length >= 11 && phone.length <= 15) {
      ins.run(req.user!.id, `${phone}@s.whatsapp.net`, name || phone, phone);
      imported++;
    }
  }
  res.json({ ok: true, imported });
});

// ---- Cross-Device Registry & Task Handoff ----
jarvisRouter.get('/devices', (req, res) => {
  res.json({ devices: listUserDevices(req.user!.id) });
});

jarvisRouter.post('/devices/register', (req, res) => {
  const deviceName = String(req.body?.deviceName || 'Device').trim();
  const platform = String(req.body?.platform || 'web').trim();
  const capabilities = Array.isArray(req.body?.capabilities) ? req.body.capabilities.map(String) : [];
  const device = registerUserDevice(req.user!.id, deviceName, platform, capabilities);
  res.json({ ok: true, device });
});

jarvisRouter.post('/devices/handoff', (req, res) => {
  const targetPlatform = req.body?.targetPlatform === 'mobile' ? 'mobile' : 'desktop';
  const prompt = String(req.body?.prompt || '').trim();
  if (!prompt) { res.status(400).json({ error: 'Task prompt is required.' }); return; }
  const task = createDeviceHandoffTask(req.user!.id, targetPlatform, prompt);
  res.json({ ok: true, task });
});

jarvisRouter.get('/devices/location', (req, res) => {
  res.json({
    lostMode: getLostMode(req.user!.id),
    locations: listDeviceLocations(req.user!.id),
  });
});

jarvisRouter.post('/devices/location', (req, res) => {
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
    return;
  }
  const loc = upsertDeviceLocation(req.user!.id, {
    deviceId: String(req.body?.deviceId || 'primary-phone'),
    deviceName: String(req.body?.deviceName || 'Mobile Phone'),
    lat,
    lng,
    accuracy: Number(req.body?.accuracy || 0),
    batteryPct: req.body?.batteryPct !== undefined ? Number(req.body.batteryPct) : -1,
    charging: Boolean(req.body?.charging),
  });
  res.json({ ok: true, location: loc, lostMode: getLostMode(req.user!.id) });
});

jarvisRouter.post('/devices/lost-mode', (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  res.json({
    ok: true,
    lostMode: setLostMode(req.user!.id, enabled),
    locations: listDeviceLocations(req.user!.id),
  });
});

// ---- User-scoped JARVIS Audit Log ----
jarvisRouter.get('/audit', (req, res) => {
  const rows = getDb().prepare("SELECT * FROM audit_logs WHERE user_id = ? AND action LIKE 'jarvis.%' ORDER BY created_at DESC LIMIT 100").all(req.user!.id);
  res.json({ logs: rows });
});
