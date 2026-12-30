import { env } from '../config/env.js';
import { getDb } from '../database/db.js';
import { newId } from '../utils/crypto.js';

const ELEVENLABS_BASE = 'https://api.elevenlabs.io/v1';

export interface ElevenLabsVoice {
  voice_id: string;
  name: string;
  category: string;
  preview_url: string | null;
  labels: Record<string, string>;
}

export interface SynthesizeOptions {
  text: string;
  voiceId?: string;
  modelId?: string;
  stability?: number;
  similarityBoost?: number;
  speed?: number;
  userId?: string;
  signal?: AbortSignal;
}

export interface ElevenLabsError extends Error {
  statusCode?: number;
  code?: string;
}

let _voicesCache: { at: number; items: ElevenLabsVoice[] } | null = null;
const VOICES_CACHE_MS = 5 * 60 * 1000;

export function isElevenLabsConfigured(): boolean {
  return Boolean(env.elevenlabsApiKey && env.elevenlabsApiKey.trim().length > 0);
}

/** Strip Markdown syntax, URLs, and emojis, and normalize abbreviations so Hindi/Hinglish TTS pronounces cleanly. */
export function cleanTextForSpeech(raw: string): string {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[#*_~>|]/g, '')
    .replace(/(\d+)\s*%/g, '$1 percent')
    .replace(/\bDr\./gi, 'Doctor')
    .replace(/\bMr\./gi, 'Mister')
    .replace(/\bMrs\./gi, 'Misses')
    .replace(/\bIST\b/g, 'I S T')
    .replace(/\bvs\.?\b/gi, 'versus')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2500);
}

function makeError(message: string, statusCode = 502, code = 'ELEVENLABS_ERROR'): ElevenLabsError {
  const err = new Error(message) as ElevenLabsError;
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function mapHttpError(status: number, rawBody: string): ElevenLabsError {
  // Never leak credentials or raw secrets from upstream error payloads
  const safeDetail = rawBody.replace(/sk_[a-zA-Z0-9_-]+/g, '[REDACTED]').slice(0, 200);
  if (status === 401) {
    if (safeDetail.includes('missing_permissions')) {
      const m = safeDetail.match(/missing the permission ([a-zA-Z0-9_]+)/);
      const perm = m ? ` (${m[1]})` : '';
      return makeError(
        `ElevenLabs API key is valid but missing required permission${perm}. Enable Text to Speech and Voices (Read) in your ElevenLabs dashboard.`,
        401,
        'MISSING_PERMISSIONS'
      );
    }
    return makeError('ElevenLabs authentication failed. Check ELEVENLABS_API_KEY.', 401, 'AUTH_ERROR');
  }
  if (status === 403) return makeError(`ElevenLabs access denied: ${safeDetail}`, 403, 'PERMISSION_DENIED');
  if (status === 429) return makeError('ElevenLabs rate limit or character quota reached.', 429, 'RATE_LIMITED');
  if (status === 404) return makeError('Requested ElevenLabs voice or endpoint was not found.', 404, 'NOT_FOUND');
  return makeError(`ElevenLabs API error (HTTP ${status})`, 502, 'UPSTREAM_ERROR');
}

export async function listElevenLabsVoices(forceRefresh = false): Promise<ElevenLabsVoice[]> {
  if (!isElevenLabsConfigured()) {
    throw makeError('ElevenLabs API key is not configured on the server.', 503, 'NOT_CONFIGURED');
  }
  if (!forceRefresh && _voicesCache && Date.now() - _voicesCache.at < VOICES_CACHE_MS) {
    return _voicesCache.items;
  }

  const resp = await fetch(`${ELEVENLABS_BASE}/voices`, {
    headers: { 'xi-api-key': env.elevenlabsApiKey },
    signal: AbortSignal.timeout(12000),
  });

  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw mapHttpError(resp.status, body);
  }

  const data = (await resp.json()) as { voices?: any[] };
  const items: ElevenLabsVoice[] = (data.voices || []).map((v) => ({
    voice_id: String(v.voice_id || ''),
    name: String(v.name || 'Unnamed Voice'),
    category: String(v.category || 'premade'),
    preview_url: v.preview_url ? String(v.preview_url) : null,
    labels: v.labels && typeof v.labels === 'object' ? v.labels : {},
  }));

  _voicesCache = { at: Date.now(), items };
  return items;
}

