import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Square, Volume2, VolumeX, Loader2, Radio, X } from 'lucide-react';

export interface ActiveAudio {
  url: string;
  label: string;
  provider: string;
  modelId?: string;
}

interface AudioPlayerBarProps {
  audio: ActiveAudio | null;
  loading: boolean;
  notice?: string;
  dark: boolean;
  onStop: () => void;
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function AudioPlayerBar({ audio, loading, notice, dark, onStop }: AudioPlayerBarProps) {
  const elRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    const el = elRef.current;
    if (!el || !audio?.url) return;
    el.src = audio.url;
    el.playbackRate = speed;
    el.volume = muted ? 0 : volume;
    el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    setCurrentTime(0);
    setDuration(0);
  }, [audio?.url]);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.volume = muted ? 0 : volume;
  }, [volume, muted]);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.playbackRate = speed;
  }, [speed]);

  if (!audio && !loading && !notice) return null;

  const togglePlay = () => {
    const el = elRef.current;
    if (!el || !audio?.url) return;
    if (el.paused) {
      el.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const stop = () => {
    const el = elRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setPlaying(false);
    onStop();
  };

  return (
    <div className={`px-3 md:px-4 py-2 border-t ${dark ? 'border-zinc-800/80 bg-zinc-900/90 text-zinc-200' : 'border-zinc-200 bg-zinc-100 text-zinc-800'}`}>
      <audio
        ref={elRef}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        className="hidden"
      />
      <div className="max-w-3xl mx-auto flex flex-wrap items-center gap-2.5 text-xs">
        {loading ? (
          <div className="flex items-center gap-2 text-cyan-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span className="font-medium">Generating ElevenLabs voice stream...</span>
          </div>
        ) : audio ? (
          <>
            <button
              onClick={togglePlay}
              className="w-7 h-7 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-zinc-950 flex items-center justify-center shrink-0"
              title={playing ? 'Pause' : 'Play'}
            >
              {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={stop}
              className="p-1.5 rounded-lg hover:bg-zinc-700/40 text-zinc-400 hover:text-zinc-100"
              title="Stop audio"
            >
              <Square className="w-3.5 h-3.5" />
            </button>

            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 font-mono text-[10px] shrink-0">
              <Radio className="w-3 h-3" /> {audio.provider}
            </span>

            <span className="truncate max-w-[140px] sm:max-w-[200px] text-zinc-400">{audio.label}</span>

            <div className="flex-1 min-w-[100px] flex items-center gap-2">
              <span className="font-mono text-[10px] text-zinc-400 w-8 text-right">{fmtTime(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={duration || 1}
                step={0.1}
                value={Math.min(currentTime, duration || 1)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (elRef.current) elRef.current.currentTime = val;
                  setCurrentTime(val);
                }}
                className="flex-1 accent-cyan-400 h-1 cursor-pointer"
                aria-label="Seek audio"
              />
              <span className="font-mono text-[10px] text-zinc-400 w-8">{fmtTime(duration)}</span>
            </div>

            <select
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className={`rounded-lg px-1.5 py-0.5 text-[11px] font-mono border outline-none ${dark ? 'bg-zinc-950 border-zinc-700' : 'bg-white border-zinc-300'}`}
              title="Playback speed"
            >
              <option value={0.75}>0.75x</option>
              <option value={1}>1x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
            </select>

            <div className="hidden sm:flex items-center gap-1.5">
              <button onClick={() => setMuted((m) => !m)} className="text-zinc-400 hover:text-cyan-400" title={muted ? 'Unmute' : 'Mute'}>
                {muted || volume === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }}
                className="w-16 accent-cyan-400 h-1 cursor-pointer"
                aria-label="Volume"
              />
            </div>
          </>
        ) : null}

        {notice && (
          <span className="text-[11px] text-amber-300 ml-auto truncate max-w-[320px]">{notice}</span>
        )}
        {(audio || notice) && !loading && (
          <button onClick={stop} className="p-1 text-zinc-500 hover:text-zinc-200 ml-auto" title="Dismiss player">
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
