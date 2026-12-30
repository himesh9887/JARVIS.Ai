import { useEffect, useState } from 'react';
import { GraduationCap, Play, Trash2, Plus } from 'lucide-react';
import { api, streamChat } from '../services/api';
import MarkdownBlock from './MarkdownBlock';
import type { StudyItem } from '../types';

const MODES = [
  'Explain Topic (Step-by-Step)',
  'Programming Tutorial',
  'Concise Study Notes',
  'Generate 10 MCQs with Answers',
  'Practice Test & Solutions',
  'Exam Revision Cheat Sheet',
  '7-Day Personalized Learning Plan',
];

export default function EducationView({ providerId, modelName }: { providerId?: string; modelName?: string }) {
  const [subject, setSubject] = useState('Computer Science');
  const [topic, setTopic] = useState('');
  const [mode, setMode] = useState(MODES[0]);
  const [language, setLanguage] = useState<'en' | 'hi'>('en');
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);
  const [items, setItems] = useState<StudyItem[]>([]);

  async function load() {
    const r = await api.studyProgress();
    setItems(r.items || []);
  }
  useEffect(() => { load(); }, []);

  async function generate() {
    if (!topic.trim()) return;
    setRunning(true);
    setOutput('');
    const prompt = `${mode}\nSubject: ${subject}\nTopic: ${topic.trim()}\nLanguage: ${language === 'hi' ? 'Hindi (clear Devanagari + technical terms in English)' : 'English'}`;
    await streamChat(
      { content: prompt, providerId, modelName, personalityId: 'teacher' },
      { onToken: (t) => setOutput((p) => p + t), onError: (e) => setOutput(`⚠️ ${e}`) }
    );
    setRunning(false);
  }

  async function trackTopic() {
    if (!topic.trim()) return;
    await api.addStudyProgress({ subject, topic: topic.trim(), language, mastery_pct: 25 });
    load();
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-6">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2"><GraduationCap className="w-5 h-5 text-indigo-400" /> Education &amp; Learning Studio</h2>
        <p className="text-xs text-zinc-400">Step-by-step explanations, MCQs, quizzes, study notes, and progress tracking in Hindi &amp; English.</p>
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
        <div className="grid sm:grid-cols-3 gap-2">
          <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs" />
          <select value={mode} onChange={(e) => setMode(e.target.value)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs">
            {MODES.map((m) => <option key={m}>{m}</option>)}
          </select>
          <select value={language} onChange={(e) => setLanguage(e.target.value as 'en' | 'hi')} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs">
            <option value="en">English</option>
            <option value="hi">Hindi (हिंदी)</option>
          </select>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && generate()}
            placeholder="Topic (e.g. Recursion in Python, Thermodynamics, SQL Joins...)"
            className="flex-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm"
          />
          <button onClick={generate} disabled={running} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-semibold text-xs px-5 py-2.5">
            <Play className="w-3.5 h-3.5" /> {running ? 'Generating...' : 'Generate'}
          </button>
          <button onClick={trackTopic} className="inline-flex items-center justify-center gap-1 rounded-xl border border-zinc-700 text-xs px-3.5 py-2.5 hover:border-cyan-500/50">
            <Plus className="w-3.5 h-3.5" /> Track
          </button>
        </div>
      </div>

      {output && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 text-sm">
          <MarkdownBlock content={output} />
        </div>
      )}

      {/* Learning Progress */}
      <div className="space-y-2.5">
        <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Learning Progress ({items.length})</div>
        {items.length === 0 && <div className="text-xs text-zinc-500">Click “Track” on any topic to monitor mastery progress.</div>}
        <div className="grid md:grid-cols-2 gap-3">
          {items.map((it) => (
            <div key={it.id} className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold">{it.topic}</div>
                  <div className="text-[11px] font-mono text-zinc-500">{it.subject} · {it.language.toUpperCase()}</div>
                </div>
                <button onClick={async () => { await api.deleteStudyProgress(it.id); load(); }} className="text-zinc-500 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={it.mastery_pct}
                  onChange={async (e) => {
                    const pct = Number(e.target.value);
                    setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, mastery_pct: pct } : x)));
                    await api.updateStudyProgress(it.id, { mastery_pct: pct });
                  }}
                  className="flex-1 accent-indigo-400"
                />
                <span className="font-mono text-indigo-300 w-10 text-right">{it.mastery_pct}%</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
