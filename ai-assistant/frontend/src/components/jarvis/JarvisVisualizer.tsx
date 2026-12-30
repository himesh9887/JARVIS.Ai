import type { JarvisPhase } from '../../types';

interface JarvisVisualizerProps {
  phase: JarvisPhase;
  audioLevel: number; // 0..1 real mic analyser level
  onClick: () => void;
  size?: 'compact' | 'large';
}

const PHASE_META: Record<JarvisPhase, { label: string; outer: string; mid: string; halo: string; core: string }> = {
  standby: {
    label: 'IDLE',
    outer: 'border-t-cyan-400/90 border-r-cyan-400/20',
    mid: 'border-r-indigo-400/80 border-b-indigo-400/20',
    halo: 'bg-cyan-500/15',
    core: 'from-cyan-300/85 via-sky-500/65 to-indigo-950 shadow-[0_0_28px_rgba(34,211,238,0.38)]',
  },
  listening: {
    label: 'LISTENING',
    outer: 'border-t-emerald-400 border-r-emerald-300/30',
    mid: 'border-r-cyan-400 border-b-emerald-400/25',
    halo: 'bg-emerald-500/25',
    core: 'from-emerald-300/95 via-cyan-500/70 to-slate-950 shadow-[0_0_36px_rgba(16,185,129,0.58)]',
  },
  processing: {
    label: 'THINKING',
    outer: 'border-t-indigo-400 border-r-purple-400/40',
    mid: 'border-r-cyan-400 border-b-purple-400/30',
    halo: 'bg-indigo-500/25',
    core: 'from-indigo-300/95 via-purple-500/70 to-slate-950 shadow-[0_0_36px_rgba(129,140,248,0.55)]',
  },
  speaking: {
    label: 'SPEAKING',
    outer: 'border-t-cyan-300 border-r-sky-300/40',
    mid: 'border-r-blue-400 border-b-cyan-400/30',
    halo: 'bg-cyan-400/25',
    core: 'from-cyan-200/95 via-sky-500/75 to-indigo-950 shadow-[0_0_40px_rgba(34,211,238,0.65)]',
  },
  confirm: {
    label: 'CONFIRM',
    outer: 'border-t-amber-400 border-r-orange-400/35',
    mid: 'border-r-rose-400 border-b-amber-400/25',
    halo: 'bg-amber-500/22',
    core: 'from-amber-300/95 via-orange-500/70 to-slate-950 shadow-[0_0_34px_rgba(245,158,11,0.5)]',
  },
  stopped: {
    label: 'STOPPED',
    outer: 'border-t-red-500 border-r-red-400/30',
    mid: 'border-r-rose-500/70 border-b-red-500/20',
    halo: 'bg-red-500/18',
    core: 'from-red-400/90 via-red-800/70 to-slate-950 shadow-[0_0_28px_rgba(239,68,68,0.42)]',
  },
};

export default function JarvisVisualizer({ phase, audioLevel, onClick, size = 'compact' }: JarvisVisualizerProps) {
  const m = PHASE_META[phase];
  const outerPx = size === 'large' ? 'w-32 h-32' : 'w-[84px] h-[84px]';
  const midPx = size === 'large' ? 'w-[104px] h-[104px]' : 'w-[68px] h-[68px]';
  const innerPx = size === 'large' ? 'w-[82px] h-[82px]' : 'w-[54px] h-[54px]';
  const corePx = size === 'large' ? 'w-16 h-16' : 'w-[42px] h-[42px]';
  const scale = phase === 'listening' ? 1 + Math.min(0.24, audioLevel * 0.42) : phase === 'speaking' ? 1.09 : 1;
  const speed = phase === 'processing' ? '1.6s' : phase === 'listening' ? '2.4s' : phase === 'speaking' ? '2.8s' : '9s';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative ${outerPx} rounded-full flex items-center justify-center shrink-0 focus:outline-none group cursor-pointer transition-transform duration-200 hover:scale-[1.04]`}
      title={phase === 'speaking' ? 'Click to interrupt' : phase === 'listening' ? 'Click to stop listening' : 'Click to talk'}
    >
      {/* Ambient radial glow */}
      <span className={`absolute -inset-2 rounded-full blur-xl transition-colors duration-500 ${m.halo}`} />
      {/* 3 Rotating glass orbital rings */}
      <span
        className={`absolute inset-0 rounded-full border border-white/[0.08] ${m.outer} animate-spin`}
        style={{ animationDuration: speed }}
      />
      <span
        className={`absolute ${midPx} rounded-full border border-white/[0.05] ${m.mid} animate-spin`}
        style={{ animationDuration: '6s', animationDirection: 'reverse' }}
      />
      <span
        className={`absolute ${innerPx} rounded-full border border-cyan-400/15 border-b-cyan-300/75 animate-spin`}
        style={{ animationDuration: '4.5s' }}
      />
      {/* Active pulse halo */}
      <span
        className={`absolute ${corePx} rounded-full border border-cyan-300/40 ${phase !== 'standby' ? 'animate-ping' : ''}`}
        style={{ animationDuration: '2s' }}
      />
      {/* Multi-layered luminous core */}
      <span
        className={`relative z-10 ${corePx} rounded-full bg-gradient-to-br border border-white/35 transition-transform duration-150 flex items-center justify-center ${m.core}`}
        style={{ transform: `scale(${scale})` }}
      >
        <span className="w-2.5 h-2.5 rounded-full bg-white/85 blur-[1px]" />
      </span>
    </button>
  );
}
