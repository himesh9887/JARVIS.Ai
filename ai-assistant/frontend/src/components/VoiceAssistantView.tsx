import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff, Volume2, Square, Radio, Loader2, AlertCircle } from 'lucide-react';
import { api, streamChat, synthesizeTts } from '../services/api';
import { speakWithBrowserVoice } from '../utils/browserVoice';
import type { UserProfile, VoiceOption, VoiceStatus } from '../types';

interface TranscriptItem {
  role: 'user' | 'assistant';
  text: string;
  at: string;
}

export default function VoiceAssistantView({ profile, modelId, providerId, modelName }: {
  profile: UserProfile;
  modelId?: string;
  providerId?: string;
  modelName?: string;
}) {
  const [phase, setPhase] = useState<'idle' | 'listening' | 'thinking' | 'speaking'>('idle');
  const [lang, setLang] = useState<'en' | 'hi'>(profile.preferred_language === 'hi' ? 'hi' : 'en');
  const [handsFree, setHandsFree] = useState(true);
  const [voiceId, setVoiceId] = useState(profile.voice_name || '');
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [partialText, setPartialText] = useState('');
  const [notice, setNotice] = useState('');
  const [convId, setConvId] = useState<string | undefined>(undefined);

  const activeRef = useRef(false);
  const recRef = useRef<any>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    api.voiceStatus().then((st) => {
      setVoiceStatus(st);
      if (st.elevenlabsConfigured) {
        api.voiceVoices().then((v) => setVoices(v.voices || [])).catch(() => {});
      }
    }).catch(() => {});
    return () => { stopAll(); };
  }, []);

  function stopPlayback() {
    abortRef.current?.abort();
    abortRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  function stopAll() {
    activeRef.current = false;
    try { recRef.current?.stop(); } catch { /* ignore */ }
    stopPlayback();
    setPhase('idle');
    setPartialText('');
  }

  async function speakReply(text: string) {
    setPhase('speaking');
    stopPlayback();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const afterSpeak = () => {
      if (activeRef.current && handsFree) {
        startListening();
      } else {
        setPhase('idle');
      }
    };

    try {
      const res = await synthesizeTts({ text, voiceId: voiceId || undefined }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const url = URL.createObjectURL(res.blob);
      urlRef.current = url;
      const el = audioRef.current || new Audio();
      audioRef.current = el;
      el.src = url;
      el.onended = () => {
        URL.revokeObjectURL(url);
        urlRef.current = null;
        afterSpeak();
      };
      el.onerror = () => afterSpeak();
      await el.play();
    } catch (err: any) {
      if (ctrl.signal.aborted) return;
      setNotice(`Using browser voice fallback (${err?.message || 'ElevenLabs unavailable'})`);
      if ('speechSynthesis' in window) {
        speakWithBrowserVoice({ text: text.replace(/[#*`]/g, '').slice(0, 1200), lang, onEnd: afterSpeak, onError: afterSpeak });
      } else {
        afterSpeak();
      }
    }
  }

  async function handleUserUtterance(text: string) {
    setPartialText('');
    setTranscript((prev) => [...prev, { role: 'user', text, at: new Date().toLocaleTimeString() }]);
    setPhase('thinking');

    let reply = '';
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    await streamChat(
      { conversationId: convId, content: text, providerId, modelName, personalityId: 'friendly' },
      {
        onMeta: (d) => { if (d.conversationId) setConvId(d.conversationId); },
        onToken: (tok) => { reply += tok; },
        onError: (err) => { reply = `Error: ${err}`; setNotice(err); },
      },
      ctrl.signal
    );

    if (ctrl.signal.aborted) return;
    if (!reply.trim()) {
      setPhase('idle');
      return;
    }
    setTranscript((prev) => [...prev, { role: 'assistant', text: reply, at: new Date().toLocaleTimeString() }]);
    await speakReply(reply);
  }

  function startListening() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setNotice('Speech-to-Text requires Chrome or Edge browser with microphone permission.');
      setPhase('idle');
      return;
    }
    stopPlayback();
    activeRef.current = true;
    setNotice('');

    const rec = new SR();
    rec.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    rec.interimResults = true;
    rec.continuous = false;
    recRef.current = rec;

    let finalStr = '';
    rec.onstart = () => setPhase('listening');
    rec.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalStr += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      setPartialText(interim || finalStr);
    };
    rec.onerror = (e: any) => {
      setNotice(`Microphone / STT: ${e.error}`);
      setPhase('idle');
    };
    rec.onend = () => {
      if (finalStr.trim() && activeRef.current) {
        void handleUserUtterance(finalStr.trim());
      } else if (activeRef.current && phase === 'listening') {
        setPhase('idle');
      }
    };
    try { rec.start(); } catch { setPhase('idle'); }
  }

  function interruptAndSpeak() {
    stopPlayback();
    startListening();
  }

  const orbColor =
    phase === 'listening' ? 'from-emerald-400 to-cyan-500 scale-110 shadow-emerald-500/40'
      : phase === 'thinking' ? 'from-indigo-400 to-purple-500 animate-pulse shadow-indigo-500/40'
        : phase === 'speaking' ? 'from-cyan-400 to-blue-500 scale-105 shadow-cyan-500/50'
          : 'from-zinc-700 to-zinc-800 shadow-zinc-900/50';

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 flex flex-col items-center gap-6">
      <div className="text-center space-y-1 max-w-xl">
        <h2 className="text-xl font-bold flex items-center justify-center gap-2">
          <Radio className="w-5 h-5 text-cyan-400" /> Real-Time Voice Assistant
        </h2>
        <p className="text-xs text-zinc-400">
          Speak naturally using Web Speech STT + ElevenLabs Streaming TTS ({voiceStatus?.elevenlabsConfigured ? voiceStatus.modelId : 'Browser Fallback'}).
          {modelId ? '' : ' Configure an AI provider key in backend/.env for live AI replies.'}
        </p>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
        <select value={lang} onChange={(e) => setLang(e.target.value as 'en' | 'hi')} className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2">
          <option value="en">English (en-IN)</option>
          <option value="hi">Hindi (hi-IN)</option>
        </select>
        {voices.length > 0 && (
          <select value={voiceId} onChange={(e) => setVoiceId(e.target.value)} className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 max-w-[200px]">
            <option value="">Auto voice</option>
            {voices.map((v) => <option key={v.voice_id} value={v.voice_id}>{v.name}</option>)}
          </select>
        )}
        <label className="flex items-center gap-1.5 cursor-pointer text-zinc-300">
          <input type="checkbox" checked={handsFree} onChange={(e) => setHandsFree(e.target.checked)} className="accent-cyan-400" />
          Hands-free loop
        </label>
      </div>

      {/* Orb */}
      <div className="py-4 flex flex-col items-center gap-4">
        <button
          onClick={phase === 'speaking' ? interruptAndSpeak : phase === 'idle' ? startListening : stopAll}
          className={`w-36 h-36 rounded-full bg-gradient-to-br shadow-2xl transition-all duration-300 flex items-center justify-center ${orbColor}`}
          title="Click to start, interrupt, or stop voice conversation"
        >
          {phase === 'thinking' ? <Loader2 className="w-12 h-12 text-white animate-spin" />
            : phase === 'speaking' ? <Volume2 className="w-12 h-12 text-white" />
              : phase === 'listening' ? <Mic className="w-12 h-12 text-zinc-950" />
                : <MicOff className="w-12 h-12 text-zinc-300" />}
        </button>
        <div className="text-sm font-semibold capitalize tracking-wide">
          {phase === 'idle' ? 'Tap orb to talk' : phase === 'listening' ? 'Listening...' : phase === 'thinking' ? 'Thinking...' : 'Speaking (tap to interrupt)'}
        </div>
        {partialText && <div className="text-xs text-cyan-300 max-w-md text-center italic">“{partialText}”</div>}

        <div className="flex gap-2">
          {phase === 'speaking' && (
            <button onClick={interruptAndSpeak} className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs px-4 py-2">
              <Mic className="w-3.5 h-3.5" /> Interrupt &amp; Speak
            </button>
          )}
          {phase !== 'idle' && (
            <button onClick={stopAll} className="inline-flex items-center gap-1.5 rounded-xl bg-red-500 hover:bg-red-400 text-white font-semibold text-xs px-4 py-2">
              {phase === 'speaking' ? <Square className="w-3.5 h-3.5" /> : <PhoneOff className="w-3.5 h-3.5" />} End Session
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs px-4 py-2.5 max-w-xl">
          <AlertCircle className="w-4 h-4 shrink-0" /> <span>{notice}</span>
        </div>
      )}

      {/* ConvAI architecture note */}
      <div className="w-full max-w-2xl rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 py-2.5 text-[11px] text-zinc-400">
        Duplex ElevenLabs Conversational AI (ConvAI WebSocket):{' '}
        <span className="font-mono text-zinc-300">
          {voiceStatus?.conversationalAgentConfigured ? 'Ready (GET /api/voice/convai/session)' : 'Pending ELEVENLABS_CONVAI_AGENT_ID in backend/.env'}
        </span>
      </div>

      {/* Live Transcript */}
      <div className="w-full max-w-2xl space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Live Transcript</div>
        {transcript.length === 0 && <div className="text-xs text-zinc-500 rounded-xl border border-dashed border-zinc-800 p-5 text-center">Your voice conversation transcript will appear here.</div>}
        {transcript.map((t, i) => (
          <div key={i} className={`rounded-xl p-3 text-xs border ${t.role === 'user' ? 'bg-cyan-500/10 border-cyan-500/20 ml-8' : 'bg-zinc-900 border-zinc-800 mr-8'}`}>
            <div className="flex items-center justify-between text-[10px] text-zinc-500 mb-1">
              <span className="font-semibold uppercase">{t.role === 'user' ? 'You' : 'AURA AI'}</span>
              <span className="font-mono">{t.at}</span>
            </div>
            <div className="whitespace-pre-wrap">{t.text}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
