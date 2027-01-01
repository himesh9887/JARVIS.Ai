import { useEffect, useRef, useState } from 'react';
import {
  Sparkles, Plus, Search, MessageSquare, Bookmark, FolderOpen, Play, Image as ImageIcon,
  Brain, Shield, Settings, LogOut, Send, Square, Globe, Paperclip, Mic, Sun, Moon,
  Copy, ThumbsUp, ThumbsDown, Volume2, Trash2, Download, Menu, X, RotateCcw,
  Radio, Code2, BarChart3, CalendarCheck, GraduationCap, FolderPlus, Share2, Pencil, FileText, Cpu, Youtube, History, Eye, User as UserIcon, Film,
} from 'lucide-react';
import { api, streamChat, synthesizeTts } from './services/api';
import { speakWithBrowserVoice } from './utils/browserVoice';
import type { User, UserProfile, Conversation, ChatMessage, AIModel, AppView, UploadedFile, Personality } from './types';
import AuthView from './components/AuthView';
import AdminView from './components/AdminView';
import AudioPlayerBar, { type ActiveAudio } from './components/AudioPlayerBar';
import MarkdownBlock from './components/MarkdownBlock';
import VoiceAssistantView from './components/VoiceAssistantView';
import CodingView from './components/CodingView';
import DataAnalystView from './components/DataAnalystView';
import ResearchView from './components/ResearchView';
import PersonalAssistantView from './components/PersonalAssistantView';
import EducationView from './components/EducationView';
import JarvisDashboard from './components/jarvis/JarvisDashboard';
import VideoEditorStudio from './components/studio/VideoEditorStudio';
import ProfileView from './components/ProfileView';
import { LibraryPanel, AgentsPanel, ImagesPanel, MemoryPanel, ProjectsPanel, SettingsPanel } from './components/WorkspacePanels';

