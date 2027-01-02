import { Router } from 'express';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import {
  getConversationalSignedUrl,
  isElevenLabsConfigured,
  listElevenLabsVoices,
  PRESET_ELEVENLABS_VOICES,
  streamElevenLabsSpeech,
} from '../services/elevenlabs.js';
import {
  DEFAULT_EDGE_FEMALE_VOICE,
  isEdgeVoiceId,
  synthesizeEdgeSpeech,
  ZARA_EDGE_VOICES,
} from '../services/edgeTts.js';

export const voiceRouter = Router();
voiceRouter.use(requireAuth);

voiceRouter.get('/status', (_req, res) => {
  const elReady = isElevenLabsConfigured();
  res.json({
    primaryProvider: elReady ? 'elevenlabs' : 'edge',
    edgeConfigured: true,
    elevenlabsConfigured: elReady,
    modelId: elReady ? (env.elevenlabsModelId || 'eleven_multilingual_v2') : 'edge-neural-hi-en',
    models: ['eleven_multilingual_v2', 'eleven_flash_v2_5'],
    defaultModelId: 'eleven_multilingual_v2',
    defaultVoiceId: DEFAULT_EDGE_FEMALE_VOICE,
    supportsMultilingualHindiEnglish: true,
    conversationalAgentConfigured: Boolean(env.elevenlabsConvaiAgentId),
  });
});

voiceRouter.get('/voices', async (req, res) => {
  const onlyProvider = String(req.query.provider || '').toLowerCase();
  if (onlyProvider === 'elevenlabs' || (onlyProvider !== 'edge' && isElevenLabsConfigured())) {
    try {
      const liveVoices = await listElevenLabsVoices(req.query.refresh === 'true');
      const sorted = [...liveVoices].sort((a, b) => {
        const score = (v: any) => {
          const meta = `${v.name} ${v.labels?.accent || ''} ${v.labels?.language || ''} ${v.labels?.description || ''}`.toLowerCase();
          let s = 0;
          if (v.labels?.gender?.toLowerCase() === 'female') s += 50;
          if (/(indian|hindi|\bhi\b|hinglish|india)/i.test(meta)) s += 80;
          return s;
        };
        return score(b) - score(a);
      });
      res.json({ provider: 'elevenlabs', source: 'live', voices: [...sorted, ...ZARA_EDGE_VOICES] });
    } catch (err: any) {
      res.json({
        provider: 'elevenlabs',
        source: 'preset_fallback',
        voices: [...PRESET_ELEVENLABS_VOICES, ...ZARA_EDGE_VOICES],
        warning: err?.message,
      });
    }
    return;
  }

  // Fallback: ZARA Microsoft Edge Neural Hindi/Hinglish/English voices (Female & Male!)
  res.json({
    provider: 'edge',
    source: 'zara_neural',
    voices: ZARA_EDGE_VOICES,
  });
});

const ttsSchema = z.object({
  text: z.string().min(1).max(2500),
  voiceId: z.string().max(64).optional(),
  modelId: z.string().max(64).optional(),
  stability: z.number().min(0).max(1).optional(),
  similarityBoost: z.number().min(0).max(1).optional(),
  speed: z.number().min(0.7).max(1.2).optional(),
});

async function handleStream(req: any, res: any, textOverride?: string) {
  const parsed = ttsSchema.safeParse({
    ...req.body,
    ...(textOverride ? { text: textOverride } : {}),
  });
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid TTS payload' });
    return;
  }

  const abortCtrl = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) abortCtrl.abort();
  });

  // Use ElevenLabs directly if an ElevenLabs voice or explicit ElevenLabs model is chosen (when configured),
  // otherwise try ZARA Edge Neural and gracefully fall through to ElevenLabs.
  const preferElevenLabs = isElevenLabsConfigured() && (
    !isEdgeVoiceId(parsed.data.voiceId) ||
    parsed.data.modelId === 'eleven_flash_v2_5' ||
    parsed.data.modelId === 'eleven_multilingual_v2'
  );
  if (!preferElevenLabs && isEdgeVoiceId(parsed.data.voiceId)) {
    try {
      const { buffer, voiceId, charCount } = await synthesizeEdgeSpeech({
        text: parsed.data.text,
        voiceId: parsed.data.voiceId,
        speed: parsed.data.speed,
      });
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Voice-Provider', 'zara-edge');
      res.setHeader('X-Voice-Id', voiceId);
      res.setHeader('X-Voice-Model', 'edge-neural');
      res.setHeader('X-Voice-Chars', String(charCount));
      res.send(buffer);
      return;
    } catch (edgeErr: any) {
      if (!isElevenLabsConfigured()) {
        res.status(502).json({ error: edgeErr?.message || 'Edge Neural TTS failed' });
        return;
      }
      // Fall through to ElevenLabs only if configured
    }
  }

  try {
    const { response, voiceId, modelId, charCount } = await streamElevenLabsSpeech({
      ...parsed.data,
      voiceId: isEdgeVoiceId(parsed.data.voiceId) ? undefined : parsed.data.voiceId,
      userId: req.user?.id,
      signal: abortCtrl.signal,
    });

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Voice-Provider', 'elevenlabs');
    res.setHeader('X-Voice-Id', voiceId);
    res.setHeader('X-Voice-Model', modelId);
    res.setHeader('X-Voice-Chars', String(charCount));

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as any);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } else {
      res.status(502).json({ error: 'Empty audio stream from ElevenLabs' });
    }
  } catch (err: any) {
    if (abortCtrl.signal.aborted) return;
    // Automatic graceful fallback to ZARA Edge Neural if ElevenLabs returns permission/auth error!
    try {
      const { buffer, voiceId, charCount } = await synthesizeEdgeSpeech({
        text: parsed.data.text,
        voiceId: DEFAULT_EDGE_FEMALE_VOICE,
        speed: parsed.data.speed,
      });
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Voice-Provider', 'zara-edge');
      res.setHeader('X-Voice-Id', voiceId);
      res.setHeader('X-Voice-Model', 'edge-neural');
      res.setHeader('X-Voice-Chars', String(charCount));
      res.send(buffer);
      return;
    } catch {
      res.status(err?.statusCode || 502).json({
        error: err?.message || 'Speech synthesis failed',
        code: err?.code || 'TTS_FAILED',
      });
    }
  }
}

