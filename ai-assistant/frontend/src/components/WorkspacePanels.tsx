import { useEffect, useState } from 'react';
import {
  Upload, FileSpreadsheet, Play, Image as ImageIcon, Brain, Trash2, Loader2, CheckCircle2, AlertCircle,
  Volume2, RefreshCw, Download, FilePlus2, GitCompare, FolderPlus, CalendarClock, ShieldAlert,
} from 'lucide-react';
import { api, previewVoice } from '../services/api';
import {
  getBrowserVoices,
  getSavedBrowserVoiceName,
  getVoiceLabel,
  setSavedBrowserVoiceName,
  speakWithBrowserVoice,
  type VoiceGenderFilter,
  type VoiceLangFilter,
} from '../utils/browserVoice';
import MarkdownBlock from './MarkdownBlock';
import type { UploadedFile, AgentTask, MemoryItem, User, UserProfile, VoiceOption, VoiceStatus, Personality } from '../types';

export function LibraryPanel() {
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [docs, setDocs] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState('');

  // Document Generator state
  const [docTitle, setDocTitle] = useState('');
  const [docType, setDocType] = useState<'report' | 'resume' | 'notes' | 'summary' | 'export'>('report');
  const [docFormat, setDocFormat] = useState<'pdf' | 'doc' | 'md' | 'csv'>('pdf');
  const [docContent, setDocContent] = useState('');
  const [genBusy, setGenBusy] = useState(false);

  // Compare state
  const [cmpA, setCmpA] = useState('');
  const [cmpB, setCmpB] = useState('');
  const [cmpResult, setCmpResult] = useState<any>(null);

  async function load() {
    const [f, d] = await Promise.all([api.files(), api.documents()]);
    setFiles(f.files || []);
    setDocs(d.documents || []);
  }
  useEffect(() => { load(); }, []);

  async function onUpload(file?: File) {
    if (!file) return;
    setUploading(true); setMsg('');
    try {
      await api.uploadFile(file);
      setMsg(`Uploaded & analyzed ${file.name}`);
      load();
    } catch (e: any) {
      setMsg(e?.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function createDoc() {
    if (!docTitle.trim() || !docContent.trim()) return;
    setGenBusy(true);
    try {
      const r = await api.generateDocument({ title: docTitle.trim(), content: docContent, docType, format: docFormat });
      setMsg(`Generated ${r.document.format.toUpperCase()}: ${r.document.title}`);
      setDocTitle('');
      setDocContent('');
      load();
    } catch (e: any) {
      setMsg(e?.message || 'Document generation failed');
    } finally {
      setGenBusy(false);
    }
  }

  async function compare() {
    if (!cmpA || !cmpB || cmpA === cmpB) return;
    const r = await api.compareFiles(cmpA, cmpB);
    setCmpResult(r);
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><FileSpreadsheet className="w-5 h-5 text-cyan-400" /> Document Library &amp; Studio</h2>
          <p className="text-xs text-zinc-400">Upload &amp; compare files, inspect tables, and generate downloadable PDF, Word (.doc), Markdown, and CSV documents.</p>
        </div>
        <label className="cursor-pointer inline-flex items-center gap-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold text-xs px-4 py-2.5">
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Upload File
          <input type="file" className="hidden" onChange={(e) => onUpload(e.target.files?.[0])} />
        </label>
      </div>
      {msg && <div className="text-xs text-cyan-300">{msg}</div>}

      {/* Document Generator */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
        <div className="text-xs font-semibold flex items-center gap-1.5"><FilePlus2 className="w-4 h-4 text-cyan-400" /> Generate Downloadable Document</div>
        <div className="grid sm:grid-cols-3 gap-2">
          <input value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="Document Title (e.g. Resume or Q4 Report)" className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs" />
          <select value={docType} onChange={(e) => setDocType(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs">
            <option value="report">Professional Report</option>
            <option value="resume">Resume</option>
            <option value="notes">Study Notes</option>
            <option value="summary">Summary</option>
            <option value="export">Data Export</option>
          </select>
          <select value={docFormat} onChange={(e) => setDocFormat(e.target.value as any)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs">
            <option value="pdf">Real PDF (.pdf)</option>
            <option value="doc">Word-Compatible (.doc)</option>
            <option value="md">Markdown (.md)</option>
            <option value="csv">CSV (.csv)</option>
          </select>
        </div>
        <textarea rows={4} value={docContent} onChange={(e) => setDocContent(e.target.value)} placeholder="# Heading&#10;Write or paste report content here..." className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs font-mono" />
        <button onClick={createDoc} disabled={genBusy} className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold text-xs px-4 py-2">
          {genBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Generate &amp; Save
        </button>

        {docs.length > 0 && (
          <div className="pt-3 border-t border-zinc-800 space-y-1.5">
            <div className="text-[11px] text-zinc-400 font-semibold">Generated Files ({docs.length})</div>
            {docs.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 text-xs bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2">
                <span className="truncate">{d.title} <span className="font-mono text-zinc-500">.{d.format} ({(d.size_bytes / 1024).toFixed(1)} KB)</span></span>
                <a href={`/api/documents/${d.id}/download`} className="inline-flex items-center gap-1 text-cyan-400 hover:underline shrink-0">
                  <Download className="w-3 h-3" /> Download
                </a>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Compare 2 Files */}
      {files.length >= 2 && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
          <div className="text-xs font-semibold flex items-center gap-1.5"><GitCompare className="w-4 h-4 text-indigo-400" /> Compare Two Documents</div>
          <div className="flex flex-wrap gap-2">
            <select value={cmpA} onChange={(e) => setCmpA(e.target.value)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs">
              <option value="">Select File A</option>
              {files.map((f) => <option key={f.id} value={f.id}>{f.original_name}</option>)}
            </select>
            <select value={cmpB} onChange={(e) => setCmpB(e.target.value)} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs">
              <option value="">Select File B</option>
              {files.map((f) => <option key={f.id} value={f.id}>{f.original_name}</option>)}
            </select>
            <button onClick={compare} className="rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-semibold text-xs px-4 py-2">Compare</button>
          </div>
          {cmpResult && (
            <div className="text-xs space-y-2 pt-2 border-t border-zinc-800">
              <div className="font-mono text-cyan-300">
                Similarity: {cmpResult.similarityPct}% · Common unique lines: {cmpResult.commonUniqueLines}
              </div>
              <div className="grid md:grid-cols-2 gap-3">
                <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-2.5">
                  <div className="font-semibold mb-1">Only in {cmpResult.fileA.name} ({cmpResult.fileA.words} words)</div>
                  <div className="text-zinc-400 font-mono text-[11px] max-h-28 overflow-y-auto whitespace-pre-wrap">{cmpResult.onlyInA.join('\n') || 'None'}</div>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-2.5">
                  <div className="font-semibold mb-1">Only in {cmpResult.fileB.name} ({cmpResult.fileB.words} words)</div>
                  <div className="text-zinc-400 font-mono text-[11px] max-h-28 overflow-y-auto whitespace-pre-wrap">{cmpResult.onlyInB.join('\n') || 'None'}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Uploaded Files */}
      <div className="grid gap-3">
        {files.length === 0 && <div className="rounded-2xl border border-dashed border-zinc-800 p-8 text-center text-sm text-zinc-500">No files uploaded yet.</div>}
        {files.map((f) => (
          <div key={f.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-sm truncate">{f.original_name}</div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-mono text-zinc-400">{(f.size_bytes / 1024).toFixed(1)} KB</span>
                <button onClick={async () => { await api.deleteFile(f.id); load(); }} className="text-zinc-500 hover:text-red-400" title="Delete file">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            {f.analysis?.columns && Array.isArray(f.analysis.columns) && (
              <div className="text-xs text-cyan-300 font-mono">{f.analysis.rowCount} rows × {f.analysis.columnCount} columns · Open Data Analyst view for charts &amp; cleaning</div>
            )}
            {f.analysis?.lines !== undefined && (
              <div className="text-xs text-zinc-400 font-mono">{f.analysis.lines} lines · {f.analysis.words ?? 0} words · {f.analysis.chars} chars</div>
            )}
            {f.analysis?.note && <div className="text-xs text-amber-300">{f.analysis.note}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function AgentsPanel() {
  const [goal, setGoal] = useState('');
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [schedules, setSchedules] = useState<any[]>([]);
  const [schName, setSchName] = useState('');
  const [schCadence, setSchCadence] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [running, setRunning] = useState(false);
  const [selected, setSelected] = useState<AgentTask | null>(null);

  async function load() {
    const [t, s] = await Promise.all([api.agentTasks(), api.agentSchedules()]);
    setTasks(t.tasks || []);
    setSchedules(s.schedules || []);
  }
  useEffect(() => { load(); }, []);

  async function run(goalOverride?: string, confirmed = false) {
    const target = (goalOverride ?? goal).trim();
    if (!target) return;
    setRunning(true);
    try {
      const r = await api.runAgentTask(target, { confirmed });
      setSelected(r.task);
      if (!goalOverride) setGoal('');
      load();
    } finally {
      setRunning(false);
    }
  }

  async function saveSchedule() {
    if (!schName.trim() || !goal.trim()) return;
    await api.createAgentSchedule(schName.trim(), goal.trim(), schCadence);
    setSchName('');
    load();
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-6">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2"><Play className="w-5 h-5 text-indigo-400" /> Multi-Step AI Agent</h2>
        <p className="text-xs text-zinc-400">Plans workflows, selects tools, gathers real web sources, requires confirmation for sensitive actions, and stores execution logs.</p>
      </div>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run()}
          placeholder="e.g. Research React 19 new features and write a summary report"
          className="flex-1 rounded-xl bg-zinc-900 border border-zinc-800 px-4 py-2.5 text-sm outline-none focus:border-cyan-500"
        />
        <button onClick={() => run()} disabled={running} className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-semibold px-5 py-2.5 text-xs disabled:opacity-60">
          {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Run Agent
        </button>
      </div>

      {/* Save as scheduled workflow template */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <CalendarClock className="w-4 h-4 text-zinc-400" />
        <input value={schName} onChange={(e) => setSchName(e.target.value)} placeholder="Save current goal as workflow template..." className="rounded-lg bg-zinc-900 border border-zinc-800 px-3 py-1.5" />
        <select value={schCadence} onChange={(e) => setSchCadence(e.target.value as any)} className="rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1.5">
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
        </select>
        <button onClick={saveSchedule} className="rounded-lg border border-zinc-700 px-3 py-1.5 hover:border-cyan-500/50">Save Workflow</button>
      </div>

      {selected && (
        <div className="rounded-2xl border border-indigo-500/30 bg-zinc-900/80 p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold text-sm">{selected.goal}</div>
            {selected.status === 'awaiting_confirmation' && (
              <button onClick={() => run(selected.goal, true)} className="inline-flex items-center gap-1 rounded-xl bg-amber-500 text-zinc-950 font-semibold text-xs px-3 py-1.5">
                <ShieldAlert className="w-3.5 h-3.5" /> Confirm &amp; Execute
              </button>
            )}
          </div>
          {selected.steps && (
            <div className="space-y-1.5">
              {selected.steps.map((s) => (
                <div key={s.step_index} className="flex items-center gap-2 text-xs">
                  {s.status === 'completed' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <AlertCircle className="w-3.5 h-3.5 text-amber-400" />}
                  <span className="font-medium">{s.title}</span>
                  <span className="text-zinc-500 font-mono">{s.output}</span>
                </div>
              ))}
            </div>
          )}
          <div className="text-sm pt-3 border-t border-zinc-800">
            <MarkdownBlock content={selected.result} />
          </div>
        </div>
      )}

      {schedules.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Saved Workflow Templates</div>
          {schedules.map((s) => (
            <div key={s.id} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-semibold">{s.name} <span className="font-mono text-indigo-300">({s.cadence})</span></div>
                <div className="text-zinc-400 truncate">{s.goal}</div>
              </div>
              <div className="flex gap-2 shrink-0">
                <button onClick={() => run(s.goal)} className="text-cyan-400 hover:underline">Run Now</button>
                <button onClick={async () => { await api.deleteAgentSchedule(s.id); load(); }} className="text-zinc-500 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Recent Agent Runs</div>
        {tasks.map((t) => (
          <div key={t.id} className="rounded-xl border border-zinc-800 bg-zinc-900/60 hover:border-zinc-700 p-3.5 flex items-center justify-between gap-3">
            <button onClick={async () => { const r = await api.getAgentTask(t.id); setSelected(r.task); }} className="text-sm truncate flex-1 text-left">
              {t.goal}
            </button>
            <span className={`text-[10px] font-mono uppercase ${t.status === 'completed' ? 'text-emerald-400' : 'text-amber-400'}`}>{t.status}</span>
            <button onClick={async () => { await api.deleteAgentTask(t.id); load(); }} className="text-zinc-500 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

const IMAGE_SUGGESTIONS = [
  'Minimalist SaaS dashboard hero banner in dark obsidian and cyan lighting',
  'YouTube thumbnail: glowing AI neural brain with modern bold composition',
  'Clean architectural product photography on marble studio table',
  'Modern tech startup conference poster with geometric gradient shapes',
];

export function ImagesPanel() {
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState<'1024x1024' | '1536x1024' | '1024x1536'>('1024x1024');
  const [style, setStyle] = useState('photorealistic');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [imgSrc, setImgSrc] = useState('');
  const [history, setHistory] = useState<any[]>([]);
  const [refInfo, setRefInfo] = useState('');

  async function loadHistory() {
    try {
      const r = await api.imageHistory();
      setHistory(r.images || []);
    } catch { /* ignore */ }
  }
  useEffect(() => { loadHistory(); }, []);

  async function generate() {
    if (!prompt.trim()) return;
    setLoading(true); setError(''); setImgSrc('');
    try {
      const fullPrompt = style === 'general' ? prompt.trim() : `${prompt.trim()}, style: ${style}`;
      const r = await api.generateImage(fullPrompt, size, style);
      if (r.imageUrl) setImgSrc(r.imageUrl);
      else if (r.b64Json) setImgSrc(`data:image/png;base64,${r.b64Json}`);
      loadHistory();
    } catch (e: any) {
      setError(e?.message || 'Image generation failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-6">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2"><ImageIcon className="w-5 h-5 text-pink-400" /> AI Image Studio</h2>
        <p className="text-xs text-zinc-400">Real OpenAI Images API integration (never generates fake or simulated images).</p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {IMAGE_SUGGESTIONS.map((s) => (
          <button key={s} onClick={() => setPrompt(s)} className="text-[11px] rounded-full border border-zinc-800 bg-zinc-900 hover:border-pink-500/40 px-3 py-1 text-zinc-300">
            {s.slice(0, 48)}…
          </button>
        ))}
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe image, banner, poster, thumbnail..."
          className="flex-1 rounded-xl bg-zinc-900 border border-zinc-800 px-4 py-2.5 text-sm outline-none focus:border-pink-500"
        />
        <select value={style} onChange={(e) => setStyle(e.target.value)} className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2.5 text-xs">
          <option value="general">General</option>
          <option value="photorealistic">Photorealistic</option>
          <option value="poster">Poster / Banner</option>
          <option value="thumbnail">YouTube Thumbnail</option>
          <option value="illustration">Illustration</option>
        </select>
        <select value={size} onChange={(e) => setSize(e.target.value as any)} className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2.5 text-xs">
          <option value="1024x1024">1024×1024 (Square)</option>
          <option value="1536x1024">1536×1024 (Landscape)</option>
          <option value="1024x1536">1024×1536 (Portrait)</option>
        </select>
        <button onClick={generate} disabled={loading} className="inline-flex items-center justify-center gap-2 rounded-xl bg-pink-500 hover:bg-pink-400 text-white font-semibold px-5 py-2.5 text-xs disabled:opacity-60">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />} Generate
        </button>
      </div>

      <label className="inline-flex items-center gap-2 text-xs text-zinc-400 cursor-pointer">
        <Upload className="w-3.5 h-3.5" /> Attach reference image (inspect dimensions / upload)
        <input
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const url = URL.createObjectURL(f);
            const img = new Image();
            img.onload = () => {
              setRefInfo(`Reference: ${f.name} (${img.width}×${img.height}px, ${(f.size / 1024).toFixed(1)} KB). Image edit/OCR requires OPENAI_API_KEY.`);
              URL.revokeObjectURL(url);
            };
            img.src = url;
          }}
        />
      </label>
      {refInfo && <div className="text-xs text-cyan-300">{refInfo}</div>}
      {error && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs px-4 py-3">{error}</div>}
      {imgSrc && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3 inline-block">
          <img src={imgSrc} alt={prompt} className="rounded-xl max-w-full max-h-[500px]" />
          <a href={imgSrc} download="aura-generated.png" className="inline-block text-xs font-semibold text-cyan-400 underline">Download PNG</a>
        </div>
      )}

      {history.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Generation History</div>
          <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-3">
            {history.map((h) => (
              <div key={h.id} className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 space-y-1.5 text-xs">
                {h.image_url && <img src={h.image_url} alt={h.prompt} className="rounded-lg w-full h-36 object-cover" />}
                <div className="truncate font-medium">{h.prompt}</div>
                <div className="text-[10px] font-mono text-zinc-500">{h.size} · {h.style}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ProjectsPanel() {
  const [projects, setProjects] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');

  async function load() {
    const r = await api.projects();
    setProjects(r.projects || []);
  }
  useEffect(() => { load(); }, []);

  async function create() {
    if (!name.trim()) return;
    await api.createProject(name.trim(), '', instructions.trim());
    setName(''); setInstructions('');
    load();
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-5 max-w-3xl">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2"><FolderPlus className="w-5 h-5 text-cyan-400" /> Projects</h2>
        <p className="text-xs text-zinc-400">Organize related conversations and custom project instructions.</p>
      </div>
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-2.5">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name (e.g. SaaS Launch, Exam Prep)" className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-sm" />
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={2} placeholder="Project instructions (optional)" className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-xs" />
        <button onClick={create} className="rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold text-xs px-4 py-2">Create Project</button>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        {projects.length === 0 && <div className="text-xs text-zinc-500">No projects yet.</div>}
        {projects.map((p) => (
          <div key={p.id} className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4 flex items-start justify-between gap-2">
            <div>
              <div className="font-semibold text-sm">{p.name}</div>
              {p.instructions && <div className="text-xs text-zinc-400 mt-1">{p.instructions}</div>}
            </div>
            <button onClick={async () => { await api.deleteProject(p.id); load(); }} className="text-zinc-500 hover:text-red-400"><Trash2 className="w-4 h-4" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

const MEMORY_TYPES: Array<{ id: string; label: string; badge: string }> = [
  { id: 'important_event', label: 'Important Event', badge: 'bg-amber-500/15 text-amber-300 border-amber-400/35' },
  { id: 'people', label: 'People', badge: 'bg-pink-500/15 text-pink-300 border-pink-400/35' },
  { id: 'task_plan', label: 'Task / Plan', badge: 'bg-sky-500/15 text-sky-300 border-sky-400/35' },
  { id: 'profile', label: 'Profile', badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/35' },
  { id: 'preference', label: 'Preference', badge: 'bg-indigo-500/15 text-indigo-300 border-indigo-400/35' },
  { id: 'goal', label: 'Goal', badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35' },
  { id: 'identity', label: 'Identity', badge: 'bg-violet-500/15 text-violet-300 border-violet-400/35' },
  { id: 'live_status', label: 'Live Status', badge: 'bg-rose-500/15 text-rose-300 border-rose-400/35' },
  { id: 'fact', label: 'Fact', badge: 'bg-slate-500/15 text-slate-300 border-slate-400/35' },
];

export function MemoryPanel() {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [text, setText] = useState('');
  const [category, setCategory] = useState('important_event');
  const [filterType, setFilterType] = useState('all');
  const [search, setSearch] = useState('');

  async function load() {
    const r = await api.memories();
    setMemories(r.memories);
  }
  useEffect(() => { load(); }, []);

  async function add() {
    if (!text.trim()) return;
    await api.addMemory(text.trim(), category);
    setText('');
    load();
  }

  const filtered = memories.filter((m) => {
    const matchesType = filterType === 'all' || m.category === filterType;
    const matchesSearch = !search.trim() || m.content.toLowerCase().includes(search.toLowerCase());
    return matchesType && matchesSearch;
  });

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8 space-y-5">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2"><Brain className="w-5 h-5 text-emerald-400" /> Smart Long-Term Memory ({memories.length})</h2>
        <p className="text-xs text-zinc-400">Baat-cheet ki saari zaroori baatein Memory Type aur date-time ke saath save hoti hain — related baat aane par JARVIS turant yaad dila deta hai.</p>
      </div>

      {/* Add Memory with Memory Type */}
      <div className="liquid-glass-card rounded-2xl p-3.5 flex flex-col sm:flex-row gap-2">
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-xl bg-zinc-900/90 border border-white/15 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
        >
          {MEMORY_TYPES.map((t) => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
        </select>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder="Koi zaroori baat, event, payment ya plan save karein..."
          className="flex-1 rounded-xl bg-zinc-900/90 border border-white/15 px-4 py-2 text-sm text-white outline-none focus:border-emerald-500"
        />
        <button onClick={add} className="rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold px-5 py-2 text-sm shrink-0">Save</button>
      </div>

      {/* Search + Memory Type Filter Pills */}
      <div className="space-y-2.5">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Purani yaadon mein search karein..."
          className="w-full rounded-xl bg-zinc-900/80 border border-white/10 px-3.5 py-2 text-xs text-white outline-none focus:border-cyan-400"
        />
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            onClick={() => setFilterType('all')}
            className={`px-3 py-1 rounded-full text-[11px] font-medium border whitespace-nowrap transition ${filterType === 'all' ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'border-white/10 text-zinc-400 hover:text-white'}`}
          >
            All ({memories.length})
          </button>
          {MEMORY_TYPES.map((t) => {
            const count = memories.filter((m) => m.category === t.id).length;
            return (
              <button
                key={t.id}
                onClick={() => setFilterType(t.id)}
                className={`px-3 py-1 rounded-full text-[11px] font-medium border whitespace-nowrap transition ${filterType === t.id ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'border-white/10 text-zinc-400 hover:text-white'}`}
              >
                {t.label}{count > 0 ? ` (${count})` : ''}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        {filtered.length === 0 && <div className="text-sm text-zinc-500">Is filter mein koi memory nahi hai.</div>}
        {filtered.map((m) => {
          const meta = MEMORY_TYPES.find((t) => t.id === m.category) || MEMORY_TYPES[MEMORY_TYPES.length - 1];
          return (
            <div key={m.id} className="liquid-glass-card rounded-xl p-3.5 flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${meta.badge}`}>{meta.label}</span>
                  {m.created_at && <span className="text-[10px] font-mono text-zinc-500">{m.created_at.slice(0, 16).replace('T', ' ')}</span>}
                </div>
                <div className="text-sm text-slate-100 break-words">{m.content}</div>
              </div>
              <button onClick={async () => { await api.deleteMemory(m.id); load(); }} className="text-zinc-500 hover:text-red-400 shrink-0 mt-1">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SettingsPanel({
  user, profile, personalities = [], onUpdated,
}: { user: User; profile: UserProfile; personalities?: Personality[]; onUpdated: (u: User, p: UserProfile) => void }) {
  const [name, setName] = useState(user.display_name);
  const [lang, setLang] = useState(profile.preferred_language || 'en');
  const [bio, setBio] = useState(profile.bio || '');
  const [instructions, setInstructions] = useState(profile.custom_instructions || '');
  const [defaultPersonality, setDefaultPersonality] = useState(profile.default_personality || 'general');
  const [consent, setConsent] = useState(profile.memory_consent !== 0);
  const [voiceEnabled, setVoiceEnabled] = useState(profile.voice_enabled !== 0);
  const [voiceAutoPlay, setVoiceAutoPlay] = useState(Boolean(profile.voice_auto_play));
  const [voiceName, setVoiceName] = useState(profile.voice_name || '');
  const [browserVoiceName, setBrowserVoiceName] = useState(getSavedBrowserVoiceName());
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [genderFilter, setGenderFilter] = useState<VoiceGenderFilter>('all');
  const [langFilter, setLangFilter] = useState<VoiceLangFilter>('all');
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voicesError, setVoicesError] = useState('');
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [previewingLang, setPreviewingLang] = useState<'en' | 'hi' | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewMsg, setPreviewMsg] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  async function loadVoices(refresh = false) {
    setLoadingVoices(true);
    setVoicesError('');
    try {
      const st = await api.voiceStatus();
      setVoiceStatus(st);
      const list = await api.voiceVoices(refresh);
      setVoices(list.voices || []);
      if (list.warning) setVoicesError(list.warning);
    } catch (e: any) {
      setVoicesError(e?.message || 'Could not load ElevenLabs voices');
    } finally {
      setLoadingVoices(false);
    }
  }

  useEffect(() => {
    loadVoices(false);
    const refreshLocal = () => setBrowserVoices(getBrowserVoices());
    refreshLocal();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = refreshLocal;
    }
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, []);

  async function runPreview(language: 'en' | 'hi') {
    setPreviewingLang(language);
    setPreviewError('');
    setPreviewMsg('');
    const sample = language === 'hi'
      ? 'नमस्ते! मैं आपकी एआई असिस्टेंट हूँ। मेरी यह नई आवाज़ आपको कैसी लग रही है?'
      : 'Hello! I am your AI assistant. How does this voice sound to you?';
    try {
      const res = await previewVoice({ voiceId: voiceName || undefined, language });
      const url = URL.createObjectURL(res.blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
      setPreviewMsg(`Playing ${res.provider === 'zara-edge' ? 'ZARA Neural Voice' : res.provider}: ${res.voiceId}`);
    } catch (e: any) {
      const used = speakWithBrowserVoice({ text: sample, lang: language, voiceName: browserVoiceName });
      setPreviewMsg(`Playing browser voice: ${used || 'default'}`);
      setPreviewError(`Voice note: ${e?.message || 'Fallback active.'}`);
    } finally {
      setPreviewingLang(null);
    }
  }

  async function save() {
    setSavedBrowserVoiceName(browserVoiceName);
    const r = await api.updateProfile({
      display_name: name,
      preferred_language: lang,
      bio,
      custom_instructions: instructions,
      default_personality: defaultPersonality,
      memory_consent: consent,
      voice_enabled: voiceEnabled,
      voice_auto_play: voiceAutoPlay,
      voice_name: voiceName,
    });
    await api.jarvisUpdateSettings({ voice_id: voiceName, language: lang === 'hi' || lang === 'hinglish' ? lang : 'en' }).catch(() => {});
    onUpdated(r.user, r.profile);
    setSavedMsg('Voice & settings saved!');
    setTimeout(() => setSavedMsg(''), 3000);
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-5 max-w-2xl">
      <div>
        <h2 className="text-xl font-bold">Profile &amp; Preferences</h2>
        <p className="text-sm text-zinc-400">Plan: <span className="uppercase font-mono text-cyan-400">{user.plan}</span> · Role: <span className="uppercase font-mono">{user.role}</span></p>
      </div>

      {/* ElevenLabs Voice Settings */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-cyan-400" />
            <h3 className="font-semibold text-sm">AI Voice (Text-to-Speech)</h3>
          </div>
          <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
            ZARA Neural Voice (Free · Hindi &amp; Hinglish)
          </span>
        </div>

        <label className="flex items-center gap-2.5 text-sm cursor-pointer">
          <input type="checkbox" checked={voiceEnabled} onChange={(e) => setVoiceEnabled(e.target.checked)} className="accent-cyan-400 w-4 h-4" />
          Enable voice responses
        </label>
        <label className="flex items-center gap-2.5 text-sm cursor-pointer">
          <input type="checkbox" checked={voiceAutoPlay} onChange={(e) => setVoiceAutoPlay(e.target.checked)} className="accent-cyan-400 w-4 h-4" />
          Auto-play AI responses aloud after generation completes
        </label>

        {/* Voice Filters: All / Female / Male & All / Hindi / English */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-zinc-400">Gender:</span>
          {(['all', 'female', 'male'] as VoiceGenderFilter[]).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGenderFilter(g)}
              className={`px-2.5 py-1 rounded-full border capitalize transition ${
                genderFilter === g ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200 font-semibold' : 'border-zinc-700 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {g}
            </button>
          ))}
          <span className="text-zinc-400 ml-2">Language:</span>
          {([['all', 'All'], ['hi', 'Hindi'], ['en', 'English']] as Array<[VoiceLangFilter, string]>).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setLangFilter(k)}
              className={`px-2.5 py-1 rounded-full border transition ${
                langFilter === k ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200 font-semibold' : 'border-zinc-700 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {voices.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs text-zinc-400">
                ZARA Neural Voices — Hindi, Hinglish &amp; English ({voices.filter((v) => genderFilter === 'all' || (v.labels?.gender || '').toLowerCase() === genderFilter).length} voices)
              </label>
              <button type="button" onClick={() => loadVoices(true)} disabled={loadingVoices} className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300">
                <RefreshCw className={`w-3 h-3 ${loadingVoices ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
            <select value={voiceName} onChange={(e) => setVoiceName(e.target.value)} className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-sm">
              <option value="">Default — Neerja (Female · Hinglish / Indian English)</option>
              {voices
                .filter((v) => genderFilter === 'all' || (v.labels?.gender || '').toLowerCase() === genderFilter)
                .map((v) => {
                  const desc = [v.labels?.gender, v.labels?.locale].filter(Boolean).join(' · ');
                  return <option key={v.voice_id} value={v.voice_id}>{v.name}{desc ? ` (${desc})` : ''}</option>;
                })}
            </select>
          </div>
        )}

        <div className="space-y-2">
          <label className="block text-xs text-zinc-400">
            All Device / Browser Voices — Hindi &amp; English Female/Male ({getBrowserVoices({ gender: genderFilter, lang: langFilter }).length} available)
          </label>
          <select value={browserVoiceName} onChange={(e) => setBrowserVoiceName(e.target.value)} className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-sm">
            <option value="">Auto Best Female Voice (Hindi / English)</option>
            {getBrowserVoices({ gender: genderFilter, lang: langFilter }).map((v) => (
              <option key={`${v.name}-${v.lang}`} value={v.name}>{getVoiceLabel(v)}</option>
            ))}
          </select>
          <div className="text-[11px] text-zinc-500">
            Tip: Microsoft Edge includes natural Hindi voices (<code className="font-mono">Swara - Female</code> &amp; <code className="font-mono">Madhur - Male</code>) automatically in this list.
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => runPreview('en')} disabled={previewingLang !== null} className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 hover:border-cyan-500/60 bg-zinc-950 px-3 py-1.5 text-xs font-medium disabled:opacity-50">
            {previewingLang === 'en' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 text-cyan-400" />} Trial English
          </button>
          <button type="button" onClick={() => runPreview('hi')} disabled={previewingLang !== null} className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 hover:border-cyan-500/60 bg-zinc-950 px-3 py-1.5 text-xs font-medium disabled:opacity-50">
            {previewingLang === 'hi' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 text-cyan-400" />} Trial Hindi
          </button>
          <button type="button" onClick={save} className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 px-3.5 py-1.5 text-xs font-semibold">
            Save Voice
          </button>
        </div>
        {previewMsg && <div className="text-xs text-emerald-300">{previewMsg}</div>}
        {voicesError && <div className="text-xs text-amber-300">{voicesError}</div>}
        {previewError && <div className="text-xs text-amber-300">{previewError}</div>}
        {savedMsg && <div className="text-xs text-emerald-400">{savedMsg}</div>}
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-4">
        <div>
          <label className="block text-xs text-zinc-400 mb-1">Display Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-sm" />
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Preferred Language</label>
            <select value={lang} onChange={(e) => setLang(e.target.value)} className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-sm">
              <option value="en">English</option>
              <option value="hi">Hindi</option>
              <option value="hinglish">Hinglish</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Default AI Personality</label>
            <select value={defaultPersonality} onChange={(e) => setDefaultPersonality(e.target.value)} className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-sm">
              {personalities.length > 0
                ? personalities.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)
                : <option value="general">General Assistant</option>}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs text-zinc-400 mb-1">Bio / About You</label>
          <textarea value={bio} onChange={(e) => setBio(e.target.value)} rows={2} className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs text-zinc-400 mb-1">Custom Instructions</label>
          <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={3} className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-sm" />
        </div>
        <label className="flex items-center gap-2.5 text-sm cursor-pointer">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="accent-cyan-400 w-4 h-4" />
          Allow AURA AI to use my Long-Term Memory during chats
        </label>
        <div className="flex items-center gap-3">
          <button onClick={save} className="rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold px-5 py-2 text-sm">Save Changes</button>
          {savedMsg && <span className="text-xs text-emerald-400">{savedMsg}</span>}
        </div>
      </div>
    </div>
  );
}
