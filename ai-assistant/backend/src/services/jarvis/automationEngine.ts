import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../database/db.js';
import { env } from '../../config/env.js';
import { newId } from '../../utils/crypto.js';
import { writeAudit } from '../../utils/audit.js';
import { searchWeb } from '../../tools/webSearch.js';
import { buildMarkdownBuffer } from '../../utils/docGenerator.js';
import { registerRun, unregisterRun } from './security.js';
import { collectSystemMetrics, checkSingleMonitor } from './systemMonitor.js';
import { callDesktopAgent } from './desktopBridge.js';
import { sendSmartDeviceCommand } from './smartHome.js';

export interface WorkflowStep {
  type: 'web_search' | 'system_check' | 'monitor_check' | 'personal_task' | 'desktop_open_app' | 'desktop_open_url' | 'file_organize_preview' | 'ai_report' | 'smart_home';
  label?: string;
  params?: Record<string, any>;
}

export interface WorkflowRunResult {
  workflowId: string;
  status: 'completed' | 'stopped' | 'failed';
  stepResults: Array<{ index: number; type: string; status: string; output: string }>;
}

export async function executeWorkflow(userId: string, workflowId: string): Promise<WorkflowRunResult | null> {
  const db = getDb();
  const wf = db.prepare('SELECT * FROM jarvis_workflows WHERE id = ? AND user_id = ?').get(workflowId, userId) as any;
  if (!wf) return null;

  let steps: WorkflowStep[] = [];
  try { steps = JSON.parse(wf.steps_json || '[]'); } catch { steps = []; }
  if (steps.length === 0) {
    return { workflowId, status: 'failed', stepResults: [{ index: 0, type: 'validate', status: 'failed', output: 'Workflow has no steps.' }] };
  }

  const controller = registerRun(workflowId, userId, 'workflow', wf.name);
  db.prepare("UPDATE jarvis_workflows SET last_status = 'running', last_run_at = datetime('now') WHERE id = ?").run(workflowId);

  const stepResults: WorkflowRunResult['stepResults'] = [];
  let finalStatus: 'completed' | 'stopped' | 'failed' = 'completed';

  try {
    for (let i = 0; i < steps.length; i++) {
      if (controller.signal.aborted) {
        finalStatus = 'stopped';
        stepResults.push({ index: i + 1, type: steps[i].type, status: 'stopped', output: 'Stopped by user before execution.' });
        break;
      }

      const step = steps[i];
      const p = step.params || {};
      try {
        let output = '';
        if (step.type === 'system_check') {
          const m = await collectSystemMetrics(userId);
          output = `CPU ${m.cpu.usagePct}% | RAM ${m.memory.usagePct}% | Disk ${m.disk.usagePct}% | Battery ${m.battery.available ? `${m.battery.percent}%` : 'N/A'}`;
        } else if (step.type === 'web_search') {
          const q = String(p.query || wf.name);
          const hits = await searchWeb(q, 5);
          output = hits.length ? hits.map((h) => `- ${h.title}: ${h.url}`).join('\n') : 'No search results found.';
        } else if (step.type === 'monitor_check') {
          const monitors = db.prepare('SELECT id, name FROM jarvis_monitors WHERE user_id = ? AND enabled = 1').all(userId) as Array<{ id: string; name: string }>;
          const statuses: string[] = [];
          for (const mon of monitors) {
            const res = (await checkSingleMonitor(userId, mon.id)) as any;
            statuses.push(`${mon.name}: ${res?.last_status || 'unknown'} (${res?.last_latency_ms ?? '-'}ms)`);
          }
          output = statuses.length ? statuses.join('\n') : 'No active monitors configured.';
        } else if (step.type === 'personal_task') {
          const title = String(p.title || `Follow up: ${wf.name}`);
          db.prepare('INSERT INTO personal_tasks (id, user_id, title, category, priority) VALUES (?, ?, ?, ?, ?)')
            .run(newId('ptk'), userId, title.slice(0, 150), 'task', String(p.priority || 'medium'));
          output = `Created personal task: "${title}"`;
        } else if (step.type === 'desktop_open_app') {
          const r = await callDesktopAgent(userId, '/apps/open', { method: 'POST', permissionKey: 'openApps', body: { app: String(p.app || 'notepad') } });
          if (!r.ok) throw new Error(r.error || 'Desktop agent error');
          output = `Launched allowlisted app: ${p.app}`;
        } else if (step.type === 'desktop_open_url') {
          const r = await callDesktopAgent(userId, '/browser/open', { method: 'POST', permissionKey: 'openUrls', body: { url: String(p.url || '') } });
          if (!r.ok) throw new Error(r.error || 'Desktop agent error');
          output = `Opened URL: ${p.url}`;
        } else if (step.type === 'file_organize_preview') {
          const r = await callDesktopAgent(userId, '/files/organize', { method: 'POST', permissionKey: 'fileRead', body: { folder: String(p.folder || ''), dryRun: true } });
          if (!r.ok) throw new Error(r.error || 'Desktop agent error');
          output = `Dry-run preview: ${(r.data as any)?.moves?.length || 0} file(s) would be organized (confirm explicitly to apply).`;
        } else if (step.type === 'ai_report') {
          const reportText = `# ${wf.name} — Automated Report\n\nGenerated: ${new Date().toISOString()}\n\n` +
            stepResults.map((s) => `## Step ${s.index}: ${s.type}\n\n${s.output}`).join('\n\n');
          fs.mkdirSync(env.uploadDir, { recursive: true });
          const docId = newId('doc');
          const buf = buildMarkdownBuffer(wf.name, reportText);
          const storedName = `${docId}.md`;
          fs.writeFileSync(path.join(env.uploadDir, storedName), buf);
          db.prepare('INSERT INTO generated_documents (id, user_id, title, doc_type, format, stored_name, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(docId, userId, `${wf.name} Report`, 'report', 'md', storedName, buf.length);
          output = `Saved report to Document Library (id: ${docId}, download: /api/documents/${docId}/download)`;
        } else if (step.type === 'smart_home') {
          const res = await sendSmartDeviceCommand(userId, String(p.deviceId || ''), p.command || 'read_state', p.value);
          if (!res.ok) throw new Error(res.error || 'Smart home command failed');
          output = `Smart device updated: ${JSON.stringify(res.state)}`;
        } else {
          output = `Skipped unsupported step type: ${step.type}`;
        }
        stepResults.push({ index: i + 1, type: step.type, status: 'completed', output });
      } catch (err: any) {
        stepResults.push({ index: i + 1, type: step.type, status: 'failed', output: err?.message || 'Step failed' });
        finalStatus = 'failed';
        break;
      }
    }
  } finally {
    unregisterRun(workflowId);
  }

  db.prepare('UPDATE jarvis_workflows SET last_status = ?, last_output = ? WHERE id = ?')
    .run(finalStatus, JSON.stringify(stepResults), workflowId);
  writeAudit('jarvis.workflow.executed', { userId, resource: workflowId, details: { name: wf.name, status: finalStatus } });
  return { workflowId, status: finalStatus, stepResults };
}