voiceRouter.post('/tts', async (req, res) => {
  await handleStream(req, res);
});

voiceRouter.post('/preview', async (req, res) => {
  const lang = req.body?.language === 'hi' ? 'hi' : 'en';
  const sample = lang === 'hi'
    ? 'नमस्ते बॉस! मैं ज़ारा हूँ। मेरी आवाज़ सुनने में कैसी लग रही है?'
    : 'Hey boss! I am ZARA, your personal AI assistant. How does this voice sound?';
  await handleStream(req, res, sample);
});

voiceRouter.get('/convai/session', async (_req, res) => {
  try {
    const result = await getConversationalSignedUrl();
    res.status(result.ready ? 200 : 503).json(result);
  } catch (err: any) {
    res.status(err?.statusCode || 502).json({ error: err?.message || 'Failed to prepare ConvAI session' });
  }
});

/**
 * OpenAI Whisper Speech-to-Text endpoint (`POST /api/voice/transcribe`).
 * Accepts `{ audioBase64, mimeType?, language? }` and transcribes via `whisper-1`.
 */
voiceRouter.post('/transcribe', async (req, res) => {
  if (!env.openaiApiKey && !env.geminiApiKey) {
    res.status(503).json({
      configured: false,
      error: 'STT requires OPENAI_API_KEY or GEMINI_API_KEY in backend/.env. Browser Web Speech API remains active.',
    });
    return;
  }
  const audioBase64 = String(req.body?.audioBase64 || '').trim();
  if (!audioBase64) {
    res.status(400).json({ error: 'audioBase64 is required.' });
    return;
  }
  try {
    const cleanB64 = audioBase64.replace(/^data:.*?;base64,/i, '').trim();
    const mime = String(req.body?.mimeType || 'audio/webm').split(';')[0].trim();

    if (env.openaiApiKey) {
      const buf = Buffer.from(cleanB64, 'base64');
      const ext = mime.includes('mp4') ? 'mp4' : mime.includes('wav') ? 'wav' : 'webm';
      const form = new FormData();
      form.append('file', new Blob([buf], { type: mime }), `voice.${ext}`);
      form.append('model', 'whisper-1');
      if (req.body?.language) form.append('language', String(req.body.language));

      const resp = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.openaiApiKey}` },
        body: form,
        signal: AbortSignal.timeout(20000),
      });
      const data = (await resp.json()) as any;
      if (resp.ok) {
        res.json({ ok: true, provider: 'whisper-1', text: String(data?.text || '') });
        return;
      }
      if (!env.geminiApiKey) {
        res.status(502).json({ error: data?.error?.message || `Whisper HTTP ${resp.status}` });
        return;
      }
    }

    // Gemini multimodal audio transcription fallback (tries configured & fallback models)
    const gemModels = [env.geminiModel || 'gemini-2.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.0-flash'];
    let lastGemErr = 'Gemini STT failed';
    for (const model of new Set(gemModels)) {
      const gemResp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': env.geminiApiKey,
          },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: 'Transcribe the spoken audio accurately in Hindi/English/Hinglish (Roman script for Hindi words). Return ONLY the transcript text, nothing else. If silence or noise, return empty string.' },
                { inlineData: { mimeType: mime.split(';')[0] || 'audio/webm', data: cleanB64 } },
              ],
            }],
          }),
          signal: AbortSignal.timeout(20000),
        }
      );
      const gemData = (await gemResp.json().catch(() => ({}))) as any;
      if (gemResp.ok) {
        const text = String(gemData?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        res.json({ ok: true, provider: `gemini-stt:${model}`, text });
        return;
      }
      lastGemErr = gemData?.error?.message || `Gemini STT HTTP ${gemResp.status}`;
    }
    res.status(502).json({ error: lastGemErr });
  } catch (e: any) {
    res.status(502).json({ error: e?.message || 'Speech transcription failed.' });
  }
});