const SUGGESTED_PROMPTS = [
  'Explain React Server Components with a simple example',
  'Write a Python FastAPI endpoint with Pydantic validation',
  'Create a 30-day study plan for coding interviews',
  'मुझे हिंदी में समझाइए कि AI Agents कैसे काम करते हैं',
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const isSuperAdminUrl = () =>
    typeof window !== 'undefined' &&
    (window.location.hash === '#superadmin' || /\/superadmin\/?$/i.test(window.location.pathname));

  const [superAdminPortal, setSuperAdminPortal] = useState<boolean>(isSuperAdminUrl);
  const [profile, setProfile] = useState<UserProfile>({});
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  const [view, setView] = useState<AppView>('jarvis');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [savedOnly, setSavedOnly] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [models, setModels] = useState<AIModel[]>([]);
  const [selectedModelId, setSelectedModelId] = useState<string>('');
  const [personalities, setPersonalities] = useState<Personality[]>([]);
  const [selectedPersonality, setSelectedPersonality] = useState<string>('general');

  const [input, setInput] = useState('');
  const [webSearch, setWebSearch] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');
  const [pendingFiles, setPendingFiles] = useState<UploadedFile[]>([]);
  const [listening, setListening] = useState(false);
  const [shareBanner, setShareBanner] = useState('');
  const [summaryBanner, setSummaryBanner] = useState('');
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const [activeAudio, setActiveAudio] = useState<ActiveAudio | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioNotice, setAudioNotice] = useState('');

  // JARVIS Mode & opt-in wake word state (microphone ALWAYS stays OFF until user explicitly enables)
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [wakeWordPhrase, setWakeWordPhrase] = useState('Hey Jarvis');
  const [jarvisInitialCmd, setJarvisInitialCmd] = useState<string>('');
  const [jarvisMicBusy, setJarvisMicBusy] = useState(false);
  const wakeRecRef = useRef<any>(null);

  // Global persistent Background YouTube Player (keeps playing across ALL tabs & sidebar pages!)
  const [bgMedia, setBgMedia] = useState<{ videoId: string; title: string; channel: string; url: string; embedUrl: string; showVideo?: boolean; playlist?: Array<{ videoId: string; title: string; channel: string; url: string; embedUrl: string }> } | null>(null);
  const [bgPlaylist, setBgPlaylist] = useState<Array<{ videoId: string; title: string; channel: string; url: string; embedUrl: string }>>([]);
  const [bgIndex, setBgIndex] = useState(0);
  const [showPlaylist, setShowPlaylist] = useState(false);

  function playTrackAtIndex(idx: number, listOverride?: Array<{ videoId: string; title: string; channel: string; url: string; embedUrl: string }>, keepShowVideo?: boolean) {
    const list = listOverride || bgPlaylist;
    if (!list.length) return;
    const safeIdx = ((idx % list.length) + list.length) % list.length;
    const track = list[safeIdx];
    const showVid = keepShowVideo !== undefined ? keepShowVideo : showBgVideo;
    setBgIndex(safeIdx);
    setBgMedia({ ...track, showVideo: showVid, playlist: list });
    if (!showVid) {
      try { (window as any).AuraAndroidBridge?.playBackgroundMedia?.(track.embedUrl, track.title, track.channel); } catch {}
    }
  }
  const [showBgVideo, setShowBgVideo] = useState(false);

  // Global persistent Screen Share & Auto-Watch (NEVER stops when switching tabs or sidebar pages!)
  const [screenSharing, setScreenSharing] = useState(false);
  const [screenAutoWatch, setScreenAutoWatch] = useState(false);
  const [screenAutoAssist, setScreenAutoAssist] = useState(false);
  const [screenAutoReturn, setScreenAutoReturn] = useState(false);
  const [screenGuideMode, setScreenGuideMode] = useState(true);
  const [screenSpeakGuide, setScreenSpeakGuide] = useState(true);
  const [screenGuideTarget, setScreenGuideTarget] = useState<{ hasTarget?: boolean; label?: string; xPct?: number; yPct?: number; wPct?: number; hPct?: number } | null>(null);
  const [screenNextStep, setScreenNextStep] = useState('');
  const [screenWatchSec, setScreenWatchSec] = useState(15);
  const [screenQuestion, setScreenQuestion] = useState('Look at my screen right now: briefly tell me what app/task I am working on, any visible error, and 1 helpful tip.');
  const [screenPreview, setScreenPreview] = useState('');
  const [screenAnalysis, setScreenAnalysis] = useState('');
  const [screenWatchLog, setScreenWatchLog] = useState<Array<{ at: string; text: string }>>([]);
  const [screenError, setScreenError] = useState('');
  const [screenBusy, setScreenBusy] = useState(false);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenWatchTimerRef = useRef<number | null>(null);
  const screenBusyRef = useRef(false);
  const lastSpokenGuideRef = useRef('');
  const guideAudioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => { screenBusyRef.current = screenBusy; }, [screenBusy]);

  // PWA Install App prompt & MediaSession lock-screen controls for mobile
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  useEffect(() => {
    const handler = (e: any) => { e.preventDefault(); setInstallPrompt(e); };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(() => {
    if (!bgMedia || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: bgMedia.title,
        artist: bgMedia.channel || 'JARVIS Background Player',
        artwork: [{ src: '/jarvis-icon.svg', sizes: '512x512', type: 'image/svg+xml' }],
      });
    } catch { /* ignore */ }
  }, [bgMedia]);

  // Global Urgent WhatsApp Ring + Phone Vibration + Banner
  const [urgentAlerts, setUrgentAlerts] = useState<any[]>([]);
  const lastRungIdRef = useRef<string>('');

  function playWebUrgentRing() {
    try {
      if ('vibrate' in navigator) navigator.vibrate([450, 150, 450, 150, 600]);
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const notes = [880, 1175, 1397, 880, 1175, 1397];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.18, ctx.currentTime + i * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.16);
        osc.stop(ctx.currentTime + i * 0.16 + 0.15);
      });
    } catch { /* ignore */ }
  }

  useEffect(() => {
    if (!user) return;
    const checkUrgent = async () => {
      try {
        const r = await api.jarvisWhatsappUrgent();
        const list = r.alerts || [];
        setUrgentAlerts(list);
        if (list.length > 0 && list[0].id !== lastRungIdRef.current) {
          lastRungIdRef.current = list[0].id;
          playWebUrgentRing();
          void speakGuideStep(`Urgent WhatsApp message from ${list[0].sender_name}: ${list[0].message}`);
        }
      } catch { /* ignore */ }
    };
    void checkUrgent();
    const timer = setInterval(checkUrgent, 5000);
    return () => clearInterval(timer);
  }, [user]);

  const abortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const activeUrlRef = useRef<string | null>(null);
  const profileRef = useRef<UserProfile>({});
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { profileRef.current = profile; }, [profile]);
  useEffect(() => { document.documentElement.classList.toggle('dark', theme === 'dark'); }, [theme]);

  useEffect(() => {
    // Restore cached user immediately so page never flashes logged out during Render wake-up
    try {
      const cached = localStorage.getItem('aura_cached_user');
      const tok = localStorage.getItem('aura_session_token');
      if (cached && tok) {
        setUser(JSON.parse(cached));
      }
    } catch { /* ignore */ }

    const checkAuth = async () => {
      const delays = [0, 2000, 4000, 8000, 12000];
      for (let i = 0; i < delays.length; i++) {
        if (delays[i] > 0) await new Promise((res) => setTimeout(res, delays[i]));
        try {
          const r = await api.me();
          setUser(r.user);
          try { localStorage.setItem('aura_cached_user', JSON.stringify(r.user)); } catch {}
          setProfile(r.profile || {});
          if (r.profile?.theme) setTheme(r.profile.theme);
          if (r.profile?.default_personality) setSelectedPersonality(r.profile.default_personality);
          setAuthReady(true);
          return;
        } catch (err: any) {
          const isExplicit401 = /401|Authentication required|Invalid or expired session/i.test(err?.message || '');
          if (isExplicit401) {
            setUser(null);
            try { localStorage.removeItem('aura_cached_user'); } catch {}
            setAuthReady(true);
            return;
          }
        }
      }
      setAuthReady(true);
    };
    void checkAuth();
  }, []);

  useEffect(() => {
    if (!user) return;
    loadConversations();
    api.models().then((r) => {
      setModels(r.models);
      const def = r.models.find((m) => m.configured && m.is_default) || r.models.find((m) => m.configured) || r.models[0];
      if (def) setSelectedModelId(def.id);
    }).catch(() => {});
    api.personalities().then((r) => setPersonalities(r.personalities || [])).catch(() => {});
  }, [user]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, statusLabel]);

  // Opt-in global wake-word listener (pauses automatically when JARVIS mic is actively listening)
  useEffect(() => {
    if (!user || !wakeWordEnabled || jarvisMicBusy) {
      try { wakeRecRef.current?.stop(); } catch { /* ignore */ }
      wakeRecRef.current = null;
      return;
    }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setWakeWordEnabled(false);
      return;
    }
    let cancelled = false;
    const rec = new SR();
    rec.lang = profileRef.current.preferred_language === 'hi' ? 'hi-IN' : 'en-IN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e: any) => {
      const target = wakeWordPhrase.trim().toLowerCase();
      const aliases = [target, 'hey jarvis', 'hi jarvis', 'ok jarvis', 'हे जार्विस', 'ही जरवेस', 'हे जारविस', 'हाय जार्विस', 'जार्विस'].filter(Boolean);
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const transcript = String(e.results[i][0]?.transcript || '');
        const lower = transcript.toLowerCase();
        const matched = aliases.find((a) => lower.includes(a));
        if (matched && e.results[i].isFinal) {
          const idx = lower.indexOf(matched);
          const remainder = transcript.slice(idx + matched.length).replace(/^[,\s]+/, '').trim();
          setView('jarvis');
          if (remainder) setJarvisInitialCmd(remainder);
        }
      }
    };
    rec.onerror = () => { /* avoid busy retry loop on denied permission */ };
    rec.onend = () => {
      if (!cancelled && wakeWordEnabled) {
        try { rec.start(); } catch { /* ignore */ }
      }
    };
    wakeRecRef.current = rec;
    try { rec.start(); } catch { /* ignore */ }
    return () => {
      cancelled = true;
      try { rec.stop(); } catch { /* ignore */ }
      wakeRecRef.current = null;
    };
  }, [user, wakeWordEnabled, wakeWordPhrase, jarvisMicBusy]);

  function stopGlobalScreenShare() {
    if (screenWatchTimerRef.current) {
      window.clearInterval(screenWatchTimerRef.current);
      screenWatchTimerRef.current = null;
    }
    setScreenAutoWatch(false);
    setScreenAutoReturn(false);
    setScreenGuideTarget(null);
    setScreenNextStep('');
    lastSpokenGuideRef.current = '';
    if (guideAudioRef.current) { guideAudioRef.current.pause(); guideAudioRef.current.currentTime = 0; }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
    try { (window as any).AuraAndroidBridge?.stopLiveScreenShare?.(); } catch {}
    setScreenStream(null);
    setScreenSharing(false);
  }

  async function speakGuideStep(rawText: string) {
    const clean = rawText.replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!clean || clean === lastSpokenGuideRef.current) return;
    lastSpokenGuideRef.current = clean;
    try {
      const r = await synthesizeTts({ text: clean, voiceId: profileRef.current.voice_name || 'en-IN-NeerjaNeural' });
      const url = URL.createObjectURL(r.blob);
      const a = guideAudioRef.current || new Audio();
      guideAudioRef.current = a;
      a.src = url;
      a.onended = () => URL.revokeObjectURL(url);
      await a.play();
    } catch {
      if ('speechSynthesis' in window) {
        speakWithBrowserVoice({ text: clean, lang: profileRef.current.preferred_language === 'hi' ? 'hi' : 'en' });
      }
    }
  }

  async function analyzeScreenFrame(dataUrl: string, source: 'provided_image' | 'desktop_agent', langOverride?: 'en' | 'hi' | 'hinglish') {
    setScreenBusy(true); setScreenError('');
    try {
      const lang = langOverride || (profileRef.current.preferred_language as any) || 'hinglish';
      const res = await api.jarvisAnalyzeScreen({
        consent: true,
        source,
        imageDataUrl: source === 'provided_image' ? dataUrl : undefined,
        question: screenQuestion,
        language: lang,
        autoAssist: screenAutoAssist,
        guideMode: screenGuideMode,
      });
      if (res.capturedPreview) setScreenPreview(res.capturedPreview);
      setScreenGuideTarget(res.guide?.target?.hasTarget ? res.guide.target : null);
      const stepTxt = res.guide?.nextStep || '';
      setScreenNextStep(stepTxt);
      const out = res.autoActionNote ? `${res.analysis || ''}\n\n> ⚡ ${res.autoActionNote}` : (res.analysis || '');
      setScreenAnalysis(out);
      if (out) setScreenWatchLog((prev) => [{ at: new Date().toLocaleTimeString(), text: out }, ...prev].slice(0, 10));
      if (screenSpeakGuide && (stepTxt || res.analysis)) {
        void speakGuideStep(stepTxt || res.analysis);
      }
    } catch (e: any) {
      setScreenError(e?.message || 'Screen analysis failed.');
    } finally {
      setScreenBusy(false);
    }
  }

  async function captureLiveScreenFrame(langOverride?: 'en' | 'hi' | 'hinglish') {
    if (screenBusyRef.current) return;
    const video = screenVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setScreenError('Live video frame not ready yet. Make sure a window/screen is selected.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(1280, video.videoWidth);
    canvas.height = Math.round(video.videoHeight * (canvas.width / video.videoWidth));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    setScreenPreview(dataUrl);
    await analyzeScreenFrame(dataUrl, 'provided_image', langOverride);
  }

  async function startGlobalScreenShare(enableAutoWatch = true, enableAutoReturn = false) {
    setScreenError('');
    const bridge = (window as any).AuraAndroidBridge;
    if (bridge?.startLiveScreenShare) {
      let lastAnalyzedAt = 0;
      (window as any).__onMobileScreenFrame = (dataUrl: string) => {
        setScreenSharing(true);
        if (enableAutoWatch) setScreenAutoWatch(true);
        if (enableAutoReturn) setScreenAutoReturn(true);
        const now = Date.now();
        if (now - lastAnalyzedAt >= 4500) {
          lastAnalyzedAt = now;
          void analyzeScreenFrame(dataUrl, 'provided_image');
        }
      };
      (window as any).__onMobileScreenShareDenied = () => {
        setScreenSharing(false);
        setScreenError('Mobile live screen share permission cancel kar di gayi.');
      };
      bridge.startLiveScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setScreenError('Mobile browser live screen share allow nahi karta — Live Mobile Screen Share ke liye JARVIS Android Companion App (APK) use karein.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 5, max: 10 } },
        audio: false,
      });
      screenStreamRef.current = stream;
      setScreenStream(stream);
      if (screenVideoRef.current) {
        screenVideoRef.current.srcObject = stream;
        await screenVideoRef.current.play().catch(() => {});
      }
      const [track] = stream.getVideoTracks();
      if (track) track.onended = () => stopGlobalScreenShare();
      setScreenSharing(true);
      if (enableAutoWatch) setScreenAutoWatch(true);
      if (enableAutoReturn) setScreenAutoReturn(true);
      setTimeout(() => { void captureLiveScreenFrame(); }, 600);
    } catch (e: any) {
      setScreenError(e?.message || 'Screen share permission was cancelled or blocked by browser.');
    }
  }

  // Auto-Return to JARVIS + Activity Logging whenever user opens another tab/app while Auto-Return is ON
  useEffect(() => {
    if (!screenSharing || !screenAutoReturn) return;
    let timer: number | null = null;
    const bringBack = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        if (!document.hidden && document.hasFocus()) return;
        const winRes = await api.jarvisDesktopWindows().catch(() => null);
        const titles = (winRes?.windows || []).slice(0, 4).map((w: any) => w.title).filter(Boolean).join(' · ');
        setScreenWatchLog((prev) => [
          { at: new Date().toLocaleTimeString(), text: `Tab/Window switch detected — returning to JARVIS.${titles ? ` Active windows: ${titles}` : ''}` },
          ...prev,
        ].slice(0, 10));
        await api.jarvisFocusSelf().catch(() => {});
        try { window.focus(); } catch { /* ignore */ }
      }, 1500);
    };
    const onVis = () => { if (document.hidden) bringBack(); };
    const onBlur = () => { bringBack(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    return () => {
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
    };
  }, [screenSharing, screenAutoReturn]);

  useEffect(() => {
    if (screenWatchTimerRef.current) {
      window.clearInterval(screenWatchTimerRef.current);
      screenWatchTimerRef.current = null;
    }
    if (!screenSharing || !screenAutoWatch) return;
    screenWatchTimerRef.current = window.setInterval(() => {
      void captureLiveScreenFrame();
    }, screenWatchSec * 1000);
    return () => {
      if (screenWatchTimerRef.current) { window.clearInterval(screenWatchTimerRef.current); screenWatchTimerRef.current = null; }
    };
  }, [screenSharing, screenAutoWatch, screenWatchSec, screenQuestion, screenAutoAssist, screenGuideMode, screenSpeakGuide]);

  const activeModel = models.find((m) => m.id === selectedModelId);

  async function loadConversations(q = searchQ, saved = savedOnly) {
    try {
      const r = await api.conversations(q, saved);
      setConversations(r.conversations);
    } catch { /* ignore */ }
  }

  async function openConversation(id: string) {
    const r = await api.getConversation(id);
    setActiveConvId(id);
    setMessages(r.messages);
    if (r.conversation?.personality_id) setSelectedPersonality(r.conversation.personality_id);
    setSummaryBanner(r.conversation?.summary || '');
    setShareBanner('');
    setView('chat');
    setSidebarOpen(false);
  }

  function newChat() {
    setActiveConvId(null);
    setMessages([]);
    setPendingFiles([]);
    setShareBanner('');
    setSummaryBanner('');
    setView('chat');
    setSidebarOpen(false);
  }

  async function sendMessage(textOverride?: string, convOverride?: string | null) {
    const text = (textOverride ?? input).trim();
    if (!text || streaming) return;
    if (!textOverride) setInput('');

    const attachmentIds = pendingFiles.map((f) => f.id);
    const tempUserId = `tmp_u_${Date.now()}`;
    const tempAsstId = `tmp_a_${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      { id: tempUserId, role: 'user', content: text },
      { id: tempAsstId, role: 'assistant', content: '', metadata: { citations: [] } },
    ]);
    setPendingFiles([]);
    setStreaming(true);
    setStatusLabel('Connecting...');

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let streamedAssistantText = '';
    const targetConv = convOverride !== undefined ? convOverride : activeConvId;

    await streamChat(
      {
        conversationId: targetConv || undefined,
        content: text,
        providerId: activeModel?.provider_id,
        modelName: activeModel?.model_name,
        personalityId: selectedPersonality,
        webSearch,
        attachmentIds,
      },
      {
        onMeta: (d) => {
          if (d.conversationId && !targetConv) setActiveConvId(d.conversationId);
          setMessages((prev) => prev.map((m) => (m.id === tempUserId ? { ...m, id: d.userMessageId } : m)));
        },
        onStatus: (label) => setStatusLabel(label),
        onCitations: (citations) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === tempAsstId ? { ...m, metadata: { ...m.metadata, citations } } : m))
          );
        },
        onToken: (token) => {
          streamedAssistantText += token;
          setStatusLabel('');
          setMessages((prev) =>
            prev.map((m) => (m.id === tempAsstId ? { ...m, content: m.content + token } : m))
          );
        },
        onDone: (d) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempAsstId
                ? { ...m, id: d.messageId, metadata: { citations: d.citations, provider: d.provider, model: d.model, latencyMs: d.latencyMs } }
                : m
            )
          );
          loadConversations();
          if (profileRef.current.voice_enabled !== 0 && profileRef.current.voice_auto_play && streamedAssistantText.trim()) {
            void speakText(streamedAssistantText);
          }
        },
        onError: (err) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === tempAsstId ? { ...m, content: `⚠️ ${err}` } : m))
          );
        },
      },
      ctrl.signal
    );

    setStreaming(false);
    setStatusLabel('');
    abortRef.current = null;
  }

  async function saveEditAndResend(msgId: string) {
    if (!editingText.trim() || !activeConvId) return;
    await api.editMessage(msgId, editingText.trim(), true);
    setEditingMsgId(null);
    const refreshed = await api.getConversation(activeConvId);
    // Keep prior messages before the edited message, then re-send edited prompt cleanly
    setMessages(refreshed.messages.slice(0, -1));
    await sendMessage(editingText.trim(), activeConvId);
  }

  function handleVoiceInput() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { alert('Voice input requires Chrome or Edge.'); return; }
    const rec = new SR();
    rec.lang = profile.preferred_language === 'hi' ? 'hi-IN' : 'en-IN';
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    rec.onresult = (e: any) => {
      const t = e.results?.[0]?.[0]?.transcript;
      if (t) setInput((prev) => (prev ? `${prev} ${t}` : t));
    };
    rec.start();
  }

  function stopAudio() {
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }
    setActiveAudio(null);
    setAudioLoading(false);
    setAudioNotice('');
  }

  async function speakText(text: string) {
    if (profileRef.current.voice_enabled === 0) return;
    stopAudio();
    setAudioLoading(true);
    setAudioNotice('');
    const ctrl = new AbortController();
    ttsAbortRef.current = ctrl;
    try {
      const res = await synthesizeTts({ text, voiceId: profileRef.current.voice_name || undefined }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const url = URL.createObjectURL(res.blob);
      activeUrlRef.current = url;
      setActiveAudio({ url, label: text.replace(/[#*`]/g, '').slice(0, 60), provider: res.provider || 'elevenlabs', modelId: res.modelId });
    } catch (err: any) {
      if (ctrl.signal.aborted) return;
      setAudioNotice(`Fallback to browser voice (${err?.message || 'ElevenLabs unavailable'})`);
      if ('speechSynthesis' in window) {
        speakWithBrowserVoice({
          text: text.replace(/[#*`]/g, '').slice(0, 1200),
          lang: (profileRef.current.preferred_language === 'hi' ? 'hi' : 'en'),
        });
      }
    } finally {
      if (!ctrl.signal.aborted) setAudioLoading(false);
    }
  }

  if (!authReady) {
    return (
      <div className="relative min-h-[100dvh] w-full overflow-hidden bg-[#050811] text-white flex flex-col items-center justify-center px-6">
        {/* Ambient animated liquid-glass glow */}
        <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 sm:w-96 sm:h-96 rounded-full bg-cyan-500/20 blur-3xl animate-pulse" />
        <div className="pointer-events-none absolute -bottom-24 left-1/2 -translate-x-1/2 w-72 h-72 sm:w-96 sm:h-96 rounded-full bg-indigo-500/20 blur-3xl animate-pulse" />

        {/* Orbital HUD Core */}
        <div className="relative w-28 h-28 sm:w-32 sm:h-32 flex items-center justify-center mb-6">
          <div className="absolute inset-0 rounded-full border-2 border-cyan-400/25 border-t-cyan-400 border-r-indigo-400 animate-spin" style={{ animationDuration: '2.2s' }} />
          <div className="absolute inset-2.5 rounded-full border border-indigo-400/30 border-b-cyan-300 animate-spin" style={{ animationDirection: 'reverse', animationDuration: '3.4s' }} />
          <div className="absolute inset-5 rounded-full bg-gradient-to-br from-cyan-500/25 to-indigo-500/25 backdrop-blur-xl border border-white/15 shadow-[0_0_35px_rgba(34,211,238,0.35)] flex items-center justify-center animate-pulse">
            <Cpu className="w-8 h-8 sm:w-9 sm:h-9 text-cyan-300" />
          </div>
        </div>

        {/* Title & Animated Dots */}
        <div className="relative z-10 text-center space-y-2.5">
          <div className="text-lg sm:text-xl font-extrabold tracking-widest bg-gradient-to-r from-cyan-300 via-white to-indigo-300 bg-clip-text text-transparent">
            AURA AI · J.A.R.V.I.S.
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.05] backdrop-blur-md px-4 py-1.5 text-xs text-cyan-200/90">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
            <span>Initializing Neural Core</span>
            <span className="flex gap-1 ml-1">
              <span className="w-1 h-1 rounded-full bg-cyan-300 animate-bounce" style={{ animationDelay: '0ms' }} />
              <span className="w-1 h-1 rounded-full bg-cyan-300 animate-bounce" style={{ animationDelay: '150ms' }} />
              <span className="w-1 h-1 rounded-full bg-cyan-300 animate-bounce" style={{ animationDelay: '300ms' }} />
            </span>
          </div>
        </div>
      </div>
    );
  }
  if (!user) return (
    <AuthView
        onAuth={(u, isSA) => {
          setUser(u);
          try { localStorage.setItem('aura_cached_user', JSON.stringify(u)); } catch {}
          setSuperAdminPortal(Boolean(isSA));
        }}
    />
  );

  // Separate dedicated Super Admin Control Center (never mixed into normal user dashboard!)
  if (superAdminPortal) {
    if (user.role !== 'superadmin' && user.role !== 'admin') {
      return (
        <AuthView
          forceSuperAdmin
          onBackToUser={() => {
            setSuperAdminPortal(false);
            if (typeof window !== 'undefined') {
              window.history.replaceState(null, '', '/');
            }
          }}
          onAuth={(u, isSA) => {
            setUser(u);
            setSuperAdminPortal(Boolean(isSA));
          }}
        />
      );
    }
    return (
      <div className="min-h-screen flex flex-col bg-zinc-950 text-zinc-100">
        <header className="h-14 shrink-0 flex items-center justify-between px-4 md:px-6 border-b border-zinc-800 bg-zinc-950/90">
          <div className="flex items-center gap-2.5">
            <Shield className="w-5 h-5 text-cyan-400" />
            <span className="font-bold text-sm tracking-tight">JARVIS Super Admin Control Center</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setSuperAdminPortal(false);
                if (typeof window !== 'undefined') window.history.replaceState(null, '', '/');
              }}
              className="rounded-xl border border-zinc-700 hover:bg-zinc-800 px-3 py-1.5 text-xs"
            >
              Open User Dashboard
            </button>
            <button
              onClick={async () => {
                await api.logout();
                setUser(null);
                setSuperAdminPortal(false);
                if (typeof window !== 'undefined') window.history.replaceState(null, '', '/');
              }}
              className="rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 px-3 py-1.5 text-xs"
            >
              Sign Out
            </button>
          </div>
        </header>
        <AdminView />
      </div>
    );
  }

  const dark = theme === 'dark';
  const navBtn = (target: AppView, label: string, Icon: any) => (
    <button
      onClick={() => { setView(target); setSidebarOpen(false); }}
      className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-medium transition ${
        view === target
          ? dark ? 'bg-zinc-800 text-white' : 'bg-zinc-200 text-zinc-900'
          : dark ? 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100' : 'text-zinc-600 hover:bg-zinc-200/70'
      }`}
    >
      <Icon className="w-4 h-4 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );

  return (
    <div className={`h-[100dvh] w-screen flex overflow-hidden ${dark ? 'bg-zinc-950 text-zinc-100' : 'bg-white text-zinc-900'}`}>
      {sidebarOpen && <div onClick={() => setSidebarOpen(false)} className="fixed inset-0 bg-black/50 z-30 md:hidden" />}

      {/* Sidebar */}
      <aside className={`fixed md:static inset-y-0 left-0 z-40 w-64 shrink-0 flex flex-col border-r transition-transform md:translate-x-0 ${
        sidebarOpen ? 'translate-x-0' : '-translate-x-full'
      } ${dark ? 'bg-zinc-950 border-zinc-800/80' : 'bg-zinc-50 border-zinc-200'}`}>
        <div className="p-3.5 flex items-center justify-between border-b border-zinc-800/40">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400 to-indigo-500 flex items-center justify-center text-zinc-950">
              <Sparkles className="w-4 h-4" />
            </div>
            <span className="font-bold tracking-tight">AURA AI</span>
          </div>
          <button onClick={() => setSidebarOpen(false)} className="md:hidden p-1 text-zinc-400"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-3 space-y-2">
          <button onClick={newChat} className="w-full flex items-center justify-center gap-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold py-2 text-xs transition">
            <Plus className="w-4 h-4" /> New Chat
          </button>
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-zinc-500" />
            <input
              value={searchQ}
              onChange={(e) => { setSearchQ(e.target.value); loadConversations(e.target.value); }}
              placeholder="Search chats..."
              className={`w-full rounded-xl pl-8 pr-3 py-1.5 text-xs outline-none border ${dark ? 'bg-zinc-900 border-zinc-800 focus:border-cyan-500' : 'bg-white border-zinc-300'}`}
            />
          </div>
        </div>

        <div className="flex-1 px-2 space-y-0.5 overflow-y-auto">
          <button
            onClick={() => { setView('jarvis'); setSidebarOpen(false); }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 mb-1 rounded-xl text-xs font-bold tracking-wide border transition ${
              view === 'jarvis'
                ? 'border-cyan-400/70 bg-gradient-to-r from-cyan-500/25 to-indigo-500/25 text-cyan-200 shadow-[0_0_20px_rgba(6,182,212,0.2)]'
                : 'border-cyan-500/30 bg-cyan-500/5 text-cyan-300 hover:bg-cyan-500/15'
            }`}
          >
            <Cpu className="w-4 h-4 shrink-0" />
            <span className="truncate">JARVIS Mode</span>
            {wakeWordEnabled && <span className="ml-auto w-2 h-2 rounded-full bg-emerald-400 animate-pulse" title="Wake word active" />}
          </button>
          {navBtn('chat', 'Chats', MessageSquare)}
          {navBtn('voice', 'Voice Assistant', Radio)}
          {navBtn('coding', 'Coding Assistant', Code2)}
          {navBtn('images', 'Image Studio', ImageIcon)}
          {navBtn('video_studio', 'Creative Studio · Video AI', Film)}
          {navBtn('library', 'Document Library', FolderOpen)}
          {navBtn('research', 'Web Research', Globe)}
          {navBtn('data', 'Data Analysis', BarChart3)}
          {navBtn('personal', 'Personal Assistant', CalendarCheck)}
          {navBtn('education', 'Education Studio', GraduationCap)}
          {navBtn('agents', 'AI Agents', Play)}
          {navBtn('projects', 'Projects', FolderPlus)}
          {navBtn('memory', 'Memory', Brain)}
          {navBtn('profile', 'Profile', UserIcon)}
          {navBtn('settings', 'Settings', Settings)}
          {navBtn('history', 'History', History)}
        </div>

        <div className={`p-3 border-t flex items-center justify-between gap-2 ${dark ? 'border-zinc-800/80' : 'border-zinc-200'}`}>
          <button onClick={() => { setView('profile'); setSidebarOpen(false); }} className="min-w-0 text-left hover:opacity-80 transition" title="Open Profile">
            <div className="text-xs font-semibold truncate">{user.display_name}</div>
            <div className="text-[10px] font-mono uppercase text-zinc-500">{user.plan} · Personal</div>
          </button>
          <div className="flex items-center gap-1">
            <button onClick={() => setTheme(dark ? 'light' : 'dark')} className="p-1.5 rounded-lg hover:bg-zinc-800/40" title="Toggle theme">
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button onClick={async () => { await api.logout(); setUser(null); }} className="p-1.5 rounded-lg hover:bg-zinc-800/40 text-red-400" title="Sign out">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0 w-full max-w-full h-full overflow-x-hidden">
        <header className={`h-14 shrink-0 flex items-center justify-between gap-2 px-4 border-b ${dark ? 'border-zinc-800/80 bg-zinc-950/80' : 'border-zinc-200 bg-white/80'} backdrop-blur`}>
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-x-auto no-scrollbar">
            <button onClick={() => setSidebarOpen(true)} className="md:hidden shrink-0 p-1.5 rounded-lg hover:bg-zinc-800/30"><Menu className="w-5 h-5" /></button>
            <select
              value={selectedModelId}
              onChange={(e) => setSelectedModelId(e.target.value)}
              className={`rounded-xl px-2 sm:px-2.5 py-1.5 text-xs font-medium border outline-none max-w-[130px] sm:max-w-[210px] truncate shrink ${dark ? 'bg-zinc-900 border-zinc-800' : 'bg-zinc-100 border-zinc-300'}`}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.display_name}{m.configured ? '' : ' (key needed)'}
                </option>
              ))}
            </select>
            <button
              onClick={() => setView(view === 'jarvis' ? 'chat' : 'jarvis')}
              className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-xl px-2.5 sm:px-3 py-1.5 text-xs font-bold border transition ${
                view === 'jarvis'
                  ? 'border-cyan-400 bg-cyan-400 text-zinc-950'
                  : dark ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20' : 'border-cyan-600/40 bg-cyan-50 text-cyan-700'
              }`}
              title="Activate or exit JARVIS Mode"
            >
              <Cpu className="w-3.5 h-3.5" /> JARVIS
            </button>
            {installPrompt && (
              <button
                onClick={async () => {
                  try {
                    await installPrompt.prompt();
                    await installPrompt.userChoice;
                    setInstallPrompt(null);
                  } catch { /* ignore */ }
                }}
                className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-xl px-2 sm:px-2.5 py-1.5 text-xs font-semibold border border-emerald-400/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition"
                title="Download / Install JARVIS App on Mobile or PC"
              >
                <Download className="w-3.5 h-3.5" /> <span className="sm:hidden">Install</span><span className="hidden sm:inline">Install App</span>
              </button>
            )}
            {view === 'chat' && personalities.length > 0 && (
              <select
                value={selectedPersonality}
                onChange={async (e) => {
                  const val = e.target.value;
                  setSelectedPersonality(val);
                  if (activeConvId) await api.updateConversation(activeConvId, { personality_id: val });
                }}
                className={`hidden sm:block rounded-xl px-2.5 py-1.5 text-xs border outline-none ${dark ? 'bg-zinc-900 border-zinc-800 text-cyan-300' : 'bg-zinc-100 border-zinc-300'}`}
                title="AI Personality"
              >
                {personalities.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
          </div>
          {view === 'chat' && activeConvId && (
            <div className="flex items-center gap-3 text-xs shrink-0">
              <button
                onClick={async () => {
                  try {
                    const r = await api.summarizeConversation(activeConvId);
                    setSummaryBanner(r.summary);
                  } catch (e: any) { alert(e.message); }
                }}
                className="hidden sm:inline-flex items-center gap-1 text-zinc-400 hover:text-cyan-400"
              >
                <FileText className="w-3.5 h-3.5" /> Summary
              </button>
              <button
                onClick={async () => {
                  const r = await api.shareConversation(activeConvId);
                  const full = `${window.location.origin}${r.sharePath}`;
                  navigator.clipboard.writeText(full).catch(() => {});
                  setShareBanner(full);
                }}
                className="inline-flex items-center gap-1 text-zinc-400 hover:text-cyan-400"
              >
                <Share2 className="w-3.5 h-3.5" /> Share
              </button>
              <a href={`/api/chat/conversations/${activeConvId}/export`} className="inline-flex items-center gap-1 text-zinc-400 hover:text-cyan-400">
                <Download className="w-3.5 h-3.5" /> .md
              </a>
            </div>
          )}
        </header>

        {/* Global Urgent WhatsApp Ring Banner (Laptop & Mobile) */}
        {urgentAlerts.length > 0 && (
          <div className="mx-4 mt-2 rounded-2xl border border-red-500/60 bg-red-500/15 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-lg animate-pulse">
            <div className="min-w-0">
              <span className="font-bold text-red-300">🚨 URGENT WHATSAPP: {urgentAlerts[0].sender_name || urgentAlerts[0].sender_phone}</span>
              <span className="ml-2 text-red-100 truncate">{urgentAlerts[0].message}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={async () => {
                  const r = await api.jarvisWhatsappAckUrgent(urgentAlerts[0].id).catch(() => ({ alerts: [] }));
                  setUrgentAlerts(r.alerts || []);
                }}
                className="rounded-lg bg-red-500 hover:bg-red-400 text-white font-semibold px-3 py-1"
              >
                Stop Ring
              </button>
            </div>
          </div>
        )}

        {view === 'jarvis' && (
          <JarvisDashboard
            userName={user.display_name}
            providerId={activeModel?.provider_id}
            modelName={activeModel?.model_name}
            initialCommand={jarvisInitialCmd}
            onConsumeInitialCommand={() => setJarvisInitialCmd('')}
            globalWakeEnabled={wakeWordEnabled}
            onGlobalWakeChange={(enabled, phrase) => {
              setWakeWordEnabled(enabled);
              setWakeWordPhrase(phrase);
            }}
            onNavigate={setView}
            onPlayMedia={(m) => {
              const list = m.playlist && m.playlist.length > 0 ? m.playlist : [m];
              setBgPlaylist(list);
              setBgIndex(0);
              setBgMedia(m);
              setShowBgVideo(Boolean(m.showVideo));
              if (!m.showVideo) {
                try { (window as any).AuraAndroidBridge?.playBackgroundMedia?.(m.embedUrl, m.title, m.channel); } catch {}
              }
            }}
            onStopMedia={() => {
              setBgMedia(null);
              setBgPlaylist([]);
              setBgIndex(0);
              setShowPlaylist(false);
              setShowBgVideo(false);
              try { (window as any).AuraAndroidBridge?.stopBackgroundMedia?.(); } catch {}
            }}
            onMediaControl={(ctrl) => {
              if (ctrl.type === 'next') playTrackAtIndex(bgIndex + 1);
              else if (ctrl.type === 'prev') playTrackAtIndex(bgIndex - 1);
              else if (ctrl.type === 'playlist') setShowPlaylist(true);
              else if (ctrl.type === 'select' && typeof ctrl.index === 'number') playTrackAtIndex(ctrl.index);
            }}
            onListeningChange={setJarvisMicBusy}
            screenCtrl={{
              sharing: screenSharing,
              autoWatch: screenAutoWatch,
              setAutoWatch: setScreenAutoWatch,
              autoAssist: screenAutoAssist,
              setAutoAssist: setScreenAutoAssist,
              autoReturn: screenAutoReturn,
              setAutoReturn: setScreenAutoReturn,
              guideMode: screenGuideMode,
              setGuideMode: setScreenGuideMode,
              speakGuide: screenSpeakGuide,
              setSpeakGuide: setScreenSpeakGuide,
              guideTarget: screenGuideTarget,
              nextStep: screenNextStep,
              watchSec: screenWatchSec,
              setWatchSec: setScreenWatchSec,
              question: screenQuestion,
              setQuestion: setScreenQuestion,
              preview: screenPreview,
              setPreview: setScreenPreview,
              analysis: screenAnalysis,
              watchLog: screenWatchLog,
              error: screenError,
              busy: screenBusy,
              stream: screenStream,
              startLiveShare: (autoReturn?: boolean) => startGlobalScreenShare(true, Boolean(autoReturn)),
              stopScreenShare: stopGlobalScreenShare,
              captureLiveFrameAndAnalyze: (lang) => captureLiveScreenFrame(lang),
              analyzeImage: (dataUrl, src, lang) => analyzeScreenFrame(dataUrl, src, lang),
            }}
          />
        )}
        {view === 'voice' && <VoiceAssistantView profile={profile} modelId={activeModel?.id} providerId={activeModel?.provider_id} modelName={activeModel?.model_name} />}
        {view === 'coding' && <CodingView providerId={activeModel?.provider_id} modelName={activeModel?.model_name} />}
        {view === 'images' && <ImagesPanel />}
        {view === 'library' && <LibraryPanel />}
        {view === 'research' && <ResearchView providerId={activeModel?.provider_id} modelName={activeModel?.model_name} />}
        {view === 'data' && <DataAnalystView providerId={activeModel?.provider_id} modelName={activeModel?.model_name} />}
        {view === 'personal' && <PersonalAssistantView providerId={activeModel?.provider_id} modelName={activeModel?.model_name} />}
        {view === 'education' && <EducationView providerId={activeModel?.provider_id} modelName={activeModel?.model_name} />}
        {view === 'agents' && <AgentsPanel />}
        {view === 'projects' && <ProjectsPanel />}
        {view === 'memory' && <MemoryPanel />}
        {view === 'history' && (
          <div className="flex-1 overflow-y-auto p-6">
            <div className="max-w-4xl mx-auto space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold flex items-center gap-2">
                    <History className="w-5 h-5 text-cyan-400" /> Chat History
                  </h2>
                  <p className="text-xs text-zinc-400">Aapki saari recent aur saved chats yahan safe hain.</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => { setSavedOnly(false); loadConversations(searchQ, false); }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium border transition ${!savedOnly ? 'border-cyan-400 bg-cyan-500/15 text-cyan-300' : dark ? 'border-zinc-800 text-zinc-400' : 'border-zinc-300 text-zinc-600'}`}
                  >
                    All Chats
                  </button>
                  <button
                    onClick={() => { setSavedOnly(true); loadConversations(searchQ, true); }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium border transition ${savedOnly ? 'border-cyan-400 bg-cyan-500/15 text-cyan-300' : dark ? 'border-zinc-800 text-zinc-400' : 'border-zinc-300 text-zinc-600'}`}
                  >
                    Saved
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-zinc-500" />
                <input
                  value={searchQ}
                  onChange={(e) => { setSearchQ(e.target.value); loadConversations(e.target.value, savedOnly); }}
                  placeholder="Search chat history..."
                  className={`w-full rounded-2xl pl-10 pr-4 py-2 text-xs outline-none border ${dark ? 'bg-zinc-900 border-zinc-800 focus:border-cyan-500' : 'bg-white border-zinc-300'}`}
                />
              </div>

              {conversations.length === 0 ? (
                <div className={`rounded-2xl border p-8 text-center text-xs ${dark ? 'border-zinc-800 bg-zinc-900/50 text-zinc-400' : 'border-zinc-200 bg-zinc-50 text-zinc-500'}`}>
                  {savedOnly ? 'Abhi koi saved chat nahi hai.' : 'Abhi koi chat history nahi hai.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {conversations.map((c) => (
                    <div
                      key={c.id}
                      className={`group flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition ${
                        activeConvId === c.id
                          ? 'border-cyan-500/50 bg-cyan-500/10'
                          : dark ? 'border-zinc-800/80 bg-zinc-900/60 hover:border-cyan-500/35' : 'border-zinc-200 bg-zinc-50 hover:border-cyan-500'
                      }`}
                    >
                      <button onClick={() => openConversation(c.id)} className="flex-1 min-w-0 text-left">
                        <div className="text-sm font-semibold truncate">{c.title}</div>
                        <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                          {c.personality_id || 'general'} · {c.updated_at?.slice(0, 16).replace('T', ' ') || ''}
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={async () => {
                            const t = window.prompt('Rename conversation:', c.title);
                            if (t && t.trim()) { await api.updateConversation(c.id, { title: t.trim() }); loadConversations(); }
                          }}
                          title="Rename"
                          className="p-1.5 rounded-lg hover:bg-zinc-800/60 text-zinc-400 hover:text-cyan-400"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={async () => { await api.updateConversation(c.id, { is_saved: !c.is_saved }); loadConversations(); }}
                          title="Save"
                          className="p-1.5 rounded-lg hover:bg-zinc-800/60 text-zinc-400 hover:text-cyan-400"
                        >
                          <Bookmark className={`w-3.5 h-3.5 ${c.is_saved ? 'fill-cyan-400 text-cyan-400' : ''}`} />
                        </button>
                        <button
                          onClick={async () => { await api.deleteConversation(c.id); if (activeConvId === c.id) newChat(); loadConversations(); }}
                          title="Delete"
                          className="p-1.5 rounded-lg hover:bg-zinc-800/60 text-zinc-400 hover:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        {view === 'video_studio' && <VideoEditorStudio />}
        {view === 'admin' && <AdminView />}
        {view === 'profile' && (
          <ProfileView
            user={user}
            profile={profile}
            onUpdated={(u, p) => {
              setUser(u);
              setProfile(p);
            }}
            onOpenMemory={() => setView('memory')}
            onOpenSettings={() => setView('settings')}
          />
        )}
        {view === 'settings' && (
          <SettingsPanel
            user={user}
            profile={profile}
            personalities={personalities}
            onUpdated={(u, p) => {
              setUser(u);
              setProfile(p);
              if (p.theme) setTheme(p.theme);
              if (p.default_personality) setSelectedPersonality(p.default_personality);
            }}
          />
        )}

        {view === 'chat' && (
          <>
            <div className="flex-1 overflow-y-auto px-4 md:px-6 py-6">
              <div className="max-w-3xl mx-auto space-y-5">
                {shareBanner && (
                  <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2 text-xs flex items-center justify-between gap-2">
                    <span className="truncate">Read-only share API link copied: <span className="font-mono text-cyan-300">{shareBanner}</span></span>
                    <button onClick={async () => { if (activeConvId) await api.revokeShare(activeConvId); setShareBanner(''); }} className="text-red-400 shrink-0">Revoke</button>
                  </div>
                )}
                {summaryBanner && (
                  <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2.5 text-xs">
                    <div className="font-semibold text-indigo-300 mb-1">Conversation Summary</div>
                    <MarkdownBlock content={summaryBanner} />
                  </div>
                )}

                {messages.length === 0 && (
                  <div className="py-14 text-center space-y-6">
                    <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-cyan-400 to-indigo-500 flex items-center justify-center text-zinc-950 shadow-lg shadow-cyan-500/20">
                      <Sparkles className="w-7 h-7" />
                    </div>
                    <div>
                      <h2 className="text-2xl font-bold tracking-tight">How can I help you today, {user.display_name.split(' ')[0]}?</h2>
                      <p className="text-sm text-zinc-400 mt-1">Chat, code, analyze CSV data, research the live web, learn, manage tasks, or run multi-step agents.</p>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2.5 text-left">
                      {SUGGESTED_PROMPTS.map((p) => (
                        <button
                          key={p}
                          onClick={() => sendMessage(p)}
                          className={`rounded-2xl border p-3.5 text-xs font-medium transition ${dark ? 'border-zinc-800 bg-zinc-900/60 hover:border-cyan-500/40' : 'border-zinc-200 bg-zinc-50 hover:border-cyan-500'}`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m) => (
                  <div key={m.id} className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    {m.role !== 'user' && (
                      <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400/20 to-indigo-500/30 border border-cyan-500/40 flex items-center justify-center text-cyan-300 shrink-0 mt-0.5">
                        <Sparkles className="w-4 h-4" />
                      </div>
                    )}
                    <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                      m.role === 'user'
                        ? 'bg-cyan-500/15 border border-cyan-500/30'
                        : dark ? 'bg-zinc-900/70 border border-zinc-800/80' : 'bg-zinc-100 border border-zinc-200'
                    }`}>
                      {editingMsgId === m.id ? (
                        <div className="space-y-2 min-w-[260px]">
                          <textarea value={editingText} onChange={(e) => setEditingText(e.target.value)} rows={3} className="w-full rounded-lg bg-zinc-950 border border-zinc-700 p-2 text-xs" />
                          <div className="flex gap-2 justify-end">
                            <button onClick={() => setEditingMsgId(null)} className="text-xs text-zinc-400">Cancel</button>
                            <button onClick={() => saveEditAndResend(m.id)} className="text-xs rounded-lg bg-cyan-400 text-zinc-950 font-semibold px-3 py-1">Save &amp; Resend</button>
                          </div>
                        </div>
                      ) : (
                        <MarkdownBlock content={m.content || (streaming ? '▍' : '')} />
                      )}

                      {m.metadata?.citations && m.metadata.citations.length > 0 && (
                        <div className="mt-3 pt-2.5 border-t border-zinc-700/40 flex flex-wrap gap-1.5">
                          {m.metadata.citations.map((c, i) => (
                            <a key={c.url} href={c.url} target="_blank" rel="noopener noreferrer" className="text-[11px] px-2 py-0.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 truncate max-w-[220px]">
                              [{i + 1}] {c.title}
                            </a>
                          ))}
                        </div>
                      )}

                      {m.role === 'user' && !m.id.startsWith('tmp_') && !streaming && editingMsgId !== m.id && (
                        <div className="mt-1.5 flex justify-end">
                          <button onClick={() => { setEditingMsgId(m.id); setEditingText(m.content); }} className="text-[10px] text-zinc-500 hover:text-cyan-400 inline-flex items-center gap-1">
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                        </div>
                      )}

                      {m.role === 'assistant' && m.content && !streaming && (
                        <div className="mt-2.5 flex items-center gap-2 text-zinc-500">
                          <button onClick={() => navigator.clipboard.writeText(m.content)} title="Copy" className="hover:text-cyan-400"><Copy className="w-3.5 h-3.5" /></button>
                          <button onClick={() => speakText(m.content)} title="Read aloud" className="hover:text-cyan-400"><Volume2 className="w-3.5 h-3.5" /></button>
                          <button onClick={() => api.feedback(m.id, 'like')} title="Like" className="hover:text-emerald-400"><ThumbsUp className="w-3.5 h-3.5" /></button>
                          <button onClick={() => api.feedback(m.id, 'dislike')} title="Dislike" className="hover:text-red-400"><ThumbsDown className="w-3.5 h-3.5" /></button>
                          <button onClick={() => { const prevUser = [...messages].reverse().find((x) => x.role === 'user'); if (prevUser) sendMessage(prevUser.content); }} title="Regenerate" className="hover:text-cyan-400">
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          {m.metadata?.model && (
                            <span className="ml-auto text-[10px] font-mono">{m.metadata.provider}/{m.metadata.model} · {m.metadata.latencyMs}ms</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {statusLabel && <div className="text-xs font-mono text-cyan-400 pl-11">{statusLabel}</div>}
                <div ref={bottomRef} />
              </div>
            </div>

            <AudioPlayerBar audio={activeAudio} loading={audioLoading} notice={audioNotice} dark={dark} onStop={stopAudio} />

            {/* Composer */}
            <div className={`p-3 md:p-4 border-t ${dark ? 'border-zinc-800/80 bg-zinc-950' : 'border-zinc-200 bg-white'}`}>
              <div className="max-w-3xl mx-auto space-y-2">
                {pendingFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {pendingFiles.map((f) => (
                      <span key={f.id} className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-zinc-800 text-zinc-200">
                        {f.original_name}
                        <button onClick={() => setPendingFiles((p) => p.filter((x) => x.id !== f.id))}><X className="w-3 h-3" /></button>
                      </span>
                    ))}
                  </div>
                )}
                <div className={`flex items-end gap-2 rounded-2xl border p-2 ${dark ? 'bg-zinc-900 border-zinc-800 focus-within:border-cyan-500/60' : 'bg-zinc-100 border-zinc-300'}`}>
                  <label className="p-2 rounded-xl hover:bg-zinc-800/40 cursor-pointer text-zinc-400" title="Attach file">
                    <Paperclip className="w-4 h-4" />
                    <input
                      type="file"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          const r = await api.uploadFile(file);
                          setPendingFiles((p) => [...p, r.file]);
                        } catch (err: any) { alert(err.message); }
                      }}
                    />
                  </label>
                  <button onClick={() => setWebSearch((w) => !w)} title="Toggle live web search" className={`p-2 rounded-xl transition ${webSearch ? 'bg-cyan-500/20 text-cyan-300' : 'text-zinc-400 hover:bg-zinc-800/40'}`}>
                    <Globe className="w-4 h-4" />
                  </button>
                  <button onClick={handleVoiceInput} title="Voice input" className={`p-2 rounded-xl transition ${listening ? 'bg-emerald-500/20 text-emerald-400' : 'text-zinc-400 hover:bg-zinc-800/40'}`}>
                    <Mic className="w-4 h-4" />
                  </button>
                  <textarea
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
                    placeholder={webSearch ? 'Web search...' : 'Message AURA AI...'}
                    className="flex-1 min-w-0 resize-none bg-transparent outline-none text-sm leading-snug py-2 min-h-[38px] max-h-36"
                  />
                  {streaming ? (
                    <button onClick={() => abortRef.current?.abort()} className="p-2 rounded-xl bg-red-500 text-white" title="Stop generation">
                      <Square className="w-4 h-4" />
                    </button>
                  ) : (
                    <button onClick={() => sendMessage()} className="p-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950" title="Send">
                      <Send className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </>
        )}

        {/* Global Persistent Screen Share Video Element & Floating Pill (NEVER stops on tab/page switch!) */}
        <video
          ref={screenVideoRef}
          autoPlay
          playsInline
          muted
          className="pointer-events-none fixed bottom-0 left-0 w-[160px] h-[90px] opacity-[0.01] -z-10"
        />
        {screenSharing && (
          <div className="fixed bottom-4 left-4 md:left-72 z-40 max-w-md rounded-2xl border border-emerald-500/40 bg-[#0b131e]/95 backdrop-blur-xl px-3.5 py-2 text-xs shadow-2xl space-y-1">
            <div className="flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <Eye className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span className="font-semibold text-emerald-200">
                Screen Live{screenAutoWatch ? ` (${screenWatchSec}s)` : ''}
              </span>
              <button
                onClick={() => setView('jarvis')}
                className="rounded-lg border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] text-slate-200 hover:bg-white/[0.12]"
              >
                Open
              </button>
              <button
                onClick={stopGlobalScreenShare}
                className="rounded-lg bg-red-500/90 hover:bg-red-400 text-white px-2 py-0.5 text-[10px] font-semibold"
              >
                Stop
              </button>
            </div>
            {screenNextStep && (
              <div className="text-[11px] text-cyan-200 border-t border-white/10 pt-1">
                👉 {screenNextStep}
              </div>
            )}
          </div>
        )}

        {/* Global Persistent Background YouTube Player — NEVER stops when switching tabs or pages! */}
        {bgMedia && (
          <div className="fixed bottom-4 right-4 z-50 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-rose-500/40 bg-[#110c17]/95 backdrop-blur-xl px-3.5 py-2.5 shadow-2xl shadow-black/60">
            <div className="flex items-center justify-between gap-2.5 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-300 shrink-0">
                  <Youtube className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse shrink-0" />
                    {bgMedia.title}
                  </div>
                  <div className="text-[10px] font-mono text-rose-200/70 truncate">Background · {bgMedia.channel}</div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {bgPlaylist.length > 1 && (
                  <>
                    <button
                      onClick={() => playTrackAtIndex(bgIndex - 1)}
                      className="rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] px-1.5 py-1 text-[10px] text-slate-200"
                      title="Previous song"
                    >
                      ⏮
                    </button>
                    <button
                      onClick={() => playTrackAtIndex(bgIndex + 1)}
                      className="rounded-lg border border-cyan-400/35 bg-cyan-500/15 hover:bg-cyan-500/25 px-2 py-1 text-[10px] text-cyan-200 font-medium"
                      title="Next / Change song"
                    >
                      Next ⏭
                    </button>
                    <button
                      onClick={() => setShowPlaylist((s) => !s)}
                      className={`rounded-lg border px-2 py-1 text-[10px] ${
                        showPlaylist
                          ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                          : 'border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-slate-200'
                      }`}
                    >
                      List ({bgPlaylist.length})
                    </button>
                  </>
                )}
                <button
                  onClick={() => setShowBgVideo((s) => !s)}
                  className="rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] px-2 py-1 text-[10px] text-slate-200"
                >
                  {showBgVideo ? 'Hide' : 'Video'}
                </button>
                <a
                  href={bgMedia.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 px-2 py-1 text-[10px]"
                  title="Open on YouTube"
                >
                  ↗
                </a>
                <button
                  onClick={() => {
                    setBgMedia(null);
                    setBgPlaylist([]);
                    setBgIndex(0);
                    setShowPlaylist(false);
                    setShowBgVideo(false);
                    try { (window as any).AuraAndroidBridge?.stopBackgroundMedia?.(); } catch {}
                  }}
                  className="rounded-lg bg-red-500/90 hover:bg-red-400 text-white px-2 py-1 text-[10px] font-semibold"
                >
                  Stop
                </button>
              </div>
            </div>
            {showPlaylist && bgPlaylist.length > 0 && (
              <div className="mt-2 max-h-44 overflow-y-auto space-y-1 border-t border-white/10 pt-2">
                {bgPlaylist.map((track, idx) => (
                  <button
                    key={track.videoId + idx}
                    onClick={() => playTrackAtIndex(idx)}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[11px] transition ${
                      idx === bgIndex
                        ? 'bg-cyan-500/20 border border-cyan-400/40 text-cyan-100'
                        : 'hover:bg-white/[0.07] text-slate-300'
                    }`}
                  >
                    <span className="truncate">
                      <span className="font-mono text-slate-400 mr-1.5">{idx + 1}.</span>
                      {track.title}
                    </span>
                    <span className="text-[9px] text-slate-400 shrink-0">{idx === bgIndex ? 'Playing' : 'Play'}</span>
                  </button>
                ))}
              </div>
            )}
            {/* Always mounted inside App.tsx on web/video mode; on Android Companion audio runs in JarvisMediaService so it survives swiping app from Recents */}
            {(showBgVideo || !(window as any).AuraAndroidBridge?.playBackgroundMedia) && (
              <div className={showBgVideo ? 'mt-2.5 rounded-xl overflow-hidden border border-white/10' : 'pointer-events-none fixed bottom-0 right-0 w-[200px] h-[112px] opacity-[0.01] -z-10'}>
                <iframe
                  key={bgMedia.videoId}
                  src={bgMedia.embedUrl}
                  title={bgMedia.title}
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowFullScreen
                  className={showBgVideo ? 'w-full h-48' : 'w-[200px] h-[112px]'}
                />
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
