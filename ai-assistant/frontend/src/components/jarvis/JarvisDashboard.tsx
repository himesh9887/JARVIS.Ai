import { useEffect, useRef, useState } from 'react';
import {
  Mic, MicOff, Volume2, Square, Send, OctagonX, ShieldAlert, CheckCircle2, AlertCircle,
  Activity, Eye, Workflow, Home, Lock, Users, Radio, Monitor, MessageSquare,
  Volume1, VolumeX, Play, Sun, Moon, Camera, LockKeyhole, Sparkles, Brain,
  Copy, Globe, Code2, Cpu, Smile, Youtube, MessageCircle, Link2, Smartphone, BookUser,
} from 'lucide-react';
import { api, previewVoice, synthesizeTts } from '../../services/api';
import { speakWithBrowserVoice, type VoiceGenderFilter } from '../../utils/browserVoice';
import { toHinglish } from '../../utils/hinglish';
import { setMobileTorch, startNativeBackgroundVoice, stopNativeBackgroundVoice } from '../../utils/nativeBridge';
import {
  beginWelcomeAttempt,
  buildWelcomeGreeting,
  completeWelcomeAttempt,
  detectMicPermissionState,
  hasWelcomeSpokenThisSession,
} from '../../services/jarvisWelcome';
import MarkdownBlock from '../MarkdownBlock';
import JarvisVisualizer from './JarvisVisualizer';
import JarvisSystemPanel from './JarvisSystemPanel';
import JarvisWhatsAppPanel from './JarvisWhatsAppPanel';
import JarvisConnectionsPanel from './JarvisConnectionsPanel';
import JarvisMobileOperatorPanel from './JarvisMobileOperatorPanel';
import JarvisContactsPanel from './JarvisContactsPanel';
import JarvisMemoryPanel from './JarvisMemoryPanel';
import { JarvisAutomationPanel, JarvisScreenPanel, JarvisSecurityPanel, JarvisSmartHomePanel, type GlobalScreenCtrl } from './JarvisExtraPanels';
import type {
  AppView, JarvisAgentInfo, JarvisDesktopPermissions, JarvisPhase, JarvisRun, JarvisSettings, SystemMetrics, VoiceOption,
} from '../../types';

type JarvisTab = 'command' | 'memory' | 'contacts' | 'mobile' | 'whatsapp' | 'connections' | 'team' | 'control' | 'screen' | 'automation' | 'smarthome' | 'security';

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  at: string;
  run?: JarvisRun;
}

const DEFAULT_PERMS: JarvisDesktopPermissions = {
  openApps: false, fileRead: false, fileWrite: false, screenCapture: false, windowManagement: false, openUrls: false, devTasks: false,
};

const QUICK_ACTIONS = [
  { label: 'Friendly Chat', desc: 'Casual dost jaise baat', prompt: 'Hey! Kaise ho? Thoda casual baat karte hain', Icon: Smile, color: 'text-emerald-300 border-emerald-500/25 bg-emerald-500/10' },
  { label: 'Web Research', desc: 'Latest live news', prompt: 'Google par latest AI news search karo', Icon: Globe, color: 'text-sky-300 border-sky-500/25 bg-sky-500/10' },
  { label: 'System Status', desc: 'CPU, RAM & Battery', prompt: 'Check my CPU, RAM, disk and battery status', Icon: Cpu, color: 'text-cyan-300 border-cyan-500/25 bg-cyan-500/10' },
  { label: 'Coding Help', desc: 'Debug & write code', prompt: 'Explain async/await in Python with a short example', Icon: Code2, color: 'text-indigo-300 border-indigo-500/25 bg-indigo-500/10' },
  { label: 'Open YouTube', desc: 'Launch in browser', prompt: 'open youtube', Icon: Youtube, color: 'text-rose-300 border-rose-500/25 bg-rose-500/10' },
  { label: 'Open WhatsApp', desc: 'Launch desktop app', prompt: 'open whatsapp', Icon: MessageCircle, color: 'text-green-300 border-green-500/25 bg-green-500/10' },
];

