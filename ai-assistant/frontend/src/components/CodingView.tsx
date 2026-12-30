import { useState } from 'react';
import { Code2, Play, Square, Upload, ShieldCheck } from 'lucide-react';
import { api, streamChat } from '../services/api';
import MarkdownBlock from './MarkdownBlock';

const LANGUAGES = ['TypeScript', 'JavaScript', 'Python', 'HTML', 'CSS', 'C', 'C++', 'Java', 'PHP', 'SQL'];
const FRAMEWORKS = ['None / Vanilla', 'React', 'Next.js', 'Node.js', 'Express.js', 'MongoDB', 'PostgreSQL', 'Tailwind CSS', 'Bootstrap'];
const TASKS = [
  'Generate Code',
  'Explain Code',
  'Debug & Fix Errors',
  'Optimize Performance',
  'Code Review',
  'Project Folder Structure',
  'Create REST API',
  'Database Schema',
  'Write Unit Tests',
  'Explain Terminal Error',
  'Security Audit',
  'Generate Documentation',
];

export default function CodingView({ providerId, modelName }: { providerId?: string; modelName?: string }) {
  const [language, setLanguage] = useState('TypeScript');
  const [framework, setFramework] = useState('React');
  const [task, setTask] = useState('Generate Code');
  const [prompt, setPrompt] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);
  const [fileId, setFileId] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [abortCtrl, setAbortCtrl] = useState<AbortController | null>(null);

  async function onUpload(file?: File) {
    if (!file) return;
    const text = await file.text().catch(() => '');
    if (text) setCodeInput(text.slice(0, 18000));
    setFileName(file.name);
    try {
      const r = await api.uploadFile(file);
      setFileId(r.file.id);
    } catch { /* inline preview still works */ }
  }

  async function run() {
    if (!prompt.trim() && !codeInput.trim()) return;
    const ctrl = new AbortController();
    setAbortCtrl(ctrl);
    setRunning(true);
    setOutput('');

    const composed = [
      `Task: ${task}`,
      `Language: ${language}`,
      `Framework/Stack: ${framework}`,
      prompt.trim() ? `\nInstructions:\n${prompt.trim()}` : '',
      codeInput.trim() ? `\nSource Code / Error Log:\n\`\`\`${language.toLowerCase()}\n${codeInput.trim()}\n\`\`\`` : '',
    ].filter(Boolean).join('\n');

    await streamChat(
      {
        content: composed,
        providerId,
        modelName,
        personalityId: 'coding',
        attachmentIds: fileId ? [fileId] : undefined,
      },
      {
        onToken: (t) => setOutput((prev) => prev + t),
        onError: (err) => setOutput(`⚠️ ${err}`),
      },
      ctrl.signal
    );

    setRunning(false);
    setAbortCtrl(null);
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><Code2 className="w-5 h-5 text-cyan-400" /> AI Coding Assistant</h2>
          <p className="text-xs text-zinc-400">Generate, debug, optimize, review, architect APIs, schemas, and tests across 10 languages &amp; 8 frameworks.</p>
        </div>
        <div className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-300 border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 rounded-full">
          <ShieldCheck className="w-3.5 h-3.5" /> Safe mode: no untrusted code executed on server
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        <select value={task} onChange={(e) => setTask(e.target.value)} className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs">
          {TASKS.map((t) => <option key={t}>{t}</option>)}
        </select>
        <select value={language} onChange={(e) => setLanguage(e.target.value)} className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs">
          {LANGUAGES.map((l) => <option key={l}>{l}</option>)}
        </select>
        <select value={framework} onChange={(e) => setFramework(e.target.value)} className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs">
          {FRAMEWORKS.map((f) => <option key={f}>{f}</option>)}
        </select>
      </div>

      <textarea
        rows={2}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Describe what you want to build, fix, or review..."
        className="w-full rounded-xl bg-zinc-900 border border-zinc-800 px-4 py-2.5 text-sm outline-none focus:border-cyan-500"
      />

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span>Paste Code or Terminal Error (optional) {fileName && `· Loaded: ${fileName}`}</span>
          <label className="cursor-pointer inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300">
            <Upload className="w-3.5 h-3.5" /> Upload source file
            <input type="file" className="hidden" onChange={(e) => onUpload(e.target.files?.[0])} />
          </label>
        </div>
        <textarea
          rows={6}
          value={codeInput}
          onChange={(e) => setCodeInput(e.target.value)}
          placeholder="// Paste code, SQL schema, or stack trace here..."
          className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-4 py-3 text-xs font-mono outline-none focus:border-cyan-500"
        />
      </div>

      <div className="flex gap-2">
        {running ? (
          <button onClick={() => abortCtrl?.abort()} className="inline-flex items-center gap-2 rounded-xl bg-red-500 text-white font-semibold px-5 py-2.5 text-xs">
            <Square className="w-3.5 h-3.5" /> Stop
          </button>
        ) : (
          <button onClick={run} className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold px-5 py-2.5 text-xs">
            <Play className="w-3.5 h-3.5" /> Run {task}
          </button>
        )}
      </div>

      {output && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 text-sm">
          <MarkdownBlock content={output} />
        </div>
      )}
    </div>
  );
}
