import { env } from '../../config/env.js';
import { getDb } from '../../database/db.js';
import { newId } from '../../utils/crypto.js';

export interface ScreenAnalysisResult {
  success: boolean;
  configured: boolean;
  provider?: string;
  model?: string;
  analysis?: string;
  error?: string;
}

export function isVisionConfigured(): { configured: boolean; provider: string | null } {
  if (env.openaiApiKey) return { configured: true, provider: 'openai' };
  if (env.geminiApiKey) return { configured: true, provider: 'gemini' };
  if (env.openrouterApiKey) return { configured: true, provider: 'openrouter (free vision)' };
  return { configured: false, provider: null };
}

export async function analyzeScreenImage(
  userId: string,
  imageDataUrl: string,
  question: string,
  language = 'en'
): Promise<ScreenAnalysisResult> {
  if (!imageDataUrl.startsWith('data:image/')) {
    return { success: false, configured: isVisionConfigured().configured, error: 'Valid PNG/JPEG/WebP image data URL is required.' };
  }

  const prompt = [
    'You are J.A.R.V.I.S. Screen Awareness assistant analyzing a screenshot explicitly shared by the user with permission.',
    'Carefully read visible text, errors, stack traces, UI controls, and code on screen.',
    'Provide a clear, practical explanation and exact step-by-step fix or workflow guidance.',
    language === 'hi' ? 'Respond clearly in Hindi (keeping code/error identifiers in English).' : language === 'hinglish' ? 'Respond clearly in Hinglish.' : 'Respond clearly in English.',
    'Never guess unreadable text—mention honestly if anything is unclear or cropped.',
    `User request: ${question || 'Analyze what is on my screen, highlight any errors, and suggest next steps.'}`,
  ].join('\n');

  const t0 = Date.now();
  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) {
    return { success: false, configured: isVisionConfigured().configured, error: 'Malformed base64 image data.' };
  }
  const [, mimeType, b64Data] = match;

  if (env.openaiApiKey) {
    try {
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: env.openaiModel || 'gpt-4o-mini',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: imageDataUrl } },
              ],
            },
          ],
          max_tokens: 1200,
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`OpenAI Vision HTTP ${resp.status}: ${body.slice(0, 180)}`);
      }
      const data = (await resp.json()) as any;
      const analysis = data?.choices?.[0]?.message?.content || '';
      getDb().prepare(`
        INSERT INTO model_usage (id, user_id, provider_id, model_id, prompt_tokens, completion_tokens, latency_ms, success)
        VALUES (?, ?, 'openai', ?, ?, ?, ?, 1)
      `).run(newId('use'), userId, env.openaiModel, data?.usage?.prompt_tokens || 0, data?.usage?.completion_tokens || 0, Date.now() - t0);
      return { success: true, configured: true, provider: 'openai', model: env.openaiModel, analysis };
    } catch (err: any) {
      return { success: false, configured: true, provider: 'openai', error: err?.message || 'OpenAI Vision analysis failed' };
    }
  }

  if (env.geminiApiKey) {
    const gemModels = ['gemini-3.1-flash-lite', 'gemini-3-flash-preview', env.geminiModel || 'gemini-4-hydrogen'];
    for (const model of new Set(gemModels)) {
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': env.geminiApiKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    { text: prompt },
                    { inlineData: { mimeType, data: b64Data } },
                  ],
                },
              ],
            }),
            signal: AbortSignal.timeout(18000),
          }
        );
        if (!resp.ok) {
          const body = await resp.text().catch(() => '');
          throw new Error(`Gemini Vision HTTP ${resp.status}: ${body.slice(0, 180)}`);
        }
        const data = (await resp.json()) as any;
        const analysis = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '';
        if (!analysis.trim()) throw new Error('Gemini Vision returned empty text.');
        getDb().prepare(`
          INSERT INTO model_usage (id, user_id, provider_id, model_id, prompt_tokens, completion_tokens, latency_ms, success)
          VALUES (?, ?, 'gemini', ?, ?, ?, ?, 1)
        `).run(newId('use'), userId, model, data?.usageMetadata?.promptTokenCount || 0, data?.usageMetadata?.candidatesTokenCount || 0, Date.now() - t0);
        return { success: true, configured: true, provider: 'gemini', model, analysis };
      } catch {
        // try next Gemini model or fall through to OpenRouter Vision
      }
    }
  }

  if (env.openrouterApiKey) {
    try {
      const model = 'nvidia/nemotron-3.5-super-vl:free';
      const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openrouterApiKey}`,
          'HTTP-Referer': 'https://aura-ai.local',
          'X-Title': 'AURA AI Screen Awareness',
        },
        body: JSON.stringify({
          model,
          reasoning: { enabled: false },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: imageDataUrl } },
              ],
            },
          ],
          max_tokens: 900,
        }),
        signal: AbortSignal.timeout(22000),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`OpenRouter Vision HTTP ${resp.status}: ${body.slice(0, 180)}`);
      }
      const data = (await resp.json()) as any;
      const analysis = data?.choices?.[0]?.message?.content || '';
      if (!analysis.trim()) throw new Error('Vision model returned an empty response.');
      getDb().prepare(`
        INSERT INTO model_usage (id, user_id, provider_id, model_id, prompt_tokens, completion_tokens, latency_ms, success)
        VALUES (?, ?, 'openrouter', ?, ?, ?, ?, 1)
      `).run(newId('use'), userId, model, data?.usage?.prompt_tokens || 0, data?.usage?.completion_tokens || 0, Date.now() - t0);
      return { success: true, configured: true, provider: 'openrouter', model, analysis };
    } catch (err: any) {
      if (!env.geminiApiKey) {
        return { success: false, configured: true, provider: 'openrouter', error: err?.message || 'OpenRouter Vision analysis failed' };
      }
    }
  }

  return {
    success: false,
    configured: false,
    error: 'Vision AI key not configured. Add GEMINI_API_KEY, OPENAI_API_KEY, or OPENROUTER_API_KEY in ai-assistant/backend/.env to enable real screen understanding.',
  };
}
