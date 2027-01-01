import { useEffect, useRef, useState } from 'react';
import {
  Film, Upload, Mic, MicOff, Sparkles, Play, Download, Trash2, Undo2, Redo2,
  CheckCircle2, AlertCircle, Cpu, Sliders, FolderOpen, History, Loader2, XCircle, RefreshCw,
} from 'lucide-react';
import { api } from '../../services/api';

type StudioTab = 'editor' | 'projects' | 'exports' | 'preferences' | 'history';

const QUICK_PROMPTS = [
  'Make this a realistic 3D cinematic Reel with bold Hindi captions',
  'Make this video a professional Instagram Reel with Hindi captions',
  'Remove unnecessary pauses and make a 30-second video',
  'Create a YouTube Shorts version with smooth transitions',
  'Make this video look professional but do not overuse effects',
];

const QUICK_FEEDBACK = [
  'Make it more 3D, realistic and cinematic',
  'Match reference more closely',
  'Make cuts faster',
  'Strengthen opening and ending',
  'Captions are too small, make them bigger',
  'Reduce zoom effects',
  'Reduce visual effects',
  'Music volume is too high, reduce it',
];

export default function VideoEditorStudio() {
  const [tab, setTab] = useState<StudioTab>('editor');
  const [health, setHealth] = useState<any>(null);
  const [projects, setProjects] = useState<any[]>([]);
  const [activeProj, setActiveProj] = useState<any>(null);
  const [prefs, setPrefs] = useState<any>(null);

  const [prompt, setPrompt] = useState('Make this video a professional 30-second Instagram Reel with Hindi captions and remove unnecessary pauses');
  const [style, setStyle] = useState('cinematic_3d');
  const [platform, setPlatform] = useState('instagram_reel');
  const [targetDuration, setTargetDuration] = useState<string>('30');
  const [muteOriginal, setMuteOriginal] = useState(true);
  const [colorPreset, setColorPreset] = useState('cinematic');
  const [contentMode, setContentMode] = useState('cinematic_reel');

  const [feedback, setFeedback] = useState('');
  const [exportRes, setExportRes] = useState('1080p');
  const [exportFps, setExportFps] = useState(30);
  const [exportBitrate, setExportBitrate] = useState(4500);
  const [exportFormat, setExportFormat] = useState('mp4');
  const [exportCodec, setExportCodec] = useState('h264');

  const [activeJob, setActiveJob] = useState<any>(null);
  const [compareMode, setCompareMode] = useState<'edited' | 'source' | 'reference'>('edited');
  const [inspectorTab, setInspectorTab] = useState<'analysis' | 'effects' | 'timeline' | 'blueprint' | 'qa'>('analysis');
  const [uploading, setUploading] = useState(false);
  const [refUploading, setRefUploading] = useState(false);
  const [audioUploading, setAudioUploading] = useState(false);
  const [brollUploading, setBrollUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [listening, setListening] = useState(false);
  const [fbListening, setFbListening] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [prefScopeCat, setPrefScopeCat] = useState('');
  const [editingSubs, setEditingSubs] = useState<any[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const brollInputRef = useRef<HTMLInputElement | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function loadAll() {
    try {
      const [h, pr, pf] = await Promise.all([
        api.videoStudioHealth().catch((e) => ({ status: 'offline', error: e?.message })),
        api.videoStudioProjects().catch(() => ({ projects: [] })),
        api.videoStudioPreferences().catch(() => null),
      ]);
      setHealth(h);
      setProjects(pr.projects || []);
      if (pf) setPrefs(pf);
      if (activeProj) {
        const refreshed = (pr.projects || []).find((p: any) => p.project_id === activeProj.project_id);
        if (refreshed) {
          setActiveProj(refreshed);
          setEditingSubs(refreshed.transcript?.segments || []);
        }
      } else if ((pr.projects || []).length > 0) {
        const first = pr.projects[0];
        setActiveProj(first);
        setEditingSubs(first.transcript?.segments || []);
      }
    } catch { /* ignore */ }
  }

  useEffect(() => {
    void loadAll();
    return () => {
      sseRef.current?.close();
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  function subscribeJob(job: any, projectId: string) {
    setActiveJob(job);
    sseRef.current?.close();
    if (pollRef.current) clearInterval(pollRef.current);

    let finished = false;
    const handleUpdate = async (nextJob: any) => {
      if (!nextJob || finished) return;
      setActiveJob(nextJob);
      if (['preview_ready', 'completed', 'failed', 'cancelled'].includes(nextJob.status)) {
        finished = true;
        sseRef.current?.close();
        if (pollRef.current) clearInterval(pollRef.current);
        const res = await api.videoStudioProject(projectId).catch(() => null);
        if (res?.project) {
          setActiveProj(res.project);
          setEditingSubs(res.project?.transcript?.segments || []);
        }
        const list = await api.videoStudioProjects().catch(() => null);
        if (list?.projects) setProjects(list.projects);
      }
    };

    const es = new EventSource(`/api/video-studio/jobs/${encodeURIComponent(job.job_id)}/events`, { withCredentials: true });
    sseRef.current = es;
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data?.job) void handleUpdate(data.job);
      } catch { /* ignore */ }
    };
    es.onerror = () => { es.close(); };

    // Reliable 1.5s polling fallback so UI never freezes if SSE buffers through proxy
    pollRef.current = setInterval(async () => {
      try {
        const res = await api.videoStudioJob(job.job_id);
        if (res?.job) await handleUpdate(res.job);
      } catch { /* ignore */ }
    }, 1500);
  }

  async function handleImportFile(file: File | null | undefined) {
    if (!file) return;
    setErr('');
    setNotice('');
    setUploading(true);
    try {
      const res = await api.videoStudioImport(file, file.name.replace(/\.[^.]+$/, ''));
      setActiveProj(res.project);
      setEditingSubs(res.project?.transcript?.segments || []);
      setProjects((prev) => [res.project, ...prev.filter((p) => p.project_id !== res.project.project_id)]);
      setNotice(`Imported "${file.name}" (${res.project.media_info?.resolution}, ${res.project.media_info?.duration_sec}s)`);
      setTab('editor');
    } catch (e: any) {
      setErr(e?.message || 'Could not import media file.');
    } finally {
      setUploading(false);
    }
  }

  async function handleStartEdit(override?: { prompt?: string; style?: string; colorPreset?: string }) {
    if (!activeProj) return;
    setErr('');
    setNotice('');
    try {
      const durNum = Number(targetDuration);
      const { job } = await api.videoStudioStartEdit(activeProj.project_id, {
        prompt: override?.prompt || prompt,
        style: override?.style || style,
        platform,
        duration_sec: Number.isFinite(durNum) && durNum > 1 ? durNum : undefined,
        mute_original: muteOriginal,
        color_preset: override?.colorPreset || colorPreset,
        content_mode: contentMode,
      });
      subscribeJob(job, activeProj.project_id);
    } catch (e: any) {
      setErr(e?.message || 'Failed to start AI editing job.');
    }
  }

  async function handleSendFeedback(textOverride?: string) {
    const fb = (textOverride ?? feedback).trim();
    if (!activeProj || !fb) return;
    setErr('');
    try {
      const { job } = await api.videoStudioFeedback(activeProj.project_id, fb);
      if (!textOverride) setFeedback('');
      subscribeJob(job, activeProj.project_id);
    } catch (e: any) {
      setErr(e?.message || 'Failed to apply revision feedback.');
    }
  }

  async function handleUndoRedo(dir: 'undo' | 'redo') {
    if (!activeProj) return;
    setErr('');
    try {
      const res = dir === 'undo' ? await api.videoStudioUndo(activeProj.project_id) : await api.videoStudioRedo(activeProj.project_id);
      setActiveProj(res.project);
      setNotice(`Switched editing plan to v${res.project.current_plan_version}`);
    } catch (e: any) {
      setErr(e?.message || `Could not ${dir}`);
    }
  }

  async function handleApproveAndExport() {
    if (!activeProj) return;
    setErr('');
    try {
      const { job } = await api.videoStudioExport(activeProj.project_id, {
        resolution: exportRes,
        fps: exportFps,
        bitrate_kbps: exportBitrate,
        format: exportFormat,
        video_codec: exportCodec,
      });
      subscribeJob(job, activeProj.project_id);
    } catch (e: any) {
      setErr(e?.message || 'Failed to start export.');
    }
  }

  function handleVoicePrompt() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setErr('Browser SpeechRecognition unavailable — please type your editing instructions.');
      return;
    }
    const rec = new SR();
    rec.lang = 'hi-IN';
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (ev: any) => {
      const spoken = ev.results?.[0]?.[0]?.transcript || '';
      if (spoken) setPrompt((p) => (p ? `${p} ${spoken}` : spoken));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  function handleVoiceFeedback() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setErr('Browser SpeechRecognition unavailable — please type your feedback.');
      return;
    }
    const rec = new SR();
    rec.lang = 'hi-IN';
    rec.interimResults = false;
    setFbListening(true);
    rec.onresult = (ev: any) => {
      const spoken = ev.results?.[0]?.[0]?.transcript || '';
      if (spoken) setFeedback((f) => (f ? `${f} ${spoken}` : spoken));
    };
    rec.onerror = () => setFbListening(false);
    rec.onend = () => setFbListening(false);
    rec.start();
  }

  async function handleUploadReference(file: File | null | undefined) {
    if (!file || !activeProj) return;
    setErr('');
    setNotice('');
    setRefUploading(true);
    try {
      const res = await api.videoStudioUploadReference(activeProj.project_id, file);
      setActiveProj(res.project);
      setNotice(res.project.reference_style?.summary || 'Reference demo reel analyzed!');
    } catch (e: any) {
      setErr(e?.message || 'Failed to analyze reference reel.');
    } finally {
      setRefUploading(false);
    }
  }

  async function handleUploadCustomAudio(file: File | null | undefined) {
    if (!file || !activeProj) return;
    setErr('');
    setNotice('');
    setAudioUploading(true);
    try {
      const res = await api.videoStudioUploadAudio(activeProj.project_id, file);
      setActiveProj(res.project);
      setNotice(`Custom song "${file.name}" attached! Click Start AI Editing or Revise Edit to mix it.`);
    } catch (e: any) {
      setErr(e?.message || 'Failed to attach custom song.');
    } finally {
      setAudioUploading(false);
    }
  }

  const currentPlan = activeProj?.plans?.find((p: any) => p.version === activeProj.current_plan_version) || activeProj?.plans?.[activeProj?.plans?.length - 1];
  const latestPreview = activeProj?.previews?.find((p: any) => p.version === activeProj.current_plan_version) || activeProj?.previews?.[activeProj?.previews?.length - 1];
  const latestExport = activeProj?.exports?.[activeProj?.exports?.length - 1];

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-5 bg-[#070b14] text-slate-100">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Header & Hardware Status */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0d1424]/90 p-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500/30 to-indigo-500/30 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-bold text-white">Creative Studio · AI Video Editor</h1>
              <p className="text-xs text-slate-400">100% Local &amp; Free — FFmpeg + Whisper + PySceneDetect + OpenCV</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 border font-mono ${
              health?.status === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-red-500/40 bg-red-500/15 text-red-300'
            }`}>
              <Cpu className="w-3.5 h-3.5" />
              {health?.status === 'ok'
                ? `Engine Online · ${health.hardware?.cpu_cores_logical || '?'} Cores · ${health.hardware?.cuda_available ? 'CUDA GPU' : 'CPU Fallback'}`
                : 'Video Engine Offline'}
            </span>
            <button
              onClick={() => void loadAll()}
              className="rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>
        </div>

        {/* Sub-navigation */}
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'editor', label: 'AI Video Editor', Icon: Sparkles },
            { id: 'projects', label: `My Projects (${projects.length})`, Icon: FolderOpen },
            { id: 'exports', label: 'Recent Exports', Icon: Download },
            { id: 'preferences', label: 'Editing Preferences', Icon: Sliders },
            { id: 'history', label: 'Processing History', Icon: History },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id as StudioTab)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold border transition ${
                tab === id
                  ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                  : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        {err && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 flex items-center justify-between">
            <span className="flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" /> {err}</span>
            <button onClick={() => setErr('')}>×</button>
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200 flex items-center justify-between">
            <span className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}</span>
            <button onClick={() => setNotice('')}>×</button>
          </div>
        )}

        {/* TAB 1: AI VIDEO EDITOR */}
        {tab === 'editor' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Column: Import + AI Instructions + Plan */}
            <div className="lg:col-span-5 space-y-4">
              {/* Drag & Drop Upload */}
              <div
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); void handleImportFile(e.dataTransfer.files?.[0]); }}
                className={`rounded-2xl border-2 border-dashed p-5 text-center transition ${
                  dragOver ? 'border-cyan-400 bg-cyan-500/10' : 'border-white/15 bg-[#0d1424]/70'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/*,audio/*,image/*,.mp4,.mov,.mkv,.webm,.avi,.mp3,.wav,.m4a,.png,.jpg,.jpeg"
                  className="hidden"
                  onChange={(e) => void handleImportFile(e.target.files?.[0])}
                />
                <Upload className="w-7 h-7 mx-auto mb-2 text-cyan-400" />
                <div className="text-sm font-semibold text-white">
                  {uploading ? 'Validating & Importing Media...' : 'Import Video / Audio / Image'}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Drag &amp; drop or click below · MP4, MOV, MKV, WebM, AVI, MP3, WAV, M4A, PNG, JPG
                </p>
                <button
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs px-4 py-2 transition disabled:opacity-50"
                >
                  {uploading ? 'Importing...' : 'Import Video'}
                </button>
              </div>

              {/* Active Media Info */}
              {activeProj?.media_info && (
                <div className="rounded-2xl border border-white/10 bg-[#0d1424]/80 p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white truncate">{activeProj.media_info.file_name}</span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                      {activeProj.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] text-slate-300">
                    <div>Duration: <span className="text-white">{activeProj.media_info.duration_sec}s</span></div>
                    <div>Resolution: <span className="text-white">{activeProj.media_info.resolution}</span></div>
                    <div>FPS: <span className="text-white">{activeProj.media_info.fps}</span></div>
                    <div>Size: <span className="text-white">{activeProj.media_info.file_size_mb} MB</span></div>
                    <div>Video Codec: <span className="text-white">{activeProj.media_info.video_codec}</span></div>
                    <div>Audio: <span className="text-white">{activeProj.media_info.has_audio ? activeProj.media_info.audio_codec : 'None'}</span></div>
                  </div>
                  <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <input
                      ref={refInputRef}
                      type="file"
                      accept="video/*,.mp4,.mov,.mkv,.webm,.avi"
                      className="hidden"
                      onChange={(e) => void handleUploadReference(e.target.files?.[0])}
                    />
                    <input
                      ref={audioInputRef}
                      type="file"
                      accept="audio/*,.mp3,.wav,.m4a"
                      className="hidden"
                      onChange={(e) => void handleUploadCustomAudio(e.target.files?.[0])}
                    />
                    <input
                      ref={brollInputRef}
                      type="file"
                      accept="video/*,image/*,.mp4,.mov,.webm,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f || !activeProj) return;
                        setBrollUploading(true);
                        setErr('');
                        try {
                          const res = await api.videoStudioUploadBroll(activeProj.project_id, f);
                          setActiveProj(res.project);
                          setNotice(`B-Roll/Overlay "${f.name}" attached! Click Start AI Editing to composite it.`);
                        } catch (ex: any) {
                          setErr(ex?.message || 'B-Roll upload failed.');
                        } finally {
                          setBrollUploading(false);
                        }
                      }}
                    />
                    <div className="text-[11px] text-slate-400 flex-1 min-w-0">
                      {activeProj.reference_style
                        ? <span className="text-emerald-300">Demo Matched: {activeProj.reference_style.summary}</span>
                        : 'Optional: Reference Demo Reel upload karein (same style, pace, 3D & effects copy karega)'}
                      {activeProj.custom_audio && (
                        <div className="text-cyan-300 mt-0.5">Custom Song: {activeProj.custom_audio}</div>
                      )}
                      {activeProj.broll_files?.length > 0 && (
                        <div className="text-amber-300 mt-0.5">B-Roll / Overlays: {activeProj.broll_files.length} attached</div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      <button
                        disabled={refUploading}
                        onClick={() => refInputRef.current?.click()}
                        className="rounded-lg border border-indigo-400/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-2.5 py-1 text-[11px] text-indigo-200"
                      >
                        {refUploading ? 'Analyzing Demo...' : activeProj.reference_style ? 'Change Demo Reel' : 'Upload Demo Reel'}
                      </button>
                      <button
                        disabled={audioUploading}
                        onClick={() => audioInputRef.current?.click()}
                        className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1 text-[11px] text-emerald-200"
                      >
                        {audioUploading ? 'Uploading Song...' : activeProj.custom_audio ? 'Change Song' : 'Upload Song'}
                      </button>
                      <button
                        disabled={brollUploading}
                        onClick={() => brollInputRef.current?.click()}
                        className="rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1 text-[11px] text-amber-200"
                      >
                        {brollUploading ? 'Uploading...' : 'Add B-Roll / Image'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* AI Editing Instructions Panel */}
              <div className="rounded-2xl border border-white/10 bg-[#0d1424]/80 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">AI Editing Instructions</span>
                  <button
                    onClick={handleVoicePrompt}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] border ${
                      listening ? 'border-red-400 bg-red-500/20 text-red-200 animate-pulse' : 'border-white/15 bg-white/[0.04] text-slate-300'
                    }`}
                  >
                    {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    {listening ? 'Listening...' : 'Voice Command'}
                  </button>
                </div>

                <textarea
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe how JARVIS should edit this video..."
                  className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                />

                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      onClick={() => setPrompt(q)}
                      className="text-[10px] rounded-lg border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] px-2 py-1 text-slate-300"
                    >
                      {q}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <label className="text-[10px] text-slate-400">Style</label>
                    <select value={style} onChange={(e) => setStyle(e.target.value)} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5 text-xs">
                      <option value="cinematic_3d">Realistic 3D + Cinematic</option>
                      <option value="professional_reel">Professional</option>
                      <option value="cinematic">Cinematic</option>
                      <option value="minimal">Minimal / Clean</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">Platform</label>
                    <select value={platform} onChange={(e) => setPlatform(e.target.value)} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5 text-xs">
                      <option value="instagram_reel">Instagram Reel (9:16)</option>
                      <option value="youtube_shorts">YouTube Shorts (9:16)</option>
                      <option value="youtube_landscape">YouTube (16:9)</option>
                      <option value="square_social">Square (1:1)</option>
                      <option value="portrait_4_5">Portrait (4:5)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">Target Sec</label>
                    <input
                      type="number"
                      min={3}
                      max={3600}
                      value={targetDuration}
                      onChange={(e) => setTargetDuration(e.target.value)}
                      className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="text-[10px] text-slate-400">Color Grading Preset</label>
                    <select value={colorPreset} onChange={(e) => setColorPreset(e.target.value)} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5 text-xs">
                      <option value="cinematic">Cinematic</option>
                      <option value="teal_orange">Teal &amp; Orange</option>
                      <option value="moody">Moody</option>
                      <option value="warm">Warm Golden</option>
                      <option value="cool">Cool</option>
                      <option value="vintage">Vintage</option>
                      <option value="film_look">Film Look (+Grain)</option>
                      <option value="bw">Black &amp; White</option>
                      <option value="documentary">Documentary</option>
                      <option value="corporate">Corporate</option>
                      <option value="vibrant">Social Vibrant</option>
                      <option value="natural">Natural</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">Content Creation Mode</label>
                    <select value={contentMode} onChange={(e) => setContentMode(e.target.value)} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5 text-xs">
                      <option value="cinematic_reel">Cinematic Reel</option>
                      <option value="motivational_reel">Motivational Reel</option>
                      <option value="educational_reel">Educational Reel</option>
                      <option value="podcast_reel">Podcast Clip</option>
                      <option value="storytelling_reel">Storytelling Reel</option>
                      <option value="business_promo">Business Promotion</option>
                      <option value="product_showcase">Product Showcase</option>
                      <option value="personal_memories">Personal Memories</option>
                      <option value="documentary">Documentary</option>
                      <option value="youtube_video">YouTube Video</option>
                      <option value="youtube_shorts">YouTube Shorts</option>
                      <option value="instagram_reel">Instagram Reel</option>
                      <option value="facebook_reel">Facebook Reel</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={muteOriginal}
                    onChange={(e) => setMuteOriginal(e.target.checked)}
                    className="rounded border-white/20 bg-black/50 text-cyan-400"
                  />
                  <span>Mute Original Video Voice (Background noise bilkul band — sirf Song chalega)</span>
                </label>

                <div className="flex gap-2">
                  <button
                    disabled={!activeProj || ['validating', 'analysing', 'planning', 'processing', 'rendering_preview', 'revising', 'exporting'].includes(activeJob?.status)}
                    onClick={() => void handleStartEdit()}
                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 hover:opacity-90 text-slate-950 font-bold text-xs py-2.5 disabled:opacity-40"
                  >
                    <Sparkles className="w-4 h-4" /> Start AI Editing
                  </button>
                  {activeJob && ['validating', 'analysing', 'planning', 'processing', 'rendering_preview', 'revising', 'exporting'].includes(activeJob.status) && (
                    <button
                      onClick={() => void api.videoStudioCancelJob(activeJob.job_id)}
                      className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 text-xs text-red-200 flex items-center gap-1"
                    >
                      <XCircle className="w-4 h-4" /> Cancel
                    </button>
                  )}
                </div>
              </div>

              {/* Live Processing Progress */}
              {activeJob && (
                <div className="rounded-2xl border border-white/10 bg-[#0d1424]/80 p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-cyan-300 flex items-center gap-1.5">
                      {['preview_ready', 'completed', 'failed', 'cancelled'].includes(activeJob.status)
                        ? null
                        : <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Job Status: {activeJob.status}
                    </span>
                    <span className="font-mono text-slate-300">{activeJob.progress || 0}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-black/50 overflow-hidden">
                    <div className="h-full bg-cyan-400 transition-all" style={{ width: `${activeJob.progress || 0}%` }} />
                  </div>
                  <div className="max-h-28 overflow-y-auto bg-black/40 rounded-lg p-2 font-mono text-[10px] text-slate-300 space-y-0.5">
                    {(activeJob.logs || []).slice(-8).map((l: string, i: number) => <div key={i}>{l}</div>)}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Preview Workspace + Feedback + Export */}
            <div className="lg:col-span-7 space-y-4">
              {/* Preview Player */}
              <div className="rounded-2xl border border-white/10 bg-[#0d1424]/85 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Play className="w-4 h-4 text-cyan-400" />
                    <span className="text-xs font-bold text-white">
                      Preview Workspace {currentPlan ? `· Plan v${currentPlan.version}` : ''}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => setCompareMode('edited')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] border ${compareMode === 'edited' ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200' : 'border-white/10 text-slate-400'}`}
                    >
                      Edited Preview
                    </button>
                    <button
                      onClick={() => setCompareMode('source')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] border ${compareMode === 'source' ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200' : 'border-white/10 text-slate-400'}`}
                    >
                      Original Source
                    </button>
                    {activeProj?.reference_demo && (
                      <button
                        onClick={() => setCompareMode('reference')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] border ${compareMode === 'reference' ? 'border-indigo-400 bg-indigo-500/20 text-indigo-200' : 'border-white/10 text-slate-400'}`}
                      >
                        Reference Demo
                      </button>
                    )}
                    <button onClick={() => void handleUndoRedo('undo')} title="Undo Plan" className="p-1.5 rounded-lg border border-white/10 hover:bg-white/10">
                      <Undo2 className="w-3.5 h-3.5" />
                    </button>
                    <button onClick={() => void handleUndoRedo('redo')} title="Redo Plan" className="p-1.5 rounded-lg border border-white/10 hover:bg-white/10">
                      <Redo2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {activeProj ? (
                  compareMode === 'reference' && activeProj.reference_demo ? (
                    <video
                      key={activeProj.reference_demo}
                      controls
                      className="w-full max-h-[380px] rounded-xl bg-black"
                      src={api.videoStudioMediaUrl(activeProj.project_id, 'assets', activeProj.reference_demo)}
                    />
                  ) : compareMode === 'edited' && latestPreview ? (
                    <video
                      key={latestPreview.file}
                      controls
                      className="w-full max-h-[380px] rounded-xl bg-black"
                      src={api.videoStudioMediaUrl(activeProj.project_id, 'previews', latestPreview.file)}
                    />
                  ) : (
                    <video
                      key={activeProj.source_file}
                      controls
                      className="w-full max-h-[380px] rounded-xl bg-black"
                      src={api.videoStudioMediaUrl(activeProj.project_id, 'source', activeProj.source_file)}
                    />
                  )
                ) : (
                  <div className="h-56 rounded-xl bg-black/40 border border-white/5 flex items-center justify-center text-xs text-slate-500">
                    Import a video to preview and edit
                  </div>
                )}

                {currentPlan && (
                  <div className="rounded-xl bg-black/30 border border-white/5 p-3 text-[11px] text-slate-300 space-y-2">
                    <div><span className="font-semibold text-cyan-300">Plan Summary:</span> {currentPlan.summary}</div>
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/5">
                      {[
                        ['analysis', 'Analysis Report'],
                        ['effects', 'Effect Comparison'],
                        ['timeline', 'Timeline & Beats'],
                        ['blueprint', 'Blueprint JSON'],
                        ['qa', 'Quality Report'],
                      ].map(([k, lbl]) => (
                        <button
                          key={k}
                          onClick={() => setInspectorTab(k as any)}
                          className={`px-2 py-0.5 rounded-md text-[10px] border ${inspectorTab === k ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200' : 'border-white/10 text-slate-400'}`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    {inspectorTab === 'analysis' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px]">
                        <div className="rounded-lg bg-black/30 p-2">
                          <div className="font-bold text-indigo-300">Reference Analysis</div>
                          {activeProj?.reference_style ? (
                            <>
                              <div>Tempo: {activeProj.reference_style.audio_beats?.tempo_bpm || 0} BPM · Scenes: {activeProj.reference_style.scene_count}</div>
                              <div>Pace: ~{activeProj.reference_style.avg_cut_sec}s · Motion: {activeProj.reference_style.motion_score}</div>
                            </>
                          ) : <div>No reference demo uploaded</div>}
                        </div>
                        <div className="rounded-lg bg-black/30 p-2">
                          <div className="font-bold text-cyan-300">Source Analysis</div>
                          <div>Duration: {activeProj?.media_info?.duration_sec}s · {activeProj?.media_info?.resolution}</div>
                          <div>Scenes: {activeProj?.analysis?.scenes?.length || 1} · Speech Segs: {activeProj?.transcript?.segments?.length || 0}</div>
                        </div>
                      </div>
                    )}
                    {inspectorTab === 'effects' && (
                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        {(currentPlan.effect_presets || []).map((ef: any, i: number) => (
                          <div key={i} className="flex items-center justify-between text-[10px] bg-black/30 rounded px-2 py-1">
                            <span className="text-white font-mono">{ef.effect_id} ({ef.recreation_method})</span>
                            <span className={`px-1.5 py-0.5 rounded uppercase ${ef.support_status === 'exact' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
                              {ef.support_status}
                            </span>
                          </div>
                        ))}
                        {(!currentPlan.effect_presets || currentPlan.effect_presets.length === 0) && (
                          <div className="text-slate-400">Standard cinematic + 3D effects active.</div>
                        )}
                      </div>
                    )}
                    {inspectorTab === 'timeline' && (
                      <div className="space-y-1 max-h-28 overflow-y-auto text-[10px]">
                        {(currentPlan.clips || []).map((c: any, i: number) => (
                          <div key={i} className="flex justify-between bg-black/30 rounded px-2 py-1">
                            <span>{c.label || c.id}: {c.start}s → {c.end}s</span>
                            <span className="text-cyan-300">speed {c.speed}x</span>
                          </div>
                        ))}
                        {(currentPlan.beat_markers || []).length > 0 && (
                          <div className="text-indigo-300">Beats (s): {currentPlan.beat_markers.slice(0, 12).join(', ')}</div>
                        )}
                      </div>
                    )}
                    {inspectorTab === 'blueprint' && (
                      <pre className="max-h-32 overflow-auto text-[9px] bg-black/50 p-2 rounded text-emerald-300">
                        {JSON.stringify(currentPlan, null, 2)}
                      </pre>
                    )}
                    {inspectorTab === 'qa' && (
                      <div className="text-[10px]">
                        {activeProj?.last_quality_report ? (
                          <div className="bg-black/30 rounded p-2 space-y-0.5">
                            <div className="text-emerald-300 font-bold">QA Passed: {String(activeProj.last_quality_report.passed)}</div>
                            <div>Resolution: {activeProj.last_quality_report.checks?.resolution} · Duration: {activeProj.last_quality_report.checks?.duration_sec}s · Black Frames: {activeProj.last_quality_report.checks?.black_frames}</div>
                          </div>
                        ) : <div>Run AI Edit to generate Quality Verification Report.</div>}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* AI Video Director Inspection & Editing Plan (Auto-generated on Import) */}
              {activeProj?.ai_suggestion && (
                <div className="rounded-2xl border border-cyan-500/35 bg-[#0d1424]/90 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-cyan-300 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4" /> AI Video Director — Suggested Editing Plan
                    </span>
                    <button
                      disabled={['validating', 'analysing', 'planning', 'processing', 'rendering_preview', 'revising', 'exporting'].includes(activeJob?.status)}
                      onClick={() => {
                        const sg = activeProj.ai_suggestion;
                        setPrompt(sg.recommended_prompt || prompt);
                        setStyle(sg.recommended_style || 'cinematic_3d');
                        setColorPreset(sg.recommended_color_preset || 'cinematic');
                        void handleStartEdit({
                          prompt: sg.recommended_prompt || prompt,
                          style: sg.recommended_style || 'cinematic_3d',
                          colorPreset: sg.recommended_color_preset || 'cinematic',
                        });
                      }}
                      className="rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 text-slate-950 font-bold text-[11px] px-3.5 py-1.5 disabled:opacity-40"
                    >
                      Apply AI Suggested Edit
                    </button>
                  </div>
                  <div className="rounded-xl bg-black/35 border border-white/10 p-2.5 text-[11px] text-slate-200 space-y-2">
                    <div>
                      <span className="font-semibold text-white">Video Inspection: </span>
                      {activeProj.ai_suggestion.video_assessment}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-white/10">
                      <div>
                        <label className="text-[10px] text-slate-400">Detected Category (Override)</label>
                        <select
                          value={activeProj.ai_suggestion.detected_category || 'cinematic'}
                          onChange={async (e) => {
                            const res = await api.videoStudioDirector(activeProj.project_id, e.target.value, activeProj.ai_suggestion.editing_intensity || 'balanced');
                            setActiveProj(res.project);
                          }}
                          className="w-full mt-0.5 rounded-lg bg-black/50 border border-white/10 px-2 py-1 text-[11px]"
                        >
                          <option value="talking_head">Talking-Head / Creator</option>
                          <option value="podcast">Podcast Clip</option>
                          <option value="educational">Educational / Tutorial</option>
                          <option value="wedding">Wedding / Celebration</option>
                          <option value="birthday">Birthday / Memories</option>
                          <option value="travel_vlog">Travel Vlog</option>
                          <option value="gaming">Gaming Footage</option>
                          <option value="product_ad">Product Advertisement</option>
                          <option value="cinematic">Cinematic Footage</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400">Editing Intensity</label>
                        <select
                          value={activeProj.ai_suggestion.editing_intensity || 'balanced'}
                          onChange={async (e) => {
                            const res = await api.videoStudioDirector(activeProj.project_id, activeProj.ai_suggestion.detected_category, e.target.value as any);
                            setActiveProj(res.project);
                          }}
                          className="w-full mt-0.5 rounded-lg bg-black/50 border border-white/10 px-2 py-1 text-[11px]"
                        >
                          <option value="minimal">Minimal</option>
                          <option value="balanced">Balanced</option>
                          <option value="dynamic">Dynamic</option>
                        </select>
                      </div>
                    </div>
                  </div>
                  {(activeProj.ai_suggestion.decisions || []).length > 0 && (
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      <div className="text-[10px] font-semibold text-slate-400">Director Decisions &amp; Confidence:</div>
                      {activeProj.ai_suggestion.decisions.map((dc: any) => (
                        <div key={dc.operation_id} className="flex items-center justify-between gap-2 rounded bg-black/30 px-2 py-1 text-[10px]">
                          <span className="text-slate-200 truncate"><b className="text-cyan-300">{dc.operation_type}</b> ({dc.start}s–{dc.end}s): {dc.reason}</span>
                          <span className="font-mono text-emerald-300 shrink-0">{Math.round((dc.confidence || 0) * 100)}%</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-xl bg-black/30 border border-white/5 p-2.5">
                      <div className="font-semibold text-amber-300">Color Grading Plan</div>
                      <div className="text-slate-300 mt-0.5">{activeProj.ai_suggestion.color_grading_plan}</div>
                    </div>
                    <div className="rounded-xl bg-black/30 border border-white/5 p-2.5">
                      <div className="font-semibold text-emerald-300">Audio &amp; Captions Plan</div>
                      <div className="text-slate-300 mt-0.5">{activeProj.ai_suggestion.audio_plan}</div>
                      <div className="text-cyan-300 mt-0.5">{activeProj.ai_suggestion.captions_plan}</div>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-indigo-300">Speed, Slow-Motion &amp; Zoom Breakdown:</div>
                    {(activeProj.ai_suggestion.timeline_steps || []).map((st: any, idx: number) => (
                      <div key={idx} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-black/30 px-2.5 py-1.5 text-[11px]">
                        <span className="font-mono text-cyan-300">{st.range}</span>
                        <span className="font-semibold text-amber-300">{st.speed}</span>
                        <span className="text-slate-300">{st.effect}</span>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl bg-black/35 border border-white/10 p-2.5 text-[10px] space-y-1">
                    <div className="text-white font-semibold">Suggested Title: {activeProj.ai_suggestion.reel_title}</div>
                    <div className="text-slate-300">{activeProj.ai_suggestion.reel_caption}</div>
                    <div className="text-cyan-300 break-words">{activeProj.ai_suggestion.hashtags}</div>
                    <button
                      onClick={() => {
                        const sg = activeProj.ai_suggestion;
                        void navigator.clipboard?.writeText(`${sg.reel_title}\n\n${sg.reel_caption}\n\n${sg.hashtags}`);
                        setNotice('Copied Suggested Title, Caption & Hashtags!');
                      }}
                      className="mt-1 rounded bg-white/10 hover:bg-white/20 px-2 py-0.5 text-[10px] text-slate-200"
                    >
                      Copy Title &amp; Hashtags
                    </button>
                  </div>
                </div>
              )}

              {/* Feedback & Revision Panel */}
              <div className="rounded-2xl border border-white/10 bg-[#0d1424]/80 p-4 space-y-3">
                <div className="text-xs font-bold text-white">Feedback &amp; AI Revision (Modifies Existing Plan)</div>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={muteOriginal}
                    onChange={(e) => setMuteOriginal(e.target.checked)}
                    className="rounded border-white/20 bg-black/50 text-cyan-400"
                  />
                  <span>Mute Original Video Voice (Background noise bilkul band — sirf Song chalega)</span>
                </label>

                <div className="flex gap-2">
                  <input
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    placeholder='e.g. "Make captions bigger, 3D realistic look"'
                    className="flex-1 rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                  />
                  <button
                    onClick={handleVoiceFeedback}
                    title="Speak feedback via Mic"
                    className={`rounded-xl px-3 border flex items-center gap-1 text-xs ${
                      fbListening ? 'border-red-400 bg-red-500/20 text-red-200 animate-pulse' : 'border-white/15 bg-white/[0.04] text-slate-300'
                    }`}
                  >
                    {fbListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    disabled={!activeProj || !currentPlan || !feedback.trim()}
                    onClick={() => void handleSendFeedback()}
                    className="rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs px-4 py-2 disabled:opacity-40"
                  >
                    Revise Edit
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_FEEDBACK.map((q) => (
                    <button
                      key={q}
                      disabled={!activeProj || !currentPlan}
                      onClick={() => void handleSendFeedback(q)}
                      className="text-[10px] rounded-lg border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] px-2.5 py-1 text-slate-300 disabled:opacity-40"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>

              {/* Editable Whisper Captions */}
              {editingSubs.length > 0 && (
                <div className="rounded-2xl border border-white/10 bg-[#0d1424]/80 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white">Editable Whisper Transcript &amp; Captions ({editingSubs.length})</span>
                    <button
                      onClick={async () => {
                        if (!activeProj) return;
                        const res = await api.videoStudioSaveSubtitles(activeProj.project_id, editingSubs);
                        setActiveProj(res.project);
                        setNotice('Subtitles saved! Click Revise Edit or Export to render updated captions.');
                      }}
                      className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-[11px] text-cyan-200"
                    >
                      Save Captions
                    </button>
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-1.5">
                    {editingSubs.map((seg, idx) => (
                      <div key={idx} className="flex items-center gap-2 text-xs">
                        <span className="font-mono text-[10px] text-slate-400 w-24 shrink-0">{seg.start}s–{seg.end}s</span>
                        <input
                          value={seg.text}
                          onChange={(e) => {
                            const next = [...editingSubs];
                            next[idx] = { ...next[idx], text: e.target.value };
                            setEditingSubs(next);
                          }}
                          className="flex-1 rounded-lg bg-black/40 border border-white/10 px-2.5 py-1 text-xs text-white"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Preview Approval & Final Export */}
              <div className="rounded-2xl border border-emerald-500/25 bg-[#0d1424]/85 p-4 space-y-3">
                <div className="text-xs font-bold text-emerald-300">Approve Preview &amp; Final Export (FFprobe Verified)</div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  <div>
                    <label className="text-[10px] text-slate-400">Resolution</label>
                    <select value={exportRes} onChange={(e) => setExportRes(e.target.value)} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5">
                      <option value="720p">720p HD</option>
                      <option value="1080p">1080p Full HD</option>
                      <option value="1440p">1440p 2K</option>
                      <option value="4k">4K UHD</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">FPS</label>
                    <select value={exportFps} onChange={(e) => setExportFps(Number(e.target.value))} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5">
                      <option value={24}>24 fps</option>
                      <option value={30}>30 fps</option>
                      <option value={60}>60 fps</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">Format</label>
                    <select value={exportFormat} onChange={(e) => setExportFormat(e.target.value)} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5">
                      <option value="mp4">MP4</option>
                      <option value="mov">MOV</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">Codec</label>
                    <select value={exportCodec} onChange={(e) => setExportCodec(e.target.value)} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5">
                      <option value="h264">H.264</option>
                      <option value="h265">H.265 (HEVC)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400">Bitrate (kbps)</label>
                    <input type="number" min={800} max={35000} value={exportBitrate} onChange={(e) => setExportBitrate(Number(e.target.value))} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2 py-1.5" />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    disabled={!activeProj || !currentPlan}
                    onClick={() => void handleApproveAndExport()}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs px-5 py-2.5 disabled:opacity-40"
                  >
                    <CheckCircle2 className="w-4 h-4" /> Approve &amp; Export Final Video
                  </button>
                  {latestExport && (
                    <a
                      href={api.videoStudioMediaUrl(activeProj.project_id, 'exports', latestExport.file)}
                      download={latestExport.file}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2 text-xs text-emerald-200"
                    >
                      <Download className="w-4 h-4" /> Download Verified Export ({latestExport.verified?.resolution}, {latestExport.verified?.file_size_mb} MB)
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: MY PROJECTS */}
        {tab === 'projects' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((p) => (
              <div key={p.project_id} className="rounded-2xl border border-white/10 bg-[#0d1424]/85 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white truncate">{p.name}</span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-cyan-300">{p.status}</span>
                </div>
                <div className="text-[11px] text-slate-400">
                  {p.media_info?.resolution} · {p.media_info?.duration_sec}s · Plans: {(p.plans || []).length} · Exports: {(p.exports || []).length}
                </div>
                <div className="flex gap-2 pt-2">
                  <button
                    onClick={() => { setActiveProj(p); setEditingSubs(p.transcript?.segments || []); setTab('editor'); }}
                    className="flex-1 rounded-xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 py-1.5 font-semibold"
                  >
                    Open Project
                  </button>
                  <button
                    onClick={async () => {
                      if (!confirm(`Delete project "${p.name}"?`)) return;
                      await api.videoStudioDeleteProject(p.project_id);
                      if (activeProj?.project_id === p.project_id) setActiveProj(null);
                      await loadAll();
                    }}
                    className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 text-red-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {projects.length === 0 && <div className="text-xs text-slate-500">No video projects yet.</div>}
          </div>
        )}

        {/* TAB 3: RECENT EXPORTS */}
        {tab === 'exports' && (
          <div className="space-y-3">
            {projects.flatMap((p) => (p.exports || []).map((ex: any) => ({ ...ex, project: p }))).map((item, idx) => (
              <div key={idx} className="rounded-2xl border border-white/10 bg-[#0d1424]/85 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-bold text-white">{item.project.name} — {item.file}</div>
                  <div className="text-[11px] text-slate-400">
                    {item.verified?.resolution} · {item.verified?.duration_sec}s · {item.verified?.file_size_mb} MB · Encoder: {item.verified?.encoder_used}
                  </div>
                </div>
                <a
                  href={api.videoStudioMediaUrl(item.project.project_id, 'exports', item.file)}
                  download={item.file}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/40 px-3.5 py-2 text-emerald-200 font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> Download MP4
                </a>
              </div>
            ))}
          </div>
        )}

        {/* TAB 4: EDITING PREFERENCES */}
        {tab === 'preferences' && prefs && (
          <div className="rounded-2xl border border-white/10 bg-[#0d1424]/85 p-5 space-y-4 max-w-2xl text-xs">
            <div className="font-bold text-sm text-white">Editing Preference Memory (Local Profile)</div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400">Caption Language</label>
                <select value={prefs.preferred_caption_language} onChange={(e) => setPrefs({ ...prefs, preferred_caption_language: e.target.value })} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2.5 py-2">
                  <option value="hi">Hindi (hi)</option>
                  <option value="en">English (en)</option>
                  <option value="hinglish">Hinglish</option>
                </select>
              </div>
              <div>
                <label className="text-slate-400">Caption Size (px)</label>
                <input type="number" min={12} max={64} value={prefs.caption_size} onChange={(e) => setPrefs({ ...prefs, caption_size: Number(e.target.value) })} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2.5 py-2" />
              </div>
              <div>
                <label className="text-slate-400">Transition Style</label>
                <select value={prefs.transition_style} onChange={(e) => setPrefs({ ...prefs, transition_style: e.target.value })} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2.5 py-2">
                  <option value="smooth">Smooth</option>
                  <option value="fade">Fade</option>
                  <option value="cut">Clean Cut</option>
                  <option value="none">None</option>
                </select>
              </div>
              <div>
                <label className="text-slate-400">Zoom Intensity</label>
                <select value={prefs.zoom_intensity} onChange={(e) => setPrefs({ ...prefs, zoom_intensity: e.target.value })} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2.5 py-2">
                  <option value="none">None</option>
                  <option value="subtle">Subtle</option>
                  <option value="dynamic">Dynamic</option>
                </select>
              </div>
              <div>
                <label className="text-slate-400">Default Aspect Ratio</label>
                <select value={prefs.preferred_aspect_ratio} onChange={(e) => setPrefs({ ...prefs, preferred_aspect_ratio: e.target.value })} className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2.5 py-2">
                  <option value="9:16">9:16 (Reels/Shorts)</option>
                  <option value="16:9">16:9 (YouTube)</option>
                  <option value="1:1">1:1 (Square)</option>
                  <option value="original">Original</option>
                </select>
              </div>
              <div>
                <label className="text-slate-400">Optional Category Scope</label>
                <input value={prefScopeCat} onChange={(e) => setPrefScopeCat(e.target.value)} placeholder="Leave blank for all future projects" className="w-full mt-1 rounded-lg bg-black/50 border border-white/10 px-2.5 py-2" />
              </div>
            </div>
            <button
              onClick={async () => {
                const updated = await api.videoStudioSavePreferences(prefs, prefScopeCat.trim() || undefined);
                setPrefs(updated);
                setNotice(prefScopeCat.trim() ? `Saved preferences for category "${prefScopeCat.trim()}"` : 'Saved global editing preferences for future projects');
              }}
              className="rounded-xl bg-cyan-500 text-slate-950 font-bold px-4 py-2"
            >
              Save Preferences
            </button>
          </div>
        )}

        {/* TAB 5: PROCESSING HISTORY */}
        {tab === 'history' && (
          <div className="space-y-2.5">
            {projects.flatMap((p) => (p.jobs || []).map((j: any) => ({ ...j, projectName: p.name }))).map((j, idx) => (
              <div key={idx} className="rounded-xl border border-white/10 bg-[#0d1424]/80 p-3.5 text-xs flex items-center justify-between">
                <div>
                  <div className="font-bold text-white">{j.projectName} · {j.kind} ({j.status})</div>
                  <div className="text-[11px] text-slate-400">{j.prompt || j.created_at}</div>
                  {j.error && <div className="text-[11px] text-red-300">{j.error}</div>}
                </div>
                <span className="font-mono text-[11px] text-cyan-300">{j.progress || 0}%</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
