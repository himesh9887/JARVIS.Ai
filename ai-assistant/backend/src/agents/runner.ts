import { getDb } from '../database/db.js';
import { newId } from '../utils/crypto.js';
import { searchWeb } from '../tools/webSearch.js';
import { generateWithFallback } from '../providers/aiOrchestrator.js';

export interface AgentTaskView {
  id: string;
  goal: string;
  status: string;
  result: string;
  created_at: string;
  steps: Array<{ step_index: number; title: string; tool_name: string | null; status: string; output: string }>;
}

const SENSITIVE_PATTERN = /\b(send email|delete account|wire money|purchase|transfer|post publicly|publish)\b/i;

export async function runAgentTask(
  userId: string,
  goal: string,
  conversationId?: string,
  options: { attachmentIds?: string[]; confirmed?: boolean } = {}
): Promise<AgentTaskView> {
  const db = getDb();
  const taskId = newId('tsk');

  // Require user confirmation before sensitive external actions
  if (SENSITIVE_PATTERN.test(goal) && !options.confirmed) {
    db.prepare('INSERT INTO agent_tasks (id, user_id, conversation_id, goal, status, result) VALUES (?, ?, ?, ?, ?, ?)')
      .run(
        taskId,
        userId,
        conversationId ?? null,
        goal,
        'awaiting_confirmation',
        'This request appears to involve a sensitive or irreversible external action. Please explicitly confirm before execution.'
      );
    db.prepare('INSERT INTO agent_steps (id, task_id, step_index, title, tool_name, status, output) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId('stp'), taskId, 1, 'Safety & authorization check', 'safety_gate', 'awaiting_confirmation', 'User confirmation required.');
    return getAgentTask(userId, taskId)!;
  }

  db.prepare('INSERT INTO agent_tasks (id, user_id, conversation_id, goal, status) VALUES (?, ?, ?, ?, ?)')
    .run(taskId, userId, conversationId ?? null, goal, 'running');

  const steps: Array<{ id: string; idx: number; title: string; tool: string }> = [
    { id: newId('stp'), idx: 1, title: 'Understand goal & select tools', tool: 'planner' },
    { id: newId('stp'), idx: 2, title: 'Gather live web sources (if needed)', tool: 'web_search' },
    { id: newId('stp'), idx: 3, title: 'Read attached files & data (if provided)', tool: 'document_reader' },
    { id: newId('stp'), idx: 4, title: 'Synthesize final structured output', tool: 'ai_orchestrator' },
  ];

  for (const s of steps) {
    db.prepare('INSERT INTO agent_steps (id, task_id, step_index, title, tool_name, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(s.id, taskId, s.idx, s.title, s.tool, 'pending');
  }

  let researchContext = '';
  let fileContext = '';
  try {
    const needsSearch = /research|search|latest|news|compare|price|syllabus|find|report|trend|market|2025|2026/i.test(goal);
    const hasAttachments = Boolean(options.attachmentIds && options.attachmentIds.length > 0);
    db.prepare('UPDATE agent_steps SET status = ?, output = ? WHERE id = ?').run(
      'completed',
      `Selected tools: ${[needsSearch ? 'web_search' : null, hasAttachments ? 'document_reader' : null, 'ai_orchestrator'].filter(Boolean).join(', ')}`,
      steps[0].id
    );

    if (needsSearch) {
      db.prepare('UPDATE agent_steps SET status = ? WHERE id = ?').run('running', steps[1].id);
      const hits = await searchWeb(goal, 6);
      researchContext = hits.length
        ? hits.map((h, i) => `${i + 1}. ${h.title} (${h.url}) — ${h.snippet}`).join('\n')
        : 'No live search results were returned.';
      db.prepare('UPDATE agent_steps SET status = ?, output = ? WHERE id = ?')
        .run('completed', `Collected ${hits.length} live citation(s)`, steps[1].id);
    } else {
      db.prepare('UPDATE agent_steps SET status = ?, output = ? WHERE id = ?')
        .run('skipped', 'Web search not needed for this goal', steps[1].id);
    }

    if (hasAttachments) {
      db.prepare('UPDATE agent_steps SET status = ? WHERE id = ?').run('running', steps[2].id);
      const chunks: string[] = [];
      for (const aid of options.attachmentIds!.slice(0, 4)) {
        const row = db.prepare('SELECT original_name, extracted_text, analysis_json FROM attachments WHERE id = ? AND user_id = ?')
          .get(aid, userId) as any;
        if (row) {
          chunks.push(`[File: ${row.original_name}]\n${String(row.extracted_text || '').slice(0, 4000)}\nStats: ${row.analysis_json || '{}'}`);
        }
      }
      fileContext = chunks.join('\n\n');
      db.prepare('UPDATE agent_steps SET status = ?, output = ? WHERE id = ?')
        .run('completed', `Loaded ${chunks.length} user document(s)`, steps[2].id);
    } else {
      db.prepare('UPDATE agent_steps SET status = ?, output = ? WHERE id = ?')
        .run('skipped', 'No files attached', steps[2].id);
    }

    db.prepare('UPDATE agent_steps SET status = ? WHERE id = ?').run('running', steps[3].id);
    const promptParts = [`Goal: ${goal}`];
    if (researchContext) promptParts.push(`Live Web Sources:\n${researchContext}`);
    if (fileContext) promptParts.push(`Attached Files:\n${fileContext}`);

    const aiRes = await generateWithFallback(
      userId,
      [
        {
          role: 'system',
          content:
            'You are AURA AI Multi-Step Agent. Produce a clear, structured, actionable Markdown report with Executive Summary, Findings, Step-by-Step Plan, and Next Actions. Cite only real provided URLs; never fabricate links or stats.',
        },
        { role: 'user', content: promptParts.join('\n\n') },
      ],
      undefined,
      undefined,
      { onToken: () => {} }
    );

    db.prepare('UPDATE agent_steps SET status = ?, output = ? WHERE id = ?')
      .run('completed', `Synthesized with ${aiRes.providerId}/${aiRes.modelName} (${aiRes.latencyMs}ms)`, steps[3].id);
    db.prepare("UPDATE agent_tasks SET status = 'completed', result = ?, updated_at = datetime('now') WHERE id = ?")
      .run(aiRes.content, taskId);
  } catch (err: any) {
    db.prepare('UPDATE agent_steps SET status = ?, output = ? WHERE id = ?')
      .run('failed', err?.message || 'Execution failed', steps[3].id);
    const fallbackNote = researchContext
      ? `AI provider failed (${err?.message}).\n\n### Raw Collected Sources\n${researchContext}`
      : err?.message || 'Task failed';
    db.prepare("UPDATE agent_tasks SET status = 'failed', result = ?, updated_at = datetime('now') WHERE id = ?")
      .run(fallbackNote, taskId);
  }

  return getAgentTask(userId, taskId)!;
}

export function getAgentTask(userId: string, taskId: string): AgentTaskView | null {
  const db = getDb();
  const task = db.prepare('SELECT id, goal, status, result, created_at FROM agent_tasks WHERE id = ? AND user_id = ?')
    .get(taskId, userId) as any;
  if (!task) return null;
  const steps = db.prepare('SELECT step_index, title, tool_name, status, output FROM agent_steps WHERE task_id = ? ORDER BY step_index ASC')
    .all(taskId) as any[];
  return { ...task, steps };
}
