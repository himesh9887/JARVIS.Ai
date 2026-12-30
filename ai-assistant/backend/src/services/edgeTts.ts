import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanTextForSpeech } from './elevenlabs.js';

const execFileAsync = promisify(execFile);

export interface NeuralVoiceOption {
  voice_id: string;
  name: string;
  label: string;
  locale: string;
  category: string;
  provider: 'edge';
  preview_url: null;
  labels: {
    gender: 'female' | 'male';
    locale: string;
    language: string;
    description: string;
  };
}

export const DEFAULT_EDGE_FEMALE_VOICE = 'en-IN-NeerjaNeural';
export const FALLBACK_HINDI_FEMALE_VOICE = 'hi-IN-SwaraNeural';
export const FALLBACK_HINDI_MALE_VOICE = 'hi-IN-MadhurNeural';

// Exact curated voices from ZARA (c:\Users\asus\OneDrive\Desktop\Zara\app\voice\tts.py)
export const ZARA_EDGE_VOICES: NeuralVoiceOption[] = [
  {
    voice_id: 'en-IN-NeerjaNeural',
    name: 'Neerja — Indian English / Hinglish',
    label: 'Neerja — Indian English / Hinglish',
    locale: 'en-IN',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'female', locale: 'en-IN', language: 'hi,en,hinglish', description: 'ZARA Default · Natural Hinglish & English' },
  },
  {
    voice_id: 'hi-IN-SwaraNeural',
    name: 'Swara — Hindi (Natural)',
    label: 'Swara — Hindi (Natural)',
    locale: 'hi-IN',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'female', locale: 'hi-IN', language: 'hi', description: 'Natural Hindi Female' },
  },
  {
    voice_id: 'en-IN-PrabhatNeural',
    name: 'Prabhat — Indian English / Hinglish',
    label: 'Prabhat — Indian English / Hinglish',
    locale: 'en-IN',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'male', locale: 'en-IN', language: 'hi,en,hinglish', description: 'Indian English & Hinglish Male' },
  },
  {
    voice_id: 'hi-IN-MadhurNeural',
    name: 'Madhur — Hindi (Natural)',
    label: 'Madhur — Hindi (Natural)',
    locale: 'hi-IN',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'male', locale: 'hi-IN', language: 'hi', description: 'Natural Hindi Male' },
  },
  {
    voice_id: 'en-US-AriaNeural',
    name: 'Aria — US English (Warm)',
    label: 'Aria — US English (Warm)',
    locale: 'en-US',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'female', locale: 'en-US', language: 'en', description: 'US English Warm Female' },
  },
  {
    voice_id: 'en-US-AvaNeural',
    name: 'Ava — US English (Expressive)',
    label: 'Ava — US English (Expressive)',
    locale: 'en-US',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'female', locale: 'en-US', language: 'en', description: 'US English Expressive Female' },
  },
  {
    voice_id: 'en-US-GuyNeural',
    name: 'Guy — US English (Clear)',
    label: 'Guy — US English (Clear)',
    locale: 'en-US',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'male', locale: 'en-US', language: 'en', description: 'US English Clear Male' },
  },
  {
    voice_id: 'en-US-ChristopherNeural',
    name: 'Christopher — US English (Calm)',
    label: 'Christopher — US English (Calm)',
    locale: 'en-US',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'male', locale: 'en-US', language: 'en', description: 'US English Calm Male' },
  },
  {
    voice_id: 'en-GB-SoniaNeural',
    name: 'Sonia — British English',
    label: 'Sonia — British English',
    locale: 'en-GB',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'female', locale: 'en-GB', language: 'en', description: 'British English Female' },
  },
  {
    voice_id: 'en-GB-RyanNeural',
    name: 'Ryan — British English',
    label: 'Ryan — British English',
    locale: 'en-GB',
    category: 'zara-neural',
    provider: 'edge',
    preview_url: null,
    labels: { gender: 'male', locale: 'en-GB', language: 'en', description: 'British English Male' },
  },
];

const _audioCache = new Map<string, Buffer>();

export function isEdgeVoiceId(voiceId?: string): boolean {
  if (!voiceId) return true; // default to ZARA Edge Neural!
  return /Neural$/i.test(voiceId) || ZARA_EDGE_VOICES.some((v) => v.voice_id === voiceId);
}

function speedToRatePercent(speed = 1.0): string {
  const clamped = Math.max(0.6, Math.min(1.8, speed));
  const pct = Math.round((clamped - 1.0) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

function resolveEffectiveEdgeVoice(text: string, requested?: string): string {
  let effective = requested && isEdgeVoiceId(requested) ? requested : DEFAULT_EDGE_FEMALE_VOICE;
  // Auto-switch English voice -> matching-gender Hindi Neural voice for Devanagari text (exact ZARA behavior!)
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const isMale = /prabhat|madhur|guy|christopher|ryan|andrew|brian|eric|roger|steffan/i.test(effective);
  if (hasDevanagari && !effective.toLowerCase().startsWith('hi-in')) {
    effective = isMale ? FALLBACK_HINDI_MALE_VOICE : FALLBACK_HINDI_FEMALE_VOICE;
  }
  return effective;
}

async function runEdgeTtsOnce(text: string, voice: string, rateStr: string): Promise<Buffer> {
  const tmpFile = path.join(os.tmpdir(), `zara-edge-${crypto.randomUUID()}.mp3`);
  try {
    await execFileAsync(
      'python',
      ['-m', 'edge_tts', '--voice', voice, `--rate=${rateStr}`, '--text', text, '--write-media', tmpFile],
      { timeout: 18000, windowsHide: true }
    );
    const buf = await fs.promises.readFile(tmpFile);
    if (!buf || buf.length === 0) throw new Error('Edge TTS returned empty audio.');
    return buf;
  } finally {
    try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch { /* ignore */ }
  }
}

export async function synthesizeEdgeSpeech(opts: {
  text: string;
  voiceId?: string;
  speed?: number;
}): Promise<{ buffer: Buffer; voiceId: string; charCount: number }> {
  const cleanText = cleanTextForSpeech(opts.text);
  if (!cleanText) throw new Error('No speakable text provided.');

  const voice = resolveEffectiveEdgeVoice(cleanText, opts.voiceId);
  const rateStr = speedToRatePercent(opts.speed ?? 1.0);
  const cacheKey = `${voice}|${rateStr}|${cleanText}`;

  const cached = _audioCache.get(cacheKey);
  if (cached) return { buffer: cached, voiceId: voice, charCount: cleanText.length };

  let buffer: Buffer;
  try {
    buffer = await runEdgeTtsOnce(cleanText, voice, rateStr);
  } catch {
    // Fallback to matching-gender alternate Indian voice (exact ZARA behavior!)
    const isMale = /prabhat|madhur|guy|christopher|ryan/i.test(voice);
    const alt = voice.toLowerCase().startsWith('hi-in')
      ? (isMale ? 'en-IN-PrabhatNeural' : 'en-IN-NeerjaNeural')
      : (isMale ? 'hi-IN-MadhurNeural' : 'hi-IN-SwaraNeural');
    buffer = await runEdgeTtsOnce(cleanText, alt, rateStr);
  }

  // Keep small LRU cache (max 40 clips) for instant repeat trials & greetings
  if (cleanText.length < 240) {
    if (_audioCache.size >= 40) {
      const firstKey = _audioCache.keys().next().value;
      if (firstKey) _audioCache.delete(firstKey);
    }
    _audioCache.set(cacheKey, buffer);
  }

  return { buffer, voiceId: voice, charCount: cleanText.length };
}