export default function JarvisDashboard({
  userName,
  providerId,
  modelName,
  initialCommand,
  onConsumeInitialCommand,
  globalWakeEnabled,
  onGlobalWakeChange,
  onNavigate,
  onPlayMedia,
  onStopMedia,
  onMediaControl,
  onListeningChange,
  screenCtrl,
}: {
  userName?: string;
  providerId?: string;
  modelName?: string;
  initialCommand?: string;
  onConsumeInitialCommand?: () => void;
  globalWakeEnabled: boolean;
  onGlobalWakeChange: (enabled: boolean, wakeWord: string) => void;
  onNavigate?: (view: AppView) => void;
  onPlayMedia?: (media: { videoId: string; title: string; channel: string; url: string; embedUrl: string; showVideo?: boolean; playlist?: Array<{ videoId: string; title: string; channel: string; url: string; embedUrl: string }> }) => void;
  onStopMedia?: () => void;
  onMediaControl?: (ctrl: { type: 'next' | 'prev' | 'playlist' | 'select'; index?: number }) => void;
  onListeningChange?: (listening: boolean) => void;
  screenCtrl: GlobalScreenCtrl;
}) {
  const firstName = (userName || 'Boss').split(' ')[0];
  const [tab, setTab] = useState<JarvisTab>('command');
  const [phase, setPhase] = useState<JarvisPhase>('standby');
  const [audioLevel, setAudioLevel] = useState(0);
  const [status, setStatus] = useState<any>(null);
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [settings, setSettings] = useState<JarvisSettings | null>(null);
  const [agents, setAgents] = useState<JarvisAgentInfo[]>([]);
  const [runs, setRuns] = useState<JarvisRun[]>([]);
  const [memoryCount, setMemoryCount] = useState(0);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [waPending, setWaPending] = useState(0);
  const [urgentAlerts, setUrgentAlerts] = useState<Array<{ id: string; sender_name: string; sender_phone: string; message: string; created_at: string }>>([]);
  const [dueReminders, setDueReminders] = useState<Array<{ id: string; message: string; contact_name: string; phone: string; due_at_ms: number }>>([]);
  const [activeTimers, setActiveTimers] = useState<Array<{ id: string; message: string; due_at_ms: number }>>([]);
  const [timerNow, setTimerNow] = useState(() => Date.now());
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [chat, setChat] = useState<ChatEntry[]>([
    {
      id: 'welcome',
      role: 'assistant',
      at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      content: `Hey ${firstName}! Main **J.A.R.V.I.S.** hoon — normal dost jaise baat karo, coding/research pucho, ya laptop ke apps open karwao. Batao aaj kya karna hai?`,
    },
  ]);

  const [input, setInput] = useState('');
  const [partialText, setPartialText] = useState('');
  const [notice, setNotice] = useState('');
  const [continuousVoice, setContinuousVoice] = useState(false);
  const [lang, setLang] = useState<'en' | 'hi' | 'hinglish'>('hinglish');
  const [responseStyle, setResponseStyle] = useState<'concise' | 'balanced' | 'detailed'>('balanced');
  const [voiceId, setVoiceId] = useState('hi-IN-SwaraNeural');
  const [voiceModelId, setVoiceModelId] = useState<'eleven_multilingual_v2' | 'eleven_flash_v2_5'>('eleven_flash_v2_5');
  const [mobileBattery, setMobileBattery] = useState<{ percent: number; charging: boolean } | null>(null);
  const [voiceGender, setVoiceGender] = useState<VoiceGenderFilter>('all');
  const [voiceSpeed, setVoiceSpeed] = useState(1.0);
  const [voiceStability, setVoiceStability] = useState(0.55);
  const [voiceVolume, setVoiceVolume] = useState(1.0);
  const [playbackPaused, setPlaybackPaused] = useState(false);
  const [voiceStatusMsg, setVoiceStatusMsg] = useState('');
  const [wakeWord, setWakeWord] = useState('Hey Jarvis');
  const [welcomeStage, setWelcomeStage] = useState<'idle' | 'initializing' | 'speaking' | 'autoplay_blocked' | 'listening' | 'ready'>('idle');
  const [welcomeBannerText, setWelcomeBannerText] = useState('');

  const recRef = useRef<any>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaRecAbortedRef = useRef(false);
  const srNetworkRetriesRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const contRef = useRef(false);
  const chatRef = useRef<ChatEntry[]>([]);
  const announcedUrgentRef = useRef<Set<string>>(new Set());
  const announcedReminderRef = useRef<Set<string>>(new Set());
  const sharedAudioCtxRef = useRef<AudioContext | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { contRef.current = continuousVoice; }, [continuousVoice]);
  useEffect(() => { chatRef.current = chat; }, [chat]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [chat, partialText]);

  useEffect(() => {
    let batRef: any = null;
    const syncBattery = () => {
      if (!batRef) return;
      setMobileBattery({ percent: Math.round((batRef.level ?? 1) * 100), charging: Boolean(batRef.charging) });
    };
    if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
      (navigator as any).getBattery().then((b: any) => {
        batRef = b;
        syncBattery();
        b.addEventListener('levelchange', syncBattery);
        b.addEventListener('chargingchange', syncBattery);
      }).catch(() => {});
    }
    return () => {
      if (batRef) {
        batRef.removeEventListener('levelchange', syncBattery);
        batRef.removeEventListener('chargingchange', syncBattery);
      }
    };
  }, []);

  async function requestMobilePermissions() {
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach((t) => t.stop());
      }
      if ('Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission();
      }
      setNotice('Mobile permissions (Mic & Notifications) granted!');
    } catch {
      setNotice('Browser settings mein Microphone permission allow karein.');
    }
  }

  async function loadAll() {
    const [st, se, ag, ru, met, mem, vList, waSt, remSt, micPerm] = await Promise.all([
      api.jarvisStatus().catch(() => null),
      api.jarvisSettings().catch(() => null),
      api.jarvisAgents().catch(() => ({ agents: [] })),
      api.jarvisRuns().catch(() => ({ runs: [] })),
      api.jarvisMetrics().catch(() => null),
      api.memories().catch(() => ({ memories: [] })),
      api.voiceVoices().catch(() => ({ voices: [] })),
      api.jarvisWhatsappStatus().catch(() => null),
      api.jarvisReminders().catch(() => null),
      detectMicPermissionState(),
    ]);
    setStatus(st);
    if (met?.metrics) setMetrics(met.metrics);
    setMemoryCount(mem.memories?.length || 0);
    setVoices(vList.voices || []);
    const resolvedVoiceId = se?.settings?.voice_id || vList.voices?.[0]?.voice_id || 'hi-IN-SwaraNeural';
    const resolvedModelId = se?.settings?.voice_model_id === 'eleven_multilingual_v2' ? 'eleven_multilingual_v2' : 'eleven_flash_v2_5';
    const resolvedSpeed = se?.settings?.voice_speed || 1.0;
    const resolvedStability = se?.settings?.voice_stability ?? 0.55;
    const resolvedVolume = se?.settings?.voice_volume ?? 1.0;
    if (se?.settings) {
      setSettings(se.settings);
      setLang(se.settings.language || 'hinglish');
      setResponseStyle(se.settings.response_style || 'balanced');
      setContinuousVoice(Boolean(se.settings.continuous_voice));
      setVoiceId(resolvedVoiceId);
      setVoiceModelId(resolvedModelId);
      setVoiceSpeed(resolvedSpeed);
      setVoiceStability(resolvedStability);
      setVoiceVolume(resolvedVolume);
      setWakeWord(se.settings.wake_word || 'Hey Jarvis');
    }
    setAgents(ag.agents || []);
    const fetchedRuns: JarvisRun[] = ru.runs || [];
    setRuns(fetchedRuns);
    const pendingWa = Number(waSt?.pendingCount || 0);
    const pendingRem = Array.isArray(remSt?.reminders) ? remSt.reminders.length : 0;
    const greeting = buildWelcomeGreeting({
      status: st,
      micPermission: micPerm,
      pendingWhatsApp: pendingWa,
      pendingReminders: pendingRem,
    });
    setWelcomeBannerText(greeting.text);
    // Restore recent completed JARVIS conversation on initial load so nothing vanishes on refresh
    setChat((prev) => {
      const updatedPrev = prev.map((entry) =>
        entry.id === 'welcome' ? { ...entry, content: greeting.text } : entry
      );
      if (updatedPrev.length > 1) return updatedPrev;
      const recent = fetchedRuns
        .filter((r) => r.status === 'completed' && r.result)
        .slice(0, 15)
        .reverse();
      if (recent.length === 0) return updatedPrev;
      const restored: ChatEntry[] = [];
      for (const r of recent) {
        restored.push({ id: `u_${r.id}`, role: 'user', content: r.prompt, at: r.started_at?.slice(11, 16) || '' });
        restored.push({ id: r.id, role: 'assistant', content: r.result, at: r.ended_at?.slice(11, 16) || '', run: r });
      }
      return [...updatedPrev, ...restored];
    });
    if (!hasWelcomeSpokenThisSession()) {
      void triggerWelcomeSpeech(greeting.text, {
        vId: resolvedVoiceId,
        mId: resolvedModelId,
        speed: resolvedSpeed,
        stability: resolvedStability,
        volume: resolvedVolume,
        micPerm,
      });
    } else {
      setWelcomeStage('ready');
    }
  }

  function playUrgentChime() {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([500, 180, 500, 180, 700]);
      }
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      const ctx = sharedAudioCtxRef.current && sharedAudioCtxRef.current.state !== 'closed'
        ? sharedAudioCtxRef.current
        : new AC();
      sharedAudioCtxRef.current = ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      const times = [0, 0.28, 0.56, 0.9, 1.18, 1.46];
      times.forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(932, ctx.currentTime + offset);
        osc.frequency.setValueAtTime(1244, ctx.currentTime + offset + 0.11);
        gain.gain.setValueAtTime(0.35, ctx.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + offset + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.25);
      });
    } catch {
      // ignore audio context restrictions
    }
  }

  async function checkUrgentAlerts() {
    try {
      const res = await api.jarvisWhatsappUrgent();
      const list = Array.isArray(res?.alerts) ? res.alerts : [];
      setUrgentAlerts(list);
      for (const al of list) {
        if (al?.id && !announcedUrgentRef.current.has(al.id)) {
          announcedUrgentRef.current.add(al.id);
          playUrgentChime();
          const sender = al.sender_name || al.sender_phone || 'Kisi';
          void speakText(`Bhai, ${sender} ka urgent message aaya hai! Inko aapse urgent baat karni hai, pehle aap inse baat karo. Message: ${String(al.message || '').slice(0, 120)}`);
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification(`🚨 URGENT: ${sender}`, { body: al.message });
          }
        }
      }
    } catch {
      // ignore transient poll failures
    }
  }

  async function checkDueReminders() {
    try {
      const now = Date.now();
      let serverList: Array<{ id: string; message: string; contact_name: string; phone: string; due_at_ms: number }> = [];
      try {
        const res = await api.jarvisReminders();
        serverList = res?.reminders || [];
      } catch { /* ignore if backend not updated yet */ }

      let localList: Array<{ id: string; message: string; contact_name: string; phone: string; due_at_ms: number }> = [];
      try {
        const raw = localStorage.getItem('jarvis_local_reminders_v1');
        localList = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(localList)) localList = [];
      } catch { localList = []; }

      const combined = [...serverList, ...localList];
      const upcoming = combined.filter((r) => r.due_at_ms > now + 1500);
      setActiveTimers(upcoming.map((r) => ({ id: r.id, message: r.message, due_at_ms: r.due_at_ms })));
      const due = combined.filter((r) => r.due_at_ms <= now + 1500);
      setDueReminders(due);
      for (const rem of due) {
        if (rem?.id && !announcedReminderRef.current.has(rem.id)) {
          announcedReminderRef.current.add(rem.id);
          playUrgentChime();
          void speakText(`Bhai ${firstName}, aapka timer aur reminder complete ho gaya hai — ${rem.message}. Pehle yeh kaam kar lijiye!`);
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('⏰ JARVIS Reminder', { body: rem.message });
          }
        }
      }
    } catch {
      // ignore transient poll failures
    }
  }

  useEffect(() => {
    loadAll();
    void checkUrgentAlerts();
    void checkDueReminders();
    try {
      const token = localStorage.getItem('aura_session_token') || '';
      const apiBase = ((import.meta as any).env?.VITE_API_BASE || window.location.origin).replace(/\/+$/, '');
      (window as any).AuraAndroidBridge?.syncUrgentGuardSession?.(apiBase, token, firstName);
    } catch {
      // ignore non-Android platforms
    }
    const timer = setInterval(() => {
      api.jarvisMetrics().then((m) => m?.metrics && setMetrics(m.metrics)).catch(() => {});
      api.jarvisWhatsappStatus().then((w) => setWaPending(w.pendingCount || 0)).catch(() => {});
    }, 10000);
    const urgentTimer = setInterval(() => {
      void checkUrgentAlerts();
      void checkDueReminders();
    }, 5000);
    // Report mobile GPS silently when geolocation permission is already granted (for Lost-Phone Finder)
    const reportMobileGps = async () => {
      try {
        if (!/Android|iPhone|iPad/i.test(navigator.userAgent) || !('geolocation' in navigator)) return;
        if ('permissions' in navigator) {
          const perm = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
          if (perm.state !== 'granted') return;
        } else {
          return;
        }
        navigator.geolocation.getCurrentPosition((pos) => {
          void api.jarvisReportDeviceLocation({
            deviceId: `web_${navigator.platform || 'mobile'}`,
            deviceName: /Android/i.test(navigator.userAgent) ? 'Android Mobile' : 'iPhone/Mobile',
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          }).catch(() => {});
        }, () => {}, { enableHighAccuracy: true, timeout: 6000 });
      } catch { /* ignore */ }
    };
    void reportMobileGps();
    const gpsTimer = setInterval(() => { void reportMobileGps(); }, 60000);
    const tickTimer = setInterval(() => {
      const now = Date.now();
      setTimerNow(now);
      setActiveTimers((prev) => {
        if (prev.some((t) => t.due_at_ms <= now + 1500)) {
          void checkDueReminders();
        }
        return prev;
      });
    }, 1000);
    return () => {
      clearInterval(timer);
      clearInterval(urgentTimer);
      clearInterval(gpsTimer);
      clearInterval(tickTimer);
      stopAllLocal();
    };
  }, []);

  useEffect(() => {
    if (initialCommand && initialCommand.trim()) {
      const cmd = initialCommand.trim();
      onConsumeInitialCommand?.();
      void executeCommand(cmd, true);
    }
  }, [initialCommand]);

  function stopMicMeter() {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setAudioLevel(0);
  }

  async function startMicMeter() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!micStreamRef.current) { ctx.close().catch(() => {}); return; }
        analyser.getByteFrequencyData(buf);
        const avg = buf.reduce((a, b) => a + b, 0) / (buf.length * 255);
        setAudioLevel(avg);
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* ignore if mic declined */ }
  }

  function stopPlayback() {
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.currentTime = 0; }
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  function killRecognition() {
    if (recRef.current) {
      const old = recRef.current;
      old.onstart = null;
      old.onsoundstart = null;
      old.onspeechstart = null;
      old.onspeechend = null;
      old.onresult = null;
      old.onerror = null;
      old.onend = null;
      try { old.abort(); } catch { /* ignore */ }
      recRef.current = null;
    }
    if (mediaRecRef.current) {
      mediaRecAbortedRef.current = true;
      try {
        if (mediaRecRef.current.state !== 'inactive') mediaRecRef.current.stop();
      } catch { /* ignore */ }
      mediaRecRef.current = null;
    }
    stopMicMeter();
    setAudioLevel(0);
    setPartialText('');
    onListeningChange?.(false);
  }

  function stopAllLocal() {
    contRef.current = false;
    killRecognition();
    stopPlayback();
  }

  async function handleEmergencyStop() {
    setContinuousVoice(false);
    stopAllLocal();
    const res = await api.jarvisEmergencyStop().catch(() => null);
    setPhase('stopped');
    onGlobalWakeChange(false, wakeWord);
    setNotice(`Emergency Stop active (${res?.abortedRuns || 0} run(s) stopped, desktop permissions reset to OFF).`);
    loadAll();
  }

  function openUrlSafe(url: string, label?: string) {
    let opened: Window | null = null;
    try {
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        opened = window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch { /* ignore */ }
    if (!opened) {
      try {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch {
        setNotice(`Popup blocked — click "${label || 'link'}" inside chat.`);
      }
    }
  }

  function unlockMobileAudio() {
    try {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (AC) {
        const ctx = sharedAudioCtxRef.current && sharedAudioCtxRef.current.state !== 'closed'
          ? sharedAudioCtxRef.current
          : new AC();
        sharedAudioCtxRef.current = ctx;
        if (ctx.state === 'suspended') void ctx.resume();
      }
      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      audioRef.current.volume = voiceVolume;
    } catch { /* ignore */ }
  }

  function togglePausePlayback() {
    const el = audioRef.current;
    if (el && el.src) {
      if (el.paused) {
        void el.play();
        setPlaybackPaused(false);
      } else {
        el.pause();
        setPlaybackPaused(true);
      }
      return;
    }
    if ('speechSynthesis' in window) {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
        setPlaybackPaused(false);
      } else {
        window.speechSynthesis.pause();
        setPlaybackPaused(true);
      }
    }
  }

  async function triggerWelcomeSpeech(
    text: string,
    opts?: {
      vId?: string;
      mId?: 'eleven_multilingual_v2' | 'eleven_flash_v2_5';
      speed?: number;
      stability?: number;
      volume?: number;
      micPerm?: string;
      fromUserTap?: boolean;
    }
  ) {
    if (!opts?.fromUserTap && !beginWelcomeAttempt()) {
      setWelcomeStage('ready');
      return;
    }
    setWelcomeStage('speaking');
    setPhase('speaking');
    stopPlayback();

    const finishWelcome = () => {
      completeWelcomeAttempt(true);
      if (opts?.micPerm !== 'denied') {
        setWelcomeStage('listening');
        startListening();
        setTimeout(() => setWelcomeStage((s) => (s === 'listening' ? 'ready' : s)), 6000);
      } else {
        setWelcomeStage('ready');
        setPhase('standby');
      }
    };

    try {
      const r = await synthesizeTts({
        text,
        voiceId: opts?.vId || voiceId || 'hi-IN-SwaraNeural',
        modelId: opts?.mId || voiceModelId || 'eleven_flash_v2_5',
        stability: opts?.stability ?? voiceStability,
        speed: Math.min(opts?.speed ?? voiceSpeed, 1.0),
      });
      const url = URL.createObjectURL(r.blob);
      urlRef.current = url;
      const el = audioRef.current || new Audio();
      audioRef.current = el;
      el.volume = opts?.volume ?? voiceVolume;
      el.src = url;
      el.onended = () => {
        URL.revokeObjectURL(url);
        urlRef.current = null;
        finishWelcome();
      };
      el.onerror = () => finishWelcome();
      try {
        await el.play();
      } catch (playErr: any) {
        URL.revokeObjectURL(url);
        urlRef.current = null;
        if (playErr?.name === 'NotAllowedError' || /notallowed|interact|gesture/i.test(String(playErr?.message || ''))) {
          completeWelcomeAttempt(false);
          setWelcomeStage('autoplay_blocked');
          setPhase('standby');
          return;
        }
        throw playErr;
      }
    } catch {
      if (!opts?.fromUserTap) {
        // Browser autoplay policy blocks ungestured speechSynthesis too; offer Tap to Start Voice
        completeWelcomeAttempt(false);
        setWelcomeStage('autoplay_blocked');
        setPhase('standby');
        return;
      }
      speakWithBrowserVoice({
        text,
        lang: 'hi',
        rate: Math.min(opts?.speed ?? voiceSpeed, 1.0),
        volume: opts?.volume ?? voiceVolume,
        onEnd: finishWelcome,
        onError: finishWelcome,
      });
    }
  }

  async function speakText(raw: string) {
    const clean = raw.replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 550);
    if (!clean) { setPhase('standby'); return; }
    setPhase('speaking');
    setPlaybackPaused(false);
    stopPlayback();
    const ctrl = new AbortController();
    ttsAbortRef.current = ctrl;
    // Split first short sentence for instant playback (< 1s) while pre-fetching the remainder in parallel!
    const sentences = clean.split(/(?<=[.!?।])\s+/);
    const firstChunk = (sentences[0] && sentences[0].length <= 180)
      ? sentences[0]
      : clean.slice(0, 160);
    const restChunk = clean.slice(firstChunk.length).trim();

    let timedOut = false;
    const fastTimer = setTimeout(() => { timedOut = true; ctrl.abort(); }, 2200);

    const after = () => {
      setPlaybackPaused(false);
      if (contRef.current) startListening();
      else setPhase('standby');
    };

    try {
      const restPromise = restChunk
        ? synthesizeTts({ text: restChunk, voiceId: voiceId || 'hi-IN-SwaraNeural', modelId: voiceModelId || 'eleven_flash_v2_5', stability: voiceStability, speed: voiceSpeed }, ctrl.signal).catch(() => null)
        : Promise.resolve(null);

      const r = await synthesizeTts({ text: firstChunk, voiceId: voiceId || 'hi-IN-SwaraNeural', modelId: voiceModelId || 'eleven_flash_v2_5', stability: voiceStability, speed: voiceSpeed }, ctrl.signal);
      clearTimeout(fastTimer);
      if (ctrl.signal.aborted) return;
      const url = URL.createObjectURL(r.blob);
      urlRef.current = url;
      const el = audioRef.current || new Audio();
      audioRef.current = el;
      el.volume = voiceVolume;
      el.src = url;
      el.onended = async () => {
        URL.revokeObjectURL(url);
        urlRef.current = null;
        const r2 = await restPromise;
        if (r2 && !ctrl.signal.aborted) {
          const url2 = URL.createObjectURL(r2.blob);
          urlRef.current = url2;
          el.src = url2;
          el.onended = () => { URL.revokeObjectURL(url2); urlRef.current = null; after(); };
          el.onerror = () => after();
          await el.play().catch(() => after());
          return;
        }
        after();
      };
      el.onerror = () => after();
      await el.play();
    } catch {
      clearTimeout(fastTimer);
      if (ctrl.signal.aborted && !timedOut) return;
      speakWithBrowserVoice({ text: clean, lang, rate: voiceSpeed, volume: voiceVolume, onEnd: after, onError: after });
    }
  }

  async function runTrial(testLang: 'hi' | 'en') {
    unlockMobileAudio();
    setVoiceStatusMsg(`Testing ${testLang.toUpperCase()}...`);
    try {
      const r = await previewVoice({ voiceId: voiceId || 'hi-IN-SwaraNeural', modelId: voiceModelId, stability: voiceStability, speed: voiceSpeed, language: testLang });
      const url = URL.createObjectURL(r.blob);
      const a = audioRef.current || new Audio();
      audioRef.current = a;
      a.volume = voiceVolume;
      a.src = url;
      a.onended = () => URL.revokeObjectURL(url);
      await a.play();
      setVoiceStatusMsg(`Playing ${r.provider === 'elevenlabs' ? 'ElevenLabs' : r.voiceId.replace('Neural', '')}`);
    } catch {
      const sample = testLang === 'hi' ? 'नमस्ते बॉस! मैं ज़ारा हूँ।' : 'Hey boss! I am ZARA.';
      speakWithBrowserVoice({ text: sample, lang: testLang, rate: voiceSpeed, volume: voiceVolume });
      setVoiceStatusMsg('Browser fallback');
    }
    setTimeout(() => setVoiceStatusMsg(''), 3000);
  }

  async function executeCommand(textOverride?: string, speakReply = true, agentId?: string) {
    const text = (textOverride ?? input).trim();
    if (!text) return;
    unlockMobileAudio();
    if (!textOverride) setInput('');
    setNotice('');
    stopPlayback();

    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Hands-free voice confirmation for pending Approve / Cancel cards (e.g. shutdown / file delete)
    const pendingConfirm = [...chatRef.current].reverse().find((m) => m.run?.status === 'awaiting_confirmation')?.run;
    if (pendingConfirm && speakReply) {
      const low = text.toLowerCase();
      if (/^(yes|yeah|yep|haan|ha|han|ok|okay|approve|confirm|kar\s*de|kr\s*de|kar\s*do|theek\s*hai|thik\s*hai)[.!?]*$/i.test(low)) {
        setChat((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', content: text, at: now }]);
        await handleConfirm(pendingConfirm.id, true);
        return;
      }
      if (/^(no|nope|nahi|na|cancel|mat\s*kar|mat\s*kr|ruk|stop)[.!?]*$/i.test(low)) {
        setChat((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', content: text, at: now }]);
        await handleConfirm(pendingConfirm.id, false);
        return;
      }
    }

    setChat((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', content: text, at: now }]);
    setPhase('processing');

    try {
      const match = await api.jarvisVoiceMatchWorkflow(text);
      if (match?.matched) {
        const wfRes = await api.jarvisRunWorkflow(match.matched.id);
        const reply = `Workflow **"${match.matched.name}"** finished with status: \`${wfRes.result.status}\`.`;
        setChat((prev) => [...prev, { id: `a_${Date.now()}`, role: 'assistant', content: reply, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }]);
        loadAll();
        if (speakReply) await speakText(`Completed workflow ${match.matched.name}.`);
        else setPhase('standby');
        return;
      }
    } catch { /* continue */ }

    try {
      const res = await api.jarvisOrchestrate({ prompt: text, providerId, modelName, language: lang, responseStyle, agentId });
      const run: JarvisRun = res.run;
      setChat((prev) => [...prev, {
        id: run.id,
        role: 'assistant',
        content: run.result || 'Done.',
        at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        run,
      }]);
      loadAll();

      // Execute real client-side browser action (separate tab OR background YouTube player!)
      const action = run.client_action as any;
      if (action?.type === 'open_view' && action.view && onNavigate) {
        onNavigate(action.view as AppView);
      } else if (action?.type === 'open_tab' && action.url) {
        openUrlSafe(action.url, action.label);
      } else if (action?.type === 'play_youtube' && action.videoId && action.embedUrl) {
        // Pause continuous mic so JARVIS does not listen/reply to the song playing on speaker
        setContinuousVoice(false);
        contRef.current = false;
        killRecognition();
        onPlayMedia?.({
          videoId: action.videoId,
          title: action.title || 'YouTube Audio',
          channel: action.channel || 'YouTube',
          url: action.url || `https://www.youtube.com/watch?v=${action.videoId}`,
          embedUrl: action.embedUrl,
          showVideo: Boolean(action.showVideo),
          playlist: Array.isArray(action.playlist) ? action.playlist : undefined,
        });
        // Speak short crisp confirmation without talking over the song
        if (speakReply) await speakText(`Playing ${action.title || 'your song'} in the background.`);
        return;
      } else if (action?.type === 'next_youtube') {
        onMediaControl?.({ type: 'next' });
      } else if (action?.type === 'prev_youtube') {
        onMediaControl?.({ type: 'prev' });
      } else if (action?.type === 'show_playlist') {
        onMediaControl?.({ type: 'playlist' });
      } else if (action?.type === 'select_youtube' && typeof action.index === 'number') {
        onMediaControl?.({ type: 'select', index: action.index });
      } else if (action?.type === 'stop_youtube') {
        onStopMedia?.();
      } else if (action?.type === 'start_screen_share') {
        void screenCtrl.startLiveShare(Boolean(action.autoReturn));
      } else if (action?.type === 'stop_screen_share') {
        screenCtrl.stopScreenShare();
      } else if (action?.type === 'call_phone' && action.phone) {
        window.location.href = `tel:${action.phone}`;
      } else if (action?.type === 'pick_contact_call') {
        if ('contacts' in navigator && 'select' in (navigator as any).contacts) {
          try {
            const picked = await (navigator as any).contacts.select(['name', 'tel'], { multiple: false });
            const tel = picked?.[0]?.tel?.[0];
            if (tel) window.location.href = `tel:${String(tel).replace(/[^\d+]/g, '')}`;
          } catch {
            setNotice('Contact pick cancelled or unavailable.');
          }
        } else {
          setNotice('Phone contact picker sirf Android Chrome par supported hai — direct number bolkar call karein.');
        }
      } else if (action?.type === 'mobile_action' && action.mobileAction) {
        const ma = action.mobileAction;
        if (ma.type === 'OPEN_MAPS' && ma.deepLinkUrl) {
          openUrlSafe(ma.deepLinkUrl, ma.label);
          void api.jarvisMobileActionResult({ actionType: ma.type, label: ma.label, status: 'success' }).catch(() => {});
        } else if (ma.type === 'PREPARE_SMS' && ma.deepLinkUrl) {
          if (window.confirm(ma.confirmationReason || 'Open native SMS composer?')) {
            window.location.href = ma.deepLinkUrl;
            void api.jarvisMobileActionResult({ actionType: ma.type, label: ma.label, status: 'success' }).catch(() => {});
          } else {
            void api.jarvisMobileActionResult({ actionType: ma.type, label: ma.label, status: 'cancelled' }).catch(() => {});
          }
        } else if (ma.type === 'GET_LOCATION' && 'geolocation' in navigator) {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              const coords = `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`;
              setNotice(`Location: ${coords}`);
              void api.jarvisMobileActionResult({ actionType: ma.type, label: ma.label, status: 'success', detail: coords }).catch(() => {});
            },
            (err) => {
              setNotice(`Location denied/unavailable: ${err.message}`);
              void api.jarvisMobileActionResult({ actionType: ma.type, label: ma.label, status: 'failed', detail: err.message }).catch(() => {});
            }
          );
        } else if (ma.type === 'SET_TIMER' && ma.params?.seconds) {
          const secs = Number(ma.params.seconds);
          if (window.AuraAndroidBridge?.setTimer) {
            window.AuraAndroidBridge.setTimer(secs, String(ma.params.message || 'JARVIS Timer'));
          } else {
            setTimeout(() => {
              setNotice('⏰ JARVIS Timer finished!');
              if ('Notification' in window && Notification.permission === 'granted') {
                new Notification('JARVIS Timer', { body: 'Your timer is up!' });
              }
            }, Math.min(secs, 3600) * 1000);
          }
          void api.jarvisMobileActionResult({ actionType: ma.type, label: ma.label, status: 'success' }).catch(() => {});
        } else if (ma.type === 'SET_TORCH') {
          const enabled = Boolean(ma.params?.enabled);
          const ok = await setMobileTorch(enabled);
          setNotice(ok ? `Mobile Torch ${enabled ? 'ON' : 'OFF'} ho gayi hai!` : 'Torch control ke liye Camera permission ya Android Companion App chahiye.');
          void api.jarvisMobileActionResult({ actionType: ma.type, label: ma.label, status: ok ? 'success' : 'failed' }).catch(() => {});
        } else {
          setTab('mobile');
        }
      } else if ((action as any)?.type === 'schedule_reminder' && (action as any)?.reminder?.id) {
        const rem = (action as any).reminder;
        setActiveTimers((prev) => [...prev.filter((x) => x.id !== rem.id), { id: rem.id, message: rem.message, due_at_ms: Number(rem.due_at_ms) }]);
        const ms = Math.max(1000, Number(rem.due_at_ms) - Date.now());
        setTimeout(() => {
          if (!announcedReminderRef.current.has(rem.id)) {
            announcedReminderRef.current.add(rem.id);
            setDueReminders((prev) => (prev.some((x) => x.id === rem.id) ? prev : [...prev, rem]));
            playUrgentChime();
            void speakText(`Bhai ${firstName}, aapka timer aur reminder complete ho gaya hai — ${rem.message}. Pehle yeh kaam kar lijiye!`);
            if ('Notification' in window && Notification.permission === 'granted') {
              new Notification('⏰ JARVIS Reminder', { body: rem.message });
            }
          }
          void checkDueReminders();
        }, Math.min(ms, 24 * 3600 * 1000));
      } else if (!action && !/WhatsApp message schedule kar diya/i.test(String(res?.run?.result || '')) && !/\b(shutdown|shut\s*down|restart|reboot|sleep|hibernate|lock\s+screen)\b/i.test(text) && /\b(yaad\s*dila|remind|reminder|timer|alarm|baad|bolna|bol\s*dena|bata\s*dena)\b/i.test(text)) {
        const tm = text.match(/(\d+(?:\.\d+)?)\s*(sec|secs|second|seconds|min|mins|mint|mints|mnt|minute|minutes|hr|hrs|hour|hours|ghanta|ghante)\b/i);
        if (tm) {
          const n = Number(tm[1]);
          const u = tm[2].toLowerCase();
          const secs = /^(sec|secs|second|seconds)$/.test(u) ? Math.max(5, Math.round(n)) : /^(hr|hrs|hour|hours|ghanta|ghante)$/.test(u) ? Math.round(n * 3600) : Math.round(n * 60);
          const localId = `lrem_${Date.now()}`;
          const localRem = { id: localId, message: text, contact_name: '', phone: '', due_at_ms: Date.now() + secs * 1000 };
          setActiveTimers((prev) => [...prev, { id: localId, message: text, due_at_ms: localRem.due_at_ms }]);
          try {
            const raw = localStorage.getItem('jarvis_local_reminders_v1');
            const arr = raw ? JSON.parse(raw) : [];
            localStorage.setItem('jarvis_local_reminders_v1', JSON.stringify([...(Array.isArray(arr) ? arr : []), localRem].slice(-20)));
          } catch {}
          setTimeout(() => { void checkDueReminders(); }, Math.min(secs * 1000, 24 * 3600 * 1000));
        }
      } else if (action?.type === 'mobile_settings') {
        const isAndroid = /Android/i.test(navigator.userAgent);
        if (isAndroid) {
          window.location.href = action.setting === 'hotspot'
            ? 'intent:#Intent;action=android.settings.WIRELESS_SETTINGS;end'
            : 'intent:#Intent;action=android.settings.WIFI_SETTINGS;end';
        }
      }

      if (run.status === 'awaiting_confirmation') {
        setPhase('confirm');
        if (speakReply) await speakText(run.confirmation_payload?.reason || 'Confirmation required.');
      } else if (run.status === 'blocked') {
        setPhase('stopped');
        if (speakReply) await speakText(run.result);
      } else if (speakReply) {
        await speakText(run.result);
      } else {
        setPhase('standby');
      }
    } catch (e: any) {
      setChat((prev) => [...prev, {
        id: `err_${Date.now()}`,
        role: 'assistant',
        content: `⚠️ ${e?.message || 'Command failed.'}`,
        at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      }]);
      setPhase('standby');
    }
  }

  async function handleConfirm(runId: string, approve: boolean) {
    setPhase('processing');
    try {
      const res = await api.jarvisConfirmRun(runId, approve);
      const run: JarvisRun = res.run;
      setChat((prev) => prev.map((c) => (c.id === runId ? { ...c, content: run.result, run } : c)));
      loadAll();
      if (approve && run.result) await speakText(run.result);
      else setPhase('standby');
    } catch (e: any) {
      setNotice(e.message);
      setPhase('standby');
    }
  }

  async function startMediaRecorderFallback() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onListeningChange?.(false);
      setNotice('Microphone recording is not supported in this browser.');
      setPhase('standby');
      return;
    }
    killRecognition();
    stopPlayback();
    setNotice('');
    mediaRecAbortedRef.current = false;
    onListeningChange?.(true);
    setPhase('listening');
    setPartialText('Listening... boliye');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecRef.current = recorder;
      const chunks: BlobPart[] = [];
      let liveInFlight = false;
      let lastLiveChunks = 0;
      let latestLiveText = '';

      const transcribeCurrentChunks = async () => {
        if (liveInFlight || chunks.length === 0 || chunks.length === lastLiveChunks) return;
        liveInFlight = true;
        const snapLen = chunks.length;
        try {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Failed to read audio'));
            reader.readAsDataURL(blob);
          });
          const pureB64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          const cleanMime = (blob.type || 'audio/webm').split(';')[0].trim();
          const tr = await api.voiceTranscribe(pureB64, cleanMime, lang === 'en' ? 'en' : 'hi');
          const txt = toHinglish(String(tr?.text || '').trim());
          if (txt && recorder.state === 'recording' && !mediaRecAbortedRef.current) {
            latestLiveText = txt;
            lastLiveChunks = snapLen;
            setPartialText(txt);
            setInput(txt);
          }
        } catch {
          // ignore transient live chunk error; final onstop will retry
        } finally {
          liveInFlight = false;
        }
      };

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
          if (chunks.length >= 2 && chunks.length % 2 === 0) {
            void transcribeCurrentChunks();
          }
        }
      };

      // Live audio level + auto-stop after speech + 1.4s silence
      let speechDetected = false;
      let lastLoudAt = Date.now();
      const startedAt = Date.now();
      let silenceMonitor: number | null = null;
      try {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        const actx = new AC();
        const src = actx.createMediaStreamSource(stream);
        const analyser = actx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (mediaRecRef.current !== recorder || recorder.state !== 'recording') {
            try { void actx.close(); } catch { /* ignore */ }
            return;
          }
          analyser.getByteFrequencyData(buf);
          const avg = buf.reduce((a, b) => a + b, 0) / Math.max(1, buf.length);
          const level = Math.min(1, avg / 55);
          setAudioLevel(Math.max(0.12, level));
          if (avg > 14) {
            speechDetected = true;
            lastLoudAt = Date.now();
          }
          const now = Date.now();
          if ((speechDetected && now - lastLoudAt > 1400) || now - startedAt > 12000) {
            try { recorder.stop(); } catch { /* ignore */ }
            return;
          }
          silenceMonitor = requestAnimationFrame(tick);
        };
        silenceMonitor = requestAnimationFrame(tick);
      } catch {
        setAudioLevel(0.35);
      }

      recorder.onstop = async () => {
        if (silenceMonitor) cancelAnimationFrame(silenceMonitor);
        if (mediaRecRef.current === recorder) mediaRecRef.current = null;
        stream.getTracks().forEach((t) => t.stop());
        if (micStreamRef.current === stream) micStreamRef.current = null;
        setAudioLevel(0);
        setPartialText('');

        if (mediaRecAbortedRef.current || chunks.length === 0) {
          onListeningChange?.(false);
          setPhase('standby');
          return;
        }
        setPhase('processing');
        try {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Failed to read audio'));
            reader.readAsDataURL(blob);
          });
          const pureB64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          const cleanMime = (blob.type || 'audio/webm').split(';')[0].trim();
          const tr = await api.voiceTranscribe(pureB64, cleanMime, lang === 'en' ? 'en' : 'hi');
          const spoken = toHinglish(String(tr?.text || latestLiveText || '').trim());
          if (spoken) {
            setInput('');
            onListeningChange?.(false);
            await executeCommand(spoken, true);
          } else if (contRef.current) {
            void startMediaRecorderFallback();
          } else {
            onListeningChange?.(false);
            setPhase('standby');
          }
        } catch (err: any) {
          if (latestLiveText) {
            setInput('');
            onListeningChange?.(false);
            await executeCommand(latestLiveText, true);
            return;
          }
          onListeningChange?.(false);
          setNotice(err?.message || 'Voice transcription failed.');
          setPhase('standby');
        }
      };

      recorder.start(800);
    } catch (err: any) {
      onListeningChange?.(false);
      setAudioLevel(0);
      setPartialText('');
      setNotice(err?.name === 'NotAllowedError'
        ? 'Microphone permission blocked — browser address bar me Mic allow karein.'
        : (err?.message || 'Microphone access failed.'));
      setPhase('standby');
    }
  }

  function startListening() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      void startMediaRecorderFallback();
      return;
    }
    killRecognition();
    stopPlayback();
    setNotice('');
    onListeningChange?.(true);

    const rec = new SR();
    rec.lang = lang === 'en' ? 'en-IN' : 'hi-IN';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    recRef.current = rec;
    let finalStr = '';
    let latestTranscript = '';
    let errorCode = '';

    rec.onstart = () => {
      setPhase('listening');
      setAudioLevel(0.25);
    };
    rec.onsoundstart = () => setAudioLevel(0.5);
    rec.onspeechstart = () => setAudioLevel(0.85);
    rec.onspeechend = () => setAudioLevel(0.25);
    rec.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const piece = String(e.results[i]?.[0]?.transcript || '');
        if (e.results[i].isFinal) finalStr += `${piece} `;
        else interim += piece;
      }
      latestTranscript = toHinglish(`${finalStr}${interim}`.replace(/\s+/g, ' ').trim());
      setPartialText(latestTranscript);
      setAudioLevel(0.75);
      if (latestTranscript) {
        srNetworkRetriesRef.current = 0;
        setInput(latestTranscript);
      }
    };
    rec.onerror = (e: any) => {
      errorCode = String(e?.error || '');
      setAudioLevel(0);
      if (errorCode === 'not-allowed' || errorCode === 'service-not-allowed') {
        setContinuousVoice(false);
        contRef.current = false;
        onListeningChange?.(false);
        setNotice('Microphone permission blocked — browser address bar me Mic allow karein.');
        setPhase('standby');
      } else if (errorCode === 'network' || errorCode === 'language-not-supported') {
        killRecognition();
        if (errorCode === 'network' && srNetworkRetriesRef.current < 1) {
          srNetworkRetriesRef.current += 1;
          setTimeout(() => startListening(), 250);
        } else {
          srNetworkRetriesRef.current = 0;
          void startMediaRecorderFallback();
        }
      } else if (errorCode !== 'no-speech' && errorCode !== 'aborted') {
        onListeningChange?.(false);
        setNotice(`Microphone: ${errorCode}`);
        setPhase('standby');
      }
    };
    rec.onend = () => {
      if (recRef.current === rec) recRef.current = null;
      setAudioLevel(0);
      setPartialText('');
      const spoken = toHinglish((finalStr.trim() || latestTranscript).trim());
      if (spoken) {
        onListeningChange?.(false);
        void executeCommand(spoken, true);
      } else if (contRef.current && (errorCode === '' || errorCode === 'no-speech')) {
        setTimeout(() => {
          if (contRef.current) startListening();
          else {
            onListeningChange?.(false);
            setPhase('standby');
          }
        }, 350);
      } else {
        onListeningChange?.(false);
        setPhase('standby');
      }
    };
    try {
      rec.start();
    } catch {
      onListeningChange?.(false);
      setAudioLevel(0);
      setPhase('standby');
    }
  }

  function toggleHandsFree() {
    const next = !continuousVoice;
    setContinuousVoice(next);
    contRef.current = next;
    try { localStorage.setItem('jarvis_talk_on', next ? '1' : '0'); } catch { /* ignore */ }
    void saveSettings({ continuous_voice: next });
    if (next) {
      const apiBase = ((import.meta as any).env?.VITE_API_BASE || window.location.origin).replace(/\/+$/, '');
      const token = (() => { try { return localStorage.getItem('aura_session_token') || ''; } catch { return ''; } })();
      startNativeBackgroundVoice(apiBase, token, firstName);
      startListening();
    } else {
      stopNativeBackgroundVoice();
      killRecognition();
      if (phase === 'listening') setPhase('standby');
    }
  }

  const executeCommandRef = useRef(executeCommand);
  executeCommandRef.current = executeCommand;

  useEffect(() => {
    (window as any).__onNativeBackgroundVoiceCommand = (transcript: string) => {
      if (transcript && transcript.trim()) {
        void executeCommandRef.current(transcript.trim(), true);
      }
    };
    if (continuousVoice) {
      const apiBase = ((import.meta as any).env?.VITE_API_BASE || window.location.origin).replace(/\/+$/, '');
      const token = (() => { try { return localStorage.getItem('aura_session_token') || ''; } catch { return ''; } })();
      startNativeBackgroundVoice(apiBase, token, firstName);
    }
    return () => {
      try { delete (window as any).__onNativeBackgroundVoiceCommand; } catch { /* ignore */ }
    };
  }, []);

  // Keep Screen Wake Lock, Silent MediaSession Audio Keep-Alive, & Background Mic VAD Recorder active until explicitly turned off
  useEffect(() => {
    let wakeLock: any = null;
    let keepAliveCtx: AudioContext | null = null;
    let bgStream: MediaStream | null = null;
    let bgVadTimer: number | null = null;
    let bgRecorder: MediaRecorder | null = null;
    let bgAudioCtx: AudioContext | null = null;
    let bgRecording = false;

    const acquireWakeLock = async () => {
      try {
        if (continuousVoice && 'wakeLock' in navigator) {
          wakeLock = await (navigator as any).wakeLock.request('screen');
        }
      } catch { /* ignore unsupported/background wakeLock */ }
    };

    const startSilentKeepAlive = () => {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx || keepAliveCtx) return;
        keepAliveCtx = new AudioCtx();
        const osc = keepAliveCtx.createOscillator();
        const gain = keepAliveCtx.createGain();
        gain.gain.value = 0.0001;
        osc.frequency.value = 220;
        osc.connect(gain);
        gain.connect(keepAliveCtx.destination);
        osc.start();
        if ('mediaSession' in navigator) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: 'JARVIS Always-On Voice',
            artist: 'Listening in Background',
          });
          navigator.mediaSession.playbackState = 'playing';
          navigator.mediaSession.setActionHandler('pause', () => {
            // Keep session alive
            try { void keepAliveCtx?.resume(); } catch {}
          });
        }
      } catch { /* ignore */ }
    };

    const stopBgVad = () => {
      if (bgVadTimer) { window.clearInterval(bgVadTimer); bgVadTimer = null; }
      try { if (bgRecorder && bgRecorder.state !== 'inactive') bgRecorder.stop(); } catch {}
      bgRecorder = null;
      bgRecording = false;
      try { bgStream?.getTracks().forEach((t) => t.stop()); } catch {}
      bgStream = null;
      try { void bgAudioCtx?.close(); } catch {}
      bgAudioCtx = null;
    };

    const startBgVad = async () => {
      if (bgStream || !contRef.current || (window as any).AuraAndroidBridge) return;
      try {
        bgStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        bgAudioCtx = new AudioCtx();
        const src = bgAudioCtx.createMediaStreamSource(bgStream);
        const analyser = bgAudioCtx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        let silenceTicks = 0;
        let chunks: BlobPart[] = [];

        bgVadTimer = window.setInterval(() => {
          if (!contRef.current || document.visibilityState === 'visible') return;
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          if (rms > 0.032) {
            silenceTicks = 0;
            if (!bgRecording && bgStream) {
              bgRecording = true;
              chunks = [];
              const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
              bgRecorder = new MediaRecorder(bgStream, { mimeType });
              bgRecorder.ondataavailable = (ev) => { if (ev.data.size > 0) chunks.push(ev.data); };
              bgRecorder.onstop = async () => {
                const blob = new Blob(chunks, { type: mimeType });
                bgRecording = false;
                if (blob.size < 2500) return;
                const reader = new FileReader();
                reader.onloadend = async () => {
                  try {
                    const b64 = String(reader.result || '');
                    const res = await api.voiceTranscribe(b64, mimeType, 'hi');
                    if (res.text && res.text.trim()) {
                      void executeCommandRef.current(res.text.trim(), true);
                    }
                  } catch { /* ignore transient background stt error */ }
                };
                reader.readAsDataURL(blob);
              };
              bgRecorder.start();
            }
          } else if (bgRecording) {
            silenceTicks++;
            if (silenceTicks >= 9) {
              try { bgRecorder?.stop(); } catch {}
              bgRecording = false;
              silenceTicks = 0;
            }
          }
        }, 120);
      } catch { /* ignore if mic unavailable in background */ }
    };

    if (continuousVoice) {
      void acquireWakeLock();
      startSilentKeepAlive();
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && contRef.current) {
        void startBgVad();
      } else if (document.visibilityState === 'visible' && contRef.current) {
        stopBgVad();
        void acquireWakeLock();
        if (!recRef.current && phase !== 'speaking' && phase !== 'processing') {
          startListening();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stopBgVad();
      try { wakeLock?.release?.(); } catch { /* ignore */ }
      try { void keepAliveCtx?.close(); } catch { /* ignore */ }
    };
  }, [continuousVoice, phase]);

  function onOrbClick() {
    unlockMobileAudio();
    if (phase === 'speaking') { stopPlayback(); startListening(); }
    else if (phase === 'listening' || phase === 'processing') { stopAllLocal(); setPhase('standby'); }
    else startListening();
  }

  async function saveSettings(patch: Record<string, unknown>) {
    try {
      const r = await api.jarvisUpdateSettings(patch);
      setSettings(r.settings);
      if (patch.wake_word !== undefined || patch.wake_word_enabled !== undefined) {
        onGlobalWakeChange(Boolean(r.settings.wake_word_enabled), r.settings.wake_word);
      }
    } catch (e: any) { setNotice(e.message); }
  }

  async function runQuickControl(action: 'volume_up' | 'volume_down' | 'mute' | 'play_pause' | 'brightness_up' | 'brightness_down' | 'lock_screen' | 'screenshot') {
    setNotice('');
    if (action === 'screenshot') { setTab('screen'); return; }
    try {
      const r: any = await api.jarvisQuickControl(action);
      setNotice(r?.message || `Done: ${action.replace('_', ' ')}`);
    } catch (e: any) {
      setNotice(`${e.message}`);
    }
  }

  async function openHistoryRun(runId: string) {
    try {
      const full = await api.jarvisGetRun(runId);
      const r: JarvisRun = full.run;
      setTab('command');
      setChat((prev) => {
        if (prev.some((m) => m.id === r.id)) return prev;
        return [
          ...prev,
          { id: `u_${r.id}`, role: 'user', content: r.prompt, at: r.started_at?.slice(11, 16) || '' },
          { id: r.id, role: 'assistant', content: r.result || 'Done.', at: r.ended_at?.slice(11, 16) || '', run: r },
        ];
      });
    } catch { /* ignore */ }
  }

  const activeVoiceLabel = (voices.find((v) => v.voice_id === voiceId)?.name || 'Neerja — Indian English / Hinglish').split('—')[0].trim();

  const tabs: Array<{ id: JarvisTab; label: string; Icon: any; badge?: string }> = [
    { id: 'command', label: 'Command', Icon: MessageSquare },
    { id: 'memory', label: 'Memory & Relations', Icon: Brain },
    { id: 'contacts', label: 'Contacts', Icon: BookUser },
    { id: 'mobile', label: 'Mobile', Icon: Smartphone },
    { id: 'whatsapp', label: 'WhatsApp', Icon: MessageCircle, badge: waPending > 0 ? String(waPending) : undefined },
    { id: 'connections', label: 'Connections', Icon: Link2 },
    { id: 'team', label: 'AI Team', Icon: Users, badge: String(agents.length || 13) },
    { id: 'control', label: 'Laptop', Icon: Monitor },
    { id: 'screen', label: 'Screen Watch', Icon: Eye },
    { id: 'automation', label: 'Automation', Icon: Workflow },
    { id: 'smarthome', label: 'Smart Home', Icon: Home },
    { id: 'security', label: 'Security', Icon: Lock },
  ];

  const filteredVoices = voices.filter((v) => voiceGender === 'all' || (v.labels?.gender || '').toLowerCase() === voiceGender);
  const stateLabel = phase === 'standby' ? 'ONLINE' : phase === 'processing' ? 'THINKING' : phase.toUpperCase();

  return (
    <div className="relative flex-1 flex flex-col min-h-0 min-w-0 w-full max-w-full overflow-hidden bg-[#050811] text-slate-100">
      {/* Continuous Animated Liquid Glass Background Layer (Mobile + Desktop/Laptop) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        <div className="jarvis-grid-bg absolute inset-0 opacity-85" />
        <div className="jarvis-orb-1 absolute -top-24 -left-20 w-72 h-72 sm:w-[28rem] sm:h-[28rem] rounded-full bg-cyan-400/30 blur-[85px]" />
        <div className="jarvis-orb-2 absolute top-1/4 -right-24 w-80 h-80 sm:w-[30rem] sm:h-[30rem] rounded-full bg-indigo-500/30 blur-[100px]" />
        <div className="jarvis-orb-3 absolute -bottom-24 left-1/4 w-72 h-72 sm:w-[28rem] sm:h-[28rem] rounded-full bg-emerald-400/22 blur-[95px]" />
        <div className="jarvis-orb-1 absolute bottom-1/3 left-1/2 w-56 h-56 sm:w-80 sm:h-80 rounded-full bg-fuchsia-500/15 blur-[95px]" />
      </div>

      {/* Unified Liquid Glass Navigation & Telemetry Strip (100% responsive on mobile & desktop) */}
      <div className="liquid-glass-bar relative z-20 shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-3 px-2.5 sm:px-4 md:px-5 border-b border-white/[0.12]">
        <div className="w-full sm:w-auto flex items-center gap-1 overflow-x-auto min-w-0">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`relative inline-flex items-center gap-1.5 px-3 py-3 text-xs font-medium whitespace-nowrap transition ${
                tab === t.id ? 'text-cyan-300' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <t.Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
              {t.badge && <span className="text-[9px] font-mono px-1.5 py-0.2 rounded-full bg-indigo-500/25 text-indigo-200">{t.badge}</span>}
              {tab === t.id && <span className="absolute bottom-0 left-2.5 right-2.5 h-[2px] rounded-full bg-gradient-to-r from-cyan-400 to-indigo-400" />}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 shrink-0 pb-1.5 sm:py-1.5">
          <div className="hidden xl:flex items-center gap-1.5 font-mono text-[10px]">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${
              phase === 'listening' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : phase === 'speaking' ? 'border-cyan-400/45 bg-cyan-500/10 text-cyan-200'
                  : phase === 'processing' ? 'border-indigo-400/45 bg-indigo-500/10 text-indigo-200'
                    : 'border-white/[0.08] bg-white/[0.03] text-slate-300'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${phase === 'listening' ? 'bg-emerald-400 animate-pulse' : phase === 'speaking' ? 'bg-cyan-300 animate-pulse' : phase === 'processing' ? 'bg-indigo-400 animate-pulse' : 'bg-emerald-400'}`} />
              {stateLabel}
            </span>
            <span className="px-2 py-1 rounded-lg bg-white/[0.03] border border-white/[0.06] text-slate-400">CPU <strong className="text-slate-100">{metrics ? `${metrics.cpu.usagePct.toFixed(0)}%` : '--%'}</strong></span>
            <span className="px-2 py-1 rounded-lg bg-white/[0.03] border border-white/[0.06] text-slate-400">RAM <strong className="text-slate-100">{metrics ? `${metrics.memory.usagePct.toFixed(0)}%` : '--%'}</strong></span>
            {metrics?.battery?.available && (
              <span className="px-2 py-1 rounded-lg bg-white/[0.03] border border-white/[0.06] text-slate-400">BAT <strong className="text-emerald-300">{metrics.battery.percent}%</strong></span>
            )}
          </div>
          <button
            onClick={() => setMobileRailOpen((s) => !s)}
            className={`lg:hidden inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border transition ${
              mobileRailOpen
                ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                : 'border-white/10 bg-white/[0.04] text-slate-300'
            }`}
            title="Voice & Quick Controls"
          >
            <Volume2 className="w-3 h-3" /> Voice
          </button>
          <button
            onClick={() => void saveSettings({ wake_word_enabled: !globalWakeEnabled, wake_word: wakeWord })}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium border transition ${
              globalWakeEnabled
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-cyan-400/40'
            }`}
          >
            <Radio className="w-3 h-3" /> {globalWakeEnabled ? 'Wake On' : 'Wake Off'}
          </button>
          <button
            onClick={handleEmergencyStop}
            className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-red-500 to-rose-500 hover:from-red-400 hover:to-rose-400 text-white font-semibold text-[11px] px-3 py-1 shadow-lg shadow-red-500/20 transition"
          >
            <OctagonX className="w-3.5 h-3.5" /> Stop
          </button>
        </div>
      </div>

      {urgentAlerts.length > 0 && (
        <div className="mx-3 sm:mx-5 mt-3 space-y-2">
          {urgentAlerts.map((al) => (
            <div key={al.id} className="aura-fade-up flex flex-col sm:flex-row sm:items-center gap-2.5 rounded-2xl border border-rose-500/60 bg-gradient-to-r from-rose-950/90 via-red-950/80 to-rose-950/90 px-4 py-3 text-xs text-rose-100 shadow-lg shadow-rose-950/50 animate-pulse">
              <div className="flex items-start gap-2.5 flex-1 min-w-0">
                <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-bold text-rose-200">
                    URGENT WHATSAPP ALERT — {al.sender_name || al.sender_phone} (+{al.sender_phone})
                  </div>
                  <div className="text-rose-100/90 break-words mt-0.5">"{al.message}"</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {al.sender_phone && (
                  <a
                    href={`tel:+${al.sender_phone.replace(/[^\d]/g, '')}`}
                    className="rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/50 px-2.5 py-1.5 font-semibold text-emerald-100"
                  >
                    Call Now
                  </a>
                )}
                {al.sender_phone && (
                  <a
                    href={`https://wa.me/${al.sender_phone.replace(/[^\d]/g, '')}`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-400/50 px-2.5 py-1.5 font-semibold text-cyan-100"
                  >
                    Open WhatsApp
                  </a>
                )}
                <button
                  onClick={async () => {
                    try {
                      const res = await api.jarvisWhatsappAckUrgent(al.id);
                      setUrgentAlerts(res.alerts || []);
                    } catch {
                      setUrgentAlerts((prev) => prev.filter((x) => x.id !== al.id));
                    }
                  }}
                  className="rounded-lg bg-rose-500/30 hover:bg-rose-500/50 border border-rose-400/50 px-2.5 py-1.5 font-semibold text-white"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTimers.length > 0 && (
        <div className="relative z-20 mx-3 sm:mx-5 mt-2 flex flex-wrap gap-2">
          {activeTimers.map((t) => {
            const remSec = Math.max(0, Math.ceil((t.due_at_ms - timerNow) / 1000));
            const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
            const ss = String(remSec % 60).padStart(2, '0');
            return (
              <div key={t.id} className="liquid-glass-pill inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-mono text-cyan-200 border-cyan-400/40">
                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
                <span>⏱️ {mm}:{ss}</span>
                <span className="text-slate-300 truncate max-w-[180px]">{t.message}</span>
              </div>
            );
          })}
        </div>
      )}

      {dueReminders.length > 0 && (
        <div className="mx-3 sm:mx-5 mt-3 space-y-2">
          {dueReminders.map((rem) => (
            <div key={rem.id} className="aura-fade-up flex flex-col sm:flex-row sm:items-center gap-2.5 rounded-2xl border border-amber-400/60 bg-gradient-to-r from-amber-950/90 via-orange-950/80 to-amber-950/90 px-4 py-3 text-xs text-amber-100 shadow-lg">
              <div className="flex items-start gap-2.5 flex-1 min-w-0">
                <AlertCircle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-bold text-amber-200">⏰ REMINDER — Time Ho Gaya Hai!</div>
                  <div className="text-amber-100/95 break-words mt-0.5">{rem.message}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {rem.phone && (
                  <a
                    href={`tel:+${rem.phone.replace(/[^\d]/g, '')}`}
                    className="rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/50 px-2.5 py-1.5 font-semibold text-emerald-100"
                  >
                    Call {rem.contact_name || 'Now'}
                  </a>
                )}
                <button
                  onClick={async () => {
                    try {
                      if (!rem.id.startsWith('lrem_')) await api.jarvisAckReminder(rem.id);
                    } catch {}
                    try {
                      const raw = localStorage.getItem('jarvis_local_reminders_v1');
                      const arr = raw ? JSON.parse(raw) : [];
                      if (Array.isArray(arr)) {
                        localStorage.setItem('jarvis_local_reminders_v1', JSON.stringify(arr.filter((x: any) => x.id !== rem.id)));
                      }
                    } catch {}
                    setDueReminders((prev) => prev.filter((x) => x.id !== rem.id));
                  }}
                  className="rounded-lg bg-amber-500/30 hover:bg-amber-500/50 border border-amber-400/50 px-2.5 py-1.5 font-semibold text-white"
                >
                  Done / Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {notice && (
        <div className="mx-5 mt-3 aura-fade-up flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="flex-1">{notice}</span>
          <button onClick={() => setNotice('')} className="text-amber-300 hover:text-white">×</button>
        </div>
      )}

      {/* ==================== COMMAND CENTER ==================== */}
      {tab === 'command' && (
        <div className="relative z-10 flex-1 min-h-0 h-full min-w-0 w-full grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Main Column: Fixed Premium Hero at top + Instagram-style scrollable Chat + Fixed Composer at bottom */}
          <div className="lg:col-span-8 xl:col-span-9 flex flex-col min-h-0 h-full min-w-0 w-full overflow-hidden">
            {/* Fixed Liquid Glass Hero Orb & Quick Actions Card */}
            <div className="relative z-20 shrink-0 px-2.5 sm:px-5 md:px-7 pt-2.5 pb-2 border-b border-white/[0.12] bg-[#06090f]/45 backdrop-blur-2xl">
              <div className="max-w-4xl w-full min-w-0 mx-auto">
                <div className="liquid-glass-card jarvis-sheen relative overflow-hidden rounded-3xl p-3.5 sm:p-5">
                  <div className="jarvis-orb-1 pointer-events-none absolute -top-16 -right-16 w-64 h-64 rounded-full bg-cyan-400/25 blur-3xl" />
                  <div className="jarvis-orb-2 pointer-events-none absolute -bottom-16 -left-16 w-56 h-56 rounded-full bg-indigo-400/25 blur-3xl" />
                  {/* Top Holographic Scanning Beam */}
                  <div className="pointer-events-none absolute top-0 inset-x-0 h-[2px] overflow-hidden">
                    <div className="jarvis-scan-line h-full w-1/2 bg-gradient-to-r from-transparent via-cyan-300 to-transparent shadow-[0_0_12px_rgba(34,211,238,0.9)]" />
                  </div>
                  {/* Subtle HUD Corner Brackets */}
                  <div className="pointer-events-none absolute top-2.5 left-2.5 w-3 h-3 border-t-2 border-l-2 border-cyan-400/45 rounded-tl-md" />
                  <div className="pointer-events-none absolute top-2.5 right-2.5 w-3 h-3 border-t-2 border-r-2 border-indigo-400/45 rounded-tr-md" />

                  <div className="relative flex flex-row items-center gap-3 sm:gap-5">
                    <div className="relative shrink-0">
                      {/* Dual Counter-Rotating Holographic Orbital Rings around Orb */}
                      <div className="jarvis-hud-ring pointer-events-none -inset-1.5 absolute rounded-full border border-dashed border-cyan-400/35" />
                      <div className="jarvis-hud-ring-reverse pointer-events-none -inset-3 absolute rounded-full border border-dotted border-indigo-400/30" />
                      <JarvisVisualizer phase={phase} audioLevel={audioLevel} onClick={onOrbClick} size="compact" />
                    </div>
                    <div className="relative flex-1 text-left space-y-1.5 min-w-0">
                      {/* Animated HUD Neural Strip Above "Hey, Himesh" */}
                      <div className="relative flex items-center gap-2 pb-0.5">
                        <span className="relative flex h-2 w-2 shrink-0">
                          <span className="jarvis-ping-ring absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.9)]" />
                        </span>
                        <span className="text-[9px] sm:text-[10px] font-mono uppercase tracking-[0.18em] text-cyan-200/90">
                          JARVIS NEURAL HUD
                        </span>
                        {/* 7-Bar Flowing Holographic Waveform */}
                        <span className="inline-flex items-center gap-[3px] h-3.5 px-1.5 py-0.5 rounded-full bg-white/[0.06] border border-cyan-400/20" aria-hidden="true">
                          {[0, 0.15, 0.3, 0.45, 0.2, 0.35, 0.1].map((delay, idx) => (
                            <span
                              key={idx}
                              style={{ animation: `jarvis-wave-bar ${phase === 'standby' ? '1.35s' : '0.65s'} ease-in-out ${delay}s infinite` }}
                              className={`w-[2px] h-full rounded-full ${
                                idx % 3 === 0 ? 'bg-cyan-300' : idx % 3 === 1 ? 'bg-indigo-300' : 'bg-emerald-300'
                              }`}
                            />
                          ))}
                        </span>
                        <span className="hidden sm:inline-block h-[1px] flex-1 bg-gradient-to-r from-cyan-400/40 via-indigo-400/25 to-transparent" />
                      </div>

                      {/* Animated Liquid Glow Ribbon Behind "Hey, Himesh" */}
                      <div className="jarvis-text-aura pointer-events-none -inset-x-2 -inset-y-1 absolute rounded-2xl bg-gradient-to-r from-cyan-400/20 via-indigo-400/20 to-emerald-400/20 blur-xl" />
                      <div className="relative flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <h3 className="jarvis-text-shimmer text-lg sm:text-2xl font-extrabold tracking-tight bg-gradient-to-r from-white via-cyan-200 to-indigo-300 bg-clip-text text-transparent drop-shadow-[0_0_16px_rgba(34,211,238,0.35)]">
                          Hey, {firstName}
                        </h3>
                        <span className="inline-flex items-end gap-0.5 h-3.5 px-1" aria-hidden="true">
                          <span className="w-0.5 h-full rounded-full bg-cyan-300/80 animate-[jarvis-eq_1.1s_ease-in-out_infinite]" />
                          <span className="w-0.5 h-full rounded-full bg-indigo-300/80 animate-[jarvis-eq_0.8s_ease-in-out_0.2s_infinite]" />
                          <span className="w-0.5 h-full rounded-full bg-emerald-300/80 animate-[jarvis-eq_1.3s_ease-in-out_0.4s_infinite]" />
                        </span>
                        <span className={`liquid-glass-pill inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full ${
                          status?.desktopAgent?.connected
                            ? 'text-cyan-200 border-cyan-400/45'
                            : 'text-slate-200'
                        }`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${status?.desktopAgent?.connected ? 'bg-cyan-400 animate-pulse' : 'bg-slate-300 animate-pulse'}`} />
                          {status?.desktopAgent?.connected ? 'PC Linked' : 'Cloud'}
                        </span>
                        <span className="liquid-glass-pill inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full text-emerald-300 border-emerald-400/40">
                          <Volume2 className="w-2.5 h-2.5" /> {activeVoiceLabel}
                        </span>
                      </div>
                      <p className="relative text-[11px] sm:text-[13px] text-slate-200/90 line-clamp-2">
                        Your Liquid Glass AI co-pilot — WhatsApp, Calls, Songs, Screen Watch aur Laptop/Mobile control ek jagah.
                      </p>
                      {(welcomeStage === 'speaking' || welcomeStage === 'autoplay_blocked' || welcomeStage === 'listening') && (
                        <div className="relative mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-cyan-400/25 bg-cyan-500/[0.08] px-2.5 py-1.5 text-[11px] text-cyan-100">
                          {welcomeStage === 'speaking' && (
                            <>
                              <span className="inline-flex items-center gap-[2px] h-3" aria-hidden="true">
                                {[0, 0.12, 0.24, 0.36, 0.18].map((d, i) => (
                                  <span
                                    key={i}
                                    style={{ animation: `jarvis-wave-bar 0.55s ease-in-out ${d}s infinite` }}
                                    className="w-[2px] h-full rounded-full bg-cyan-300"
                                  />
                                ))}
                              </span>
                              <span className="font-medium text-cyan-200">JARVIS Speaking:</span>
                              <span className="text-slate-200/90 line-clamp-1 flex-1">{welcomeBannerText}</span>
                            </>
                          )}
                          {welcomeStage === 'listening' && (
                            <>
                              <Mic className="w-3.5 h-3.5 text-emerald-300 animate-pulse shrink-0" />
                              <span className="font-medium text-emerald-200">Listening for your instruction...</span>
                            </>
                          )}
                          {welcomeStage === 'autoplay_blocked' && (
                            <>
                              <Volume2 className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                              <span className="text-slate-200 flex-1 line-clamp-1">{welcomeBannerText}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  unlockMobileAudio();
                                  void triggerWelcomeSpeech(welcomeBannerText, { fromUserTap: true });
                                }}
                                className="shrink-0 px-2.5 py-1 rounded-lg bg-cyan-400 text-slate-950 font-semibold text-[11px] hover:bg-cyan-300 transition"
                              >
                                Tap to Start Voice
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Liquid Glass Quick Action Cards */}
                  <div className="relative mt-3 grid grid-cols-2 sm:grid-cols-3 gap-1.5 sm:gap-2">
                    {QUICK_ACTIONS.map((a) => (
                      <button
                        key={a.label}
                        onClick={() => executeCommand(a.prompt, false)}
                        className="liquid-glass-pill group flex items-center gap-2 rounded-2xl hover:-translate-y-0.5 hover:bg-white/[0.16] hover:border-cyan-300/50 px-2.5 py-2 text-left transition-all duration-200"
                      >
                        <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-xl border flex items-center justify-center shrink-0 ${a.color}`}>
                          <a.Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] sm:text-xs font-semibold text-white truncate group-hover:text-cyan-200 transition">{a.label}</div>
                          <div className="text-[9px] sm:text-[10px] text-slate-400 truncate">{a.desc}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Compact Instagram-Style Scrollable Chat Feed */}
            <div className="relative z-10 flex-1 min-h-0 overflow-y-auto overflow-x-hidden min-w-0 px-2.5 sm:px-5 md:px-7 py-2.5">
              <div className="max-w-4xl w-full min-w-0 mx-auto">
                <div className="space-y-2 pb-1">
                  {chat.map((msg) => (
                    <div key={msg.id} className={`aura-fade-up flex gap-2 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                      {msg.role === 'assistant' && (
                        <div className="liquid-glass-pill w-7 h-7 rounded-full flex items-center justify-center text-cyan-200 font-bold text-[11px] shrink-0 mt-0.5">
                          J
                        </div>
                      )}
                      <div className={`group max-w-[88%] sm:max-w-[76%] break-words rounded-2xl px-3.5 py-2 text-xs sm:text-[13px] leading-snug ${
                        msg.role === 'user'
                          ? 'liquid-glass-pill rounded-br-sm bg-gradient-to-br from-cyan-500/25 to-sky-600/20 border-cyan-400/40 text-white'
                          : 'liquid-glass-card rounded-bl-sm text-slate-100'
                      }`}>
                        {msg.run?.hired_agent && (
                          <div className="mb-2 flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-400/30 text-cyan-200">
                              <CheckCircle2 className="w-2.5 h-2.5" /> {msg.run.hired_agent.name}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500">{msg.run.hired_agent.role}</span>
                          </div>
                        )}

                        <MarkdownBlock content={msg.content} />

                        {msg.run?.status === 'awaiting_confirmation' && (
                          <div className="mt-3 pt-2.5 border-t border-amber-500/20 flex flex-wrap items-center gap-2 text-xs">
                            <ShieldAlert className="w-4 h-4 text-amber-300" />
                            <span className="text-amber-200 flex-1">{msg.run.confirmation_payload?.reason}</span>
                            <button onClick={() => handleConfirm(msg.run!.id, true)} className="rounded-lg bg-amber-500 text-zinc-950 font-semibold px-3 py-1">Approve</button>
                            <button onClick={() => handleConfirm(msg.run!.id, false)} className="rounded-lg border border-white/15 px-3 py-1">Cancel</button>
                          </div>
                        )}

                        <div className="mt-2 pt-1.5 border-t border-white/[0.04] flex items-center justify-between gap-3 text-[10px] font-mono text-slate-500">
                          <span>{msg.at}</span>
                          {msg.role === 'assistant' && msg.content && (
                            <div className="flex items-center gap-3">
                              <button
                                onClick={() => {
                                  navigator.clipboard.writeText(msg.content).catch(() => {});
                                  setCopiedId(msg.id);
                                  setTimeout(() => setCopiedId(null), 1500);
                                }}
                                className="inline-flex items-center gap-1 text-slate-400 hover:text-cyan-300 transition"
                              >
                                <Copy className="w-3 h-3" /> {copiedId === msg.id ? 'Copied' : 'Copy'}
                              </button>
                              <button onClick={() => speakText(msg.content)} className="inline-flex items-center gap-1 text-slate-400 hover:text-cyan-300 transition">
                                <Volume2 className="w-3 h-3" /> Speak
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  {phase === 'processing' && (
                    <div className="flex items-center gap-2 text-xs font-mono text-cyan-300 pl-11">
                      <Sparkles className="w-3.5 h-3.5 animate-pulse" /> Hiring specialist &amp; replying...
                    </div>
                  )}
                  <div ref={endRef} />
                </div>
              </div>
            </div>

            {/* Live Transcript Pill */}
            {(phase === 'listening' || phase === 'speaking' || partialText) && (
              <div className="shrink-0 mx-3 md:mx-7 mb-2 max-w-4xl self-center w-[calc(100%-1.5rem)] md:w-[calc(100%-3.5rem)] min-w-0 flex items-center justify-between gap-2 rounded-2xl border border-cyan-500/35 bg-cyan-500/10 backdrop-blur px-3 sm:px-4 py-2 text-xs overflow-hidden">
                <span className="flex items-center gap-2 min-w-0 flex-1">
                  <span className={`w-2 h-2 shrink-0 rounded-full animate-pulse ${phase === 'listening' ? 'bg-emerald-400' : 'bg-cyan-300'}`} />
                  <span className="truncate min-w-0 text-cyan-100">{partialText || (phase === 'speaking' ? 'Speaking... tap mic to interrupt' : 'Listening...')}</span>
                </span>
                <div className="flex gap-1.5 shrink-0">
                  {phase === 'speaking' && (
                    <>
                      <button onClick={togglePausePlayback} className="rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold px-2 py-1 text-[11px]">{playbackPaused ? 'Resume' : 'Pause'}</button>
                      <button onClick={() => { stopPlayback(); startListening(); }} className="rounded-lg bg-amber-500 text-zinc-950 font-semibold px-2.5 py-1 text-[11px]">Interrupt</button>
                    </>
                  )}
                  <button onClick={() => { setContinuousVoice(false); contRef.current = false; try { localStorage.setItem('jarvis_talk_on', '0'); } catch {} stopAllLocal(); setPhase('standby'); }} className="rounded-lg bg-white/10 hover:bg-white/20 px-2 py-1">
                    <Square className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}

            {/* Liquid Glass Composer */}
            <div className="liquid-glass-bar relative z-20 shrink-0 px-2.5 sm:px-4 md:px-7 py-2 border-t border-white/[0.1]">
              <div className="liquid-glass-card max-w-4xl w-full min-w-0 mx-auto flex items-end gap-1.5 sm:gap-2 rounded-2xl focus-within:border-cyan-400/55 focus-within:shadow-[0_0_24px_rgba(34,211,238,0.18)] px-2.5 sm:px-3 py-2 transition">
                <button
                  onClick={onOrbClick}
                  className={`shrink-0 p-2 rounded-xl transition ${phase === 'listening' ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40 animate-pulse' : 'text-slate-400 hover:bg-white/[0.07] hover:text-cyan-300'}`}
                  title={phase === 'listening' ? 'Stop listening' : 'Speak command'}
                >
                  {phase === 'listening' ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <button
                  onClick={toggleHandsFree}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-2 sm:px-2.5 py-1.5 text-[11px] font-medium border transition shrink-0 ${
                    continuousVoice
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                      : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-cyan-300 hover:border-cyan-400/35'
                  }`}
                  title="Hands-free continuous voice talk (bolte raho, type nahi karna padega)"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${continuousVoice ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                  <span className="hidden sm:inline">{continuousVoice ? 'Talk On' : 'Hands-Free'}</span>
                </button>
                <textarea
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); executeCommand(undefined, true); } }}
                  placeholder={phase === 'listening' ? 'Listening... boliye' : 'Type or speak command...'}
                  className="flex-1 min-w-0 w-full resize-none bg-transparent outline-none text-sm text-white placeholder:text-slate-500 py-1.5 max-h-24 overflow-y-auto leading-snug"
                />
                <span className="hidden sm:inline shrink-0 text-[10px] font-mono text-slate-600 pr-1 pb-2">Enter ↵</span>
                <button
                  onClick={() => executeCommand(undefined, true)}
                  className="shrink-0 p-2.5 rounded-xl bg-gradient-to-br from-cyan-400 to-sky-400 hover:from-cyan-300 hover:to-sky-300 text-zinc-950 shadow-md shadow-cyan-500/20 transition"
                  title="Send"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Liquid Glass Right Rail (responsive overlay on mobile via Voice button) */}
          <aside className={`${mobileRailOpen ? 'flex fixed inset-x-2.5 bottom-3 top-16 z-50 rounded-3xl border border-cyan-400/30 shadow-2xl' : 'hidden'} lg:static lg:flex lg:col-span-4 xl:col-span-3 flex-col gap-3.5 p-3.5 sm:p-4 overflow-y-auto border-l border-white/[0.1] bg-[#080c15]/85 backdrop-blur-2xl`}>
            {/* 1. ZARA Voice Card */}
            <div className="liquid-glass-card rounded-2xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold text-white flex items-center gap-1.5"><Volume2 className="w-3.5 h-3.5 text-cyan-400" /> ZARA Voice</h4>
                <div className="flex items-center gap-1.5">
                  {mobileBattery && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/25 text-cyan-200">
                      {mobileBattery.percent}%{mobileBattery.charging ? '⚡' : ''}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={requestMobilePermissions}
                    className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/20"
                    title="Grant Microphone & Notification permissions"
                  >
                    Permissions
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-xl bg-[#080c14] border border-white/[0.06] text-[10px]">
                {(['all', 'female', 'male'] as VoiceGenderFilter[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setVoiceGender(g)}
                    className={`py-1.5 rounded-lg capitalize transition ${
                      voiceGender === g ? 'bg-cyan-500/20 text-cyan-200 font-semibold border border-cyan-400/35' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <select
                value={voiceId}
                onChange={(e) => setVoiceId(e.target.value)}
                className="w-full rounded-xl bg-[#080c14] border border-white/10 px-3 py-2 text-[11px] text-slate-100 outline-none focus:border-cyan-400/50"
              >
                {filteredVoices.map((v) => (
                  <option key={v.voice_id} value={v.voice_id}>{v.name}</option>
                ))}
              </select>
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span className="font-mono">Speed {voiceSpeed.toFixed(2)}x</span>
                <input type="range" min={0.75} max={1.2} step={0.05} value={voiceSpeed} onChange={(e) => setVoiceSpeed(Number(e.target.value))} className="w-28" />
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span className="font-mono">Stability {voiceStability.toFixed(2)}</span>
                <input type="range" min={0} max={1} step={0.05} value={voiceStability} onChange={(e) => setVoiceStability(Number(e.target.value))} className="w-28" />
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span className="font-mono">Volume {Math.round(voiceVolume * 100)}%</span>
                <input type="range" min={0} max={1} step={0.05} value={voiceVolume} onChange={(e) => {
                  const v = Number(e.target.value);
                  setVoiceVolume(v);
                  if (audioRef.current) audioRef.current.volume = v;
                }} className="w-28" />
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span>ElevenLabs Mode</span>
                <select
                  value={voiceModelId}
                  onChange={(e) => setVoiceModelId(e.target.value as 'eleven_multilingual_v2' | 'eleven_flash_v2_5')}
                  className="rounded-lg bg-[#080c14] border border-white/10 px-2 py-1 text-[10px] text-slate-200 outline-none"
                >
                  <option value="eleven_multilingual_v2">Multilingual v2 (HQ)</option>
                  <option value="eleven_flash_v2_5">Flash v2.5 (Fast)</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span>Mic Language</span>
                <select
                  value={lang}
                  onChange={(e) => {
                    const nextLang = e.target.value as 'en' | 'hi' | 'hinglish';
                    setLang(nextLang);
                    void saveSettings({ language: nextLang });
                  }}
                  className="rounded-lg bg-[#080c14] border border-white/10 px-2 py-1 text-[10px] text-slate-200 outline-none"
                >
                  <option value="hinglish">Hinglish (en-IN)</option>
                  <option value="hi">Hindi (hi-IN)</option>
                  <option value="en">English (en-IN)</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button onClick={() => runTrial('hi')} className="rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] hover:border-cyan-400/40 py-1.5 text-[11px] font-medium transition">Trial HI</button>
                <button onClick={() => runTrial('en')} className="rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] hover:border-cyan-400/40 py-1.5 text-[11px] font-medium transition">Trial EN</button>
                <button
                  onClick={async () => {
                    await saveSettings({ voice_id: voiceId, voice_model_id: voiceModelId, language: lang, voice_speed: voiceSpeed, voice_stability: voiceStability, voice_volume: voiceVolume });
                    await api.updateProfile({ voice_name: voiceId }).catch(() => {});
                    setVoiceStatusMsg('Saved ✓');
                    setTimeout(() => setVoiceStatusMsg(''), 2500);
                  }}
                  className="rounded-xl bg-gradient-to-r from-cyan-400 to-sky-400 hover:from-cyan-300 hover:to-sky-300 text-zinc-950 py-1.5 text-[11px] font-semibold transition"
                >
                  Save
                </button>
              </div>
              {voiceStatusMsg && <div className="text-[10px] font-mono text-emerald-300 text-center">{voiceStatusMsg}</div>}
            </div>

            {/* 2. Quick Controls */}
            <div className="liquid-glass-card rounded-2xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-white">Quick Controls</h4>
                <button onClick={() => setTab('control')} className="text-[11px] text-cyan-400 hover:text-cyan-300 transition">All →</button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <button onClick={() => runQuickControl('volume_up')} className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.07] hover:border-cyan-400/35 py-2 transition"><Volume2 className="w-3.5 h-3.5 text-cyan-300" /> Vol +</button>
                <button onClick={() => runQuickControl('volume_down')} className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.07] hover:border-cyan-400/35 py-2 transition"><Volume1 className="w-3.5 h-3.5 text-cyan-300" /> Vol −</button>
                <button onClick={() => runQuickControl('mute')} className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.07] hover:border-cyan-400/35 py-2 transition"><VolumeX className="w-3.5 h-3.5 text-slate-300" /> Mute</button>
                <button onClick={() => runQuickControl('play_pause')} className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.07] hover:border-cyan-400/35 py-2 transition"><Play className="w-3.5 h-3.5 text-emerald-300" /> Play</button>
                <button onClick={() => runQuickControl('brightness_up')} className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.07] hover:border-cyan-400/35 py-2 transition"><Sun className="w-3.5 h-3.5 text-amber-300" /> Bright +</button>
                <button onClick={() => runQuickControl('brightness_down')} className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.07] hover:border-cyan-400/35 py-2 transition"><Moon className="w-3.5 h-3.5 text-indigo-300" /> Bright −</button>
                <button onClick={() => runQuickControl('screenshot')} className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.07] hover:border-cyan-400/35 py-2 transition"><Camera className="w-3.5 h-3.5 text-sky-300" /> Screen</button>
                <button onClick={() => runQuickControl('lock_screen')} className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.07] hover:border-red-400/35 py-2 transition"><LockKeyhole className="w-3.5 h-3.5 text-rose-300" /> Lock</button>
              </div>
            </div>

            {/* 3. Recent Activity & Memory */}
            <div className="liquid-glass-card rounded-2xl p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-white flex items-center gap-1.5"><Activity className="w-3.5 h-3.5 text-cyan-400" /> Recent Activity</h4>
                {onNavigate && (
                  <button onClick={() => onNavigate('memory')} className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/20 transition">
                    <Brain className="w-3 h-3" /> {memoryCount}
                  </button>
                )}
              </div>
              {runs.length === 0 ? (
                <div className="text-[11px] text-slate-500">No tasks executed yet</div>
              ) : (
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                  {runs.slice(0, 6).map((r) => (
                    <button
                      key={r.id}
                      onClick={() => openHistoryRun(r.id)}
                      className="w-full text-left rounded-xl bg-[#080c14] border border-white/[0.05] hover:border-cyan-400/30 px-2.5 py-2 text-[11px] transition"
                    >
                      <div className="truncate text-slate-200">{r.prompt}</div>
                      <div className="flex items-center justify-between font-mono text-[10px] text-slate-500 mt-0.5">
                        <span className="truncate">{r.hired_agent?.name || r.selected_agents?.[0] || 'JARVIS'}</span>
                        <span className={`inline-flex items-center gap-1 ${r.status === 'completed' ? 'text-emerald-400' : 'text-amber-400'}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${r.status === 'completed' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                          {r.status}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ==================== OTHER TABS ==================== */}
      {tab !== 'command' && (
        <div className="flex-1 overflow-y-auto p-5 md:p-6">
          {tab === 'team' && (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5 max-w-6xl mx-auto">
              {agents.map((a) => (
                <div key={a.id} className="aura-fade-up rounded-2xl border border-white/[0.08] bg-[#0f1624]/85 p-4 space-y-2.5 flex flex-col hover:border-cyan-400/35 transition shadow-lg shadow-black/20">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm text-white">{a.name}</div>
                      <div className="text-[11px] font-mono text-cyan-300">{a.role}</div>
                    </div>
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 text-emerald-300">{a.status}</span>
                  </div>
                  <p className="text-xs text-slate-400 flex-1">{a.description}</p>
                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-[11px] font-mono text-slate-500">
                    <span>Runs: {a.totalRuns}</span>
                    <button onClick={() => { setTab('command'); setInput(`[${a.name}] `); }} className="text-cyan-400 hover:text-cyan-300 transition">Hire →</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {tab === 'memory' && <JarvisMemoryPanel />}
          {tab === 'contacts' && <JarvisContactsPanel />}
          {tab === 'mobile' && <JarvisMobileOperatorPanel onRunPrompt={(p) => { setTab('command'); void executeCommand(p, true); }} />}
          {tab === 'whatsapp' && <div className="max-w-5xl mx-auto"><JarvisWhatsAppPanel onPendingChange={setWaPending} /></div>}
          {tab === 'connections' && <div className="max-w-6xl mx-auto"><JarvisConnectionsPanel /></div>}
          {tab === 'control' && <div className="max-w-5xl mx-auto"><JarvisSystemPanel onNotice={setNotice} /></div>}
          {tab === 'screen' && <div className="max-w-5xl mx-auto"><JarvisScreenPanel language={lang} screenCtrl={screenCtrl} /></div>}
          {tab === 'automation' && <div className="max-w-5xl mx-auto"><JarvisAutomationPanel /></div>}
          {tab === 'smarthome' && <div className="max-w-5xl mx-auto"><JarvisSmartHomePanel /></div>}
          {tab === 'security' && (
            <div className="max-w-5xl mx-auto">
              <JarvisSecurityPanel
                permissions={settings?.desktop_permissions || DEFAULT_PERMS}
                onUpdatePerms={async (next) => { await saveSettings({ desktop_permissions: next }); loadAll(); }}
                onEmergencyStop={handleEmergencyStop}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