// Full curated ElevenLabs multilingual v2 voice catalog (speaks Hindi, Hinglish, English & 29+ languages)
// Grouped Female & Male. When user enables `voices_read` on ElevenLabs key, their ENTIRE live account library loads automatically.
export const PRESET_ELEVENLABS_VOICES: ElevenLabsVoice[] = [
  // --- FEMALE VOICES (Hindi + English + Multilingual) ---
  { voice_id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel — Female (Default)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'natural', description: 'Warm, calm, clear for Hindi & English' } },
  { voice_id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah — Female (Soft)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'american', description: 'Soft, expressive, friendly' } },
  { voice_id: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice — Female (Clear)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'british', description: 'Clear, news/assistant tone' } },
  { voice_id: 'FGY2WhTYpPnrIDTdsKH5', name: 'Laura — Female (Upbeat)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'american', description: 'Youthful, energetic' } },
  { voice_id: 'pFZP5JQG7iQjIQuC4Bku', name: 'Lily — Female (Calm)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'british', description: 'Velvety, calm storytelling' } },
  { voice_id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica — Female (Expressive)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'american', description: 'Conversational, warm friend' } },
  { voice_id: 'XrExE9yKIg1WjnnlVkGX', name: 'Matilda — Female (Friendly)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'american', description: 'Warm, helpful teacher/guide' } },
  { voice_id: 'XB0fDUnXU5powFXDhCwa', name: 'Charlotte — Female (Smooth)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'swedish-english', description: 'Smooth, confident' } },
  { voice_id: '9BWtsMINqrJLrRacOk9x', name: 'Aria — Female (Modern)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'american', description: 'Expressive, modern assistant' } },
  { voice_id: 'SAz9YHcvj6GT2YYXdXww', name: 'River — Neutral/Soft', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'american', description: 'Relaxed, confident' } },
  { voice_id: 'z9fAnlkpzviPz146aGWa', name: 'Glinda — Female (Gentle)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'american', description: 'Gentle, soothing' } },
  { voice_id: 'jsCqWAovK2LkecY7zXl4', name: 'Freya — Female (Bright)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'american', description: 'Bright, natural' } },
  { voice_id: 'MF3mGyEYCl7XYWbV9V6O', name: 'Elli — Female (Young)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'american', description: 'Young, cheerful' } },
  { voice_id: 'oWAxZDx7w5VEj9dCyTzz', name: 'Grace — Female (Warm)', category: 'premade', preview_url: null, labels: { gender: 'female', language: 'hi,en,multilingual', accent: 'southern', description: 'Warm, gentle' } },

  // --- MALE VOICES (Hindi + English + Multilingual) ---
  { voice_id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George — Male (Warm)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'british', description: 'Warm, classic JARVIS feel' } },
  { voice_id: 'nPczCjzI2devNBz1zQrb', name: 'Brian — Male (Deep)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'american', description: 'Deep, calm, authoritative' } },
  { voice_id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam — Male (Clear)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'american', description: 'Crisp, strong narration' } },
  { voice_id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel — Male (Formal)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'british', description: 'Polished British butler/JARVIS' } },
  { voice_id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam — Male (Natural)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'american', description: 'Young, natural conversational' } },
  { voice_id: 'CwhRBWXzGAHq8TQ4Fs17', name: 'Roger — Male (Confident)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'american', description: 'Confident, smooth' } },
  { voice_id: 'N2lVS1w4EtoT3dr4eOWO', name: 'Callum — Male (Balanced)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'transatlantic', description: 'Balanced, versatile' } },
  { voice_id: 'IKne3meq5aSn9XLyUdCD', name: 'Charlie — Male (Casual)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'australian', description: 'Casual, friendly' } },
  { voice_id: 'cjVigY5qzO86Huf0OWal', name: 'Eric — Male (Friendly)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'american', description: 'Trustworthy, friendly' } },
  { voice_id: 'iP95p4xoKVk53GoZ742B', name: 'Chris — Male (Warm)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'american', description: 'Down-to-earth, natural' } },
  { voice_id: 'bIHbv24MWmeRgasZH58o', name: 'Will — Male (Friendly)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'american', description: 'Warm, approachable' } },
  { voice_id: 'ErXwobaYiN019PkySvjV', name: 'Antoni — Male (Polished)', category: 'premade', preview_url: null, labels: { gender: 'male', language: 'hi,en,multilingual', accent: 'american', description: 'Well-rounded, expressive' } },
];

const DEFAULT_FEMALE_VOICE_ID = '21m00Tcm4TlvDq8ikWAM'; // Rachel (standard warm female multilingual voice)

export async function resolveVoiceId(requested?: string): Promise<string> {
  if (requested && /^[a-zA-Z0-9]{8,40}$/.test(requested)) return requested;
  if (env.elevenlabsDefaultVoiceId) return env.elevenlabsDefaultVoiceId;

  try {
    const voices = await listElevenLabsVoices();
    if (voices.length > 0) {
      // Strongly prefer an Indian / Hindi female voice first, then any warm female voice
      const indianHindiFemale = voices.find((v) => {
        const meta = `${v.name} ${v.labels?.accent || ''} ${v.labels?.language || ''} ${v.labels?.description || ''}`.toLowerCase();
        const isFemale = v.labels?.gender?.toLowerCase() === 'female' || /monika|ananya|kavya|priya|aditi|diya|neerja|swara|zara|rachel|sarah|aria|jessica|matilda|lily|alice|laura/i.test(v.name);
        return isFemale && /(indian|hindi|\bhi\b|hinglish|india)/i.test(meta);
      });
      if (indianHindiFemale) return indianHindiFemale.voice_id;

      const preferredFemale = voices.find(
        (v) =>
          v.labels?.gender?.toLowerCase() === 'female' ||
          /rachel|sarah|aria|bella|charlotte|matilda|alice|laura|lily|domi|elli|jessica|nicole/i.test(v.name)
      );
      return (preferredFemale || voices[0]).voice_id;
    }
  } catch (err: any) {
    // If key lacks voices_read permission, fall back to Rachel (female) so TTS still works directly
    if (err?.code === 'MISSING_PERMISSIONS' || err?.statusCode === 401 || err?.statusCode === 403) {
      return DEFAULT_FEMALE_VOICE_ID;
    }
  }
  return DEFAULT_FEMALE_VOICE_ID;
}

function recordVoiceUsage(
  userId: string | undefined,
  modelId: string,
  charCount: number,
  latencyMs: number,
  success: boolean,
  errorMessage?: string
): void {
  try {
    getDb().prepare(`
      INSERT INTO model_usage (id, user_id, provider_id, model_id, prompt_tokens, completion_tokens, latency_ms, success, error_message)
      VALUES (?, ?, 'elevenlabs', ?, ?, 0, ?, ?, ?)
    `).run(
      newId('use'),
      userId ?? null,
      modelId,
      charCount,
      latencyMs,
      success ? 1 : 0,
      errorMessage ? errorMessage.replace(/sk_[a-zA-Z0-9_-]+/g, '[REDACTED]').slice(0, 260) : null
    );
  } catch {
    // Usage tracking must not break audio delivery
  }
}

/**
 * Real-time ElevenLabs audio stream (`POST /v1/text-to-speech/{voiceId}/stream`).
 * Returns the live fetch Response (content-type: audio/mpeg) for direct streaming to client.
 */
export async function streamElevenLabsSpeech(opts: SynthesizeOptions): Promise<{ response: Response; voiceId: string; modelId: string; charCount: number }> {
  if (!isElevenLabsConfigured()) {
    throw makeError('ElevenLabs API key is not configured on the server.', 503, 'NOT_CONFIGURED');
  }

  const cleanText = cleanTextForSpeech(opts.text);
  if (!cleanText) {
    throw makeError('No speakable text provided.', 400, 'EMPTY_TEXT');
  }

  const voiceId = await resolveVoiceId(opts.voiceId);
  const modelId = opts.modelId || env.elevenlabsModelId || 'eleven_flash_v2_5';
  const stability = Math.max(0, Math.min(1, opts.stability ?? 0.5));
  const similarityBoost = Math.max(0, Math.min(1, opts.similarityBoost ?? 0.75));
  const speed = Math.max(0.7, Math.min(1.2, opts.speed ?? 1.0));
  const latencyLevel = modelId === 'eleven_flash_v2_5' ? 4 : 3;

  const t0 = Date.now();
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 30000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutCtrl.signal]) : timeoutCtrl.signal;

  try {
    const resp = await fetch(`${ELEVENLABS_BASE}/text-to-speech/${encodeURIComponent(voiceId)}/stream?optimize_streaming_latency=${latencyLevel}`, {
      method: 'POST',
      headers: {
        'xi-api-key': env.elevenlabsApiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text: cleanText,
        model_id: modelId,
        voice_settings: {
          stability,
          similarity_boost: similarityBoost,
          speed,
        },
      }),
      signal,
    });

    const latencyMs = Date.now() - t0;
    if (!resp.ok || !resp.body) {
      const errBody = await resp.text().catch(() => '');
      const err = mapHttpError(resp.status, errBody);
      recordVoiceUsage(opts.userId, modelId, cleanText.length, latencyMs, false, err.message);
      throw err;
    }

    recordVoiceUsage(opts.userId, modelId, cleanText.length, latencyMs, true);
    return { response: resp, voiceId, modelId, charCount: cleanText.length };
  } catch (err: any) {
    if (!err?.statusCode) {
      recordVoiceUsage(opts.userId, modelId, cleanText.length, Date.now() - t0, false, err?.message || 'Network error');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Future Real-Time Conversational Voice Architecture Helper.
 * Calls ElevenLabs ConvAI signed-URL endpoint once ELEVENLABS_CONVAI_AGENT_ID is configured.
 */
export async function getConversationalSignedUrl(): Promise<{ ready: boolean; signedUrl?: string; reason?: string }> {
  if (!isElevenLabsConfigured()) {
    return { ready: false, reason: 'ELEVENLABS_API_KEY not configured' };
  }
  if (!env.elevenlabsConvaiAgentId) {
    return {
      ready: false,
      reason: 'Set ELEVENLABS_CONVAI_AGENT_ID in backend/.env to enable real-time duplex ElevenLabs Conversational AI.',
    };
  }
  const resp = await fetch(
    `${ELEVENLABS_BASE}/convai/conversation/get_signed_url?agent_id=${encodeURIComponent(env.elevenlabsConvaiAgentId)}`,
    { headers: { 'xi-api-key': env.elevenlabsApiKey }, signal: AbortSignal.timeout(10000) }
  );
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw mapHttpError(resp.status, body);
  }
  const data = (await resp.json()) as { signed_url?: string };
  return { ready: true, signedUrl: data.signed_url };
}
