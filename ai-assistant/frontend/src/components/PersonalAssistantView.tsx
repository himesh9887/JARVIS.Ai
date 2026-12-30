import { useEffect, useState } from 'react';
import { CalendarCheck, Plus, Trash2, CheckCircle2, Circle, Bell, Mail, Sparkles } from 'lucide-react';
import { api, streamChat } from '../services/api';
import MarkdownBlock from './MarkdownBlock';
import type { PersonalTask } from '../types';

export default function PersonalAssistantView({ providerId, modelName }: { providerId?: string; modelName?: string }) {
  const [tasks, setTasks] = useState<PersonalTask[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [integrations, setIntegrations] = useState<any[]>([]);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<'task' | 'reminder' | 'meeting' | 'daily_plan' | 'habit'>('task');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [dueAt, setDueAt] = useState('');
  const [recurrence, setRecurrence] = useState<'none' | 'daily' | 'weekly' | 'monthly'>('none');
  const [assistantPrompt, setAssistantPrompt] = useState('');
  const [aiResult, setAiResult] = useState('');
  const [running, setRunning] = useState(false);

  async function load() {
    const [t, n, i] = await Promise.all([api.personalTasks(), api.notifications(), api.personalIntegrations()]);
    setTasks(t.tasks || []);
    setNotifications(n.notifications || []);
    setIntegrations(i.integrations || []);
  }
  useEffect(() => { load(); }, []);

  async function addTask() {
    if (!title.trim()) return;
    await api.createPersonalTask({ title: title.trim(), category, priority, due_at: dueAt || null, recurrence });
    setTitle('');
    setDueAt('');
    load();
  }

  async function runAssistant(mode: 'daily_plan' | 'email_draft' | 'custom') {
    const q = mode === 'daily_plan'
      ? `Create a realistic prioritized daily plan based on my current pending tasks:\n${tasks.filter((t) => t.status !== 'done').map((t) => `- [${t.priority}] ${t.title}${t.due_at ? ` (due ${t.due_at})` : ''}`).join('\n') || 'No pending tasks yet — propose a productive workday template.'}`
      : mode === 'email_draft'
        ? `Draft a clear, polished professional email for: ${assistantPrompt || 'Follow-up after project meeting'}`
        : assistantPrompt;
    if (!q.trim()) return;
    setRunning(true);
    setAiResult('');
    await streamChat(
      { content: q, providerId, modelName, personalityId: 'professional' },
      { onToken: (tok) => setAiResult((p) => p + tok), onError: (err) => setAiResult(`⚠️ ${err}`) }
    );
    setRunning(false);
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-6">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2"><CalendarCheck className="w-5 h-5 text-emerald-400" /> Personal AI Assistant</h2>
        <p className="text-xs text-zinc-400">Tasks, reminders, recurring habits, daily planner, email drafting, and notifications.</p>
      </div>

      {/* Add task / reminder */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addTask()}
            placeholder="Add a task, reminder, or meeting..."
            className="sm:col-span-2 rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-xs"
          />
          <select value={category} onChange={(e) => setCategory(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-2 text-xs">
            <option value="task">Task</option>
            <option value="reminder">Reminder</option>
            <option value="meeting">Meeting</option>
            <option value="daily_plan">Daily Plan</option>
            <option value="habit">Habit</option>
          </select>
          <select value={priority} onChange={(e) => setPriority(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-2 text-xs">
            <option value="high">High Priority</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <select value={recurrence} onChange={(e) => setRecurrence(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-2 text-xs">
            <option value="none">One-time</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs" />
          <button onClick={addTask} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs px-4 py-2">
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>
      </div>

      {/* Tasks List */}
      <div className="space-y-2">
        {tasks.length === 0 && <div className="text-xs text-zinc-500 rounded-xl border border-dashed border-zinc-800 p-6 text-center">No tasks or reminders yet.</div>}
        {tasks.map((t) => (
          <div key={t.id} className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 flex items-center gap-3">
            <button onClick={async () => { await api.updatePersonalTask(t.id, { status: t.status === 'done' ? 'pending' : 'done' }); load(); }}>
              {t.status === 'done' ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Circle className="w-4 h-4 text-zinc-500" />}
            </button>
            <div className="flex-1 min-w-0">
              <div className={`text-sm ${t.status === 'done' ? 'line-through text-zinc-500' : ''}`}>{t.title}</div>
              <div className="text-[10px] font-mono text-zinc-500 flex flex-wrap gap-2">
                <span>{t.category}</span>
                <span className={t.priority === 'high' ? 'text-red-400' : t.priority === 'medium' ? 'text-amber-300' : 'text-zinc-400'}>{t.priority}</span>
                {t.due_at && <span>due: {t.due_at.replace('T', ' ')}</span>}
                {t.recurrence !== 'none' && <span>repeats: {t.recurrence}</span>}
              </div>
            </div>
            <button onClick={async () => { await api.deletePersonalTask(t.id); load(); }} className="text-zinc-500 hover:text-red-400"><Trash2 className="w-4 h-4" /></button>
          </div>
        ))}
      </div>

      {/* AI Planner & Email Draft */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
        <div className="text-xs font-semibold flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-cyan-400" /> AI Productivity Helper</div>
        <input
          value={assistantPrompt}
          onChange={(e) => setAssistantPrompt(e.target.value)}
          placeholder="Email topic or scheduling request..."
          className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-xs"
        />
        <div className="flex flex-wrap gap-2">
          <button onClick={() => runAssistant('daily_plan')} disabled={running} className="rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold text-xs px-3.5 py-2">Generate Daily Plan</button>
          <button onClick={() => runAssistant('email_draft')} disabled={running} className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 hover:border-cyan-500/50 text-xs px-3.5 py-2"><Mail className="w-3.5 h-3.5" /> Draft Email</button>
        </div>
        {aiResult && <div className="text-sm pt-2 border-t border-zinc-800"><MarkdownBlock content={aiResult} /></div>}
      </div>

      {/* Integrations & Notifications */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2.5">
          <div className="text-xs font-semibold">Connected Apps</div>
          {integrations.map((intg) => (
            <div key={intg.id} className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{intg.name}</span>
                <span className="font-mono text-[10px] text-amber-300">{intg.status}</span>
              </div>
              <p className="text-zinc-500 mt-1">{intg.description}</p>
            </div>
          ))}
        </div>
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2">
          <div className="text-xs font-semibold flex items-center gap-1.5"><Bell className="w-3.5 h-3.5 text-cyan-400" /> Notifications</div>
          {notifications.length === 0 && <div className="text-xs text-zinc-500">No notifications.</div>}
          {notifications.slice(0, 6).map((n) => (
            <div key={n.id} className="rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs flex items-start justify-between gap-2">
              <div>
                <div className={n.is_read ? 'text-zinc-500' : 'text-zinc-200 font-medium'}>{n.title}</div>
                <div className="text-[11px] text-zinc-500">{n.body}</div>
              </div>
              {!n.is_read && <button onClick={async () => { await api.markNotificationRead(n.id); load(); }} className="text-[10px] text-cyan-400">Mark read</button>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
