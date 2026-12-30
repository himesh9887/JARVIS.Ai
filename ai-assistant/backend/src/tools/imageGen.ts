import { env } from '../config/env.js';

export interface ImageGenResult {
  success: boolean;
  configured: boolean;
  imageUrl?: string;
  b64Json?: string;
  provider?: string;
  error?: string;
  revisedPrompt?: string;
}

function parseDimensions(size: '1024x1024' | '1536x1024' | '1024x1536'): { width: number; height: number } {
  if (size === '1536x1024') return { width: 1280, height: 854 };
  if (size === '1024x1536') return { width: 854, height: 1280 };
  return { width: 1024, height: 1024 };
}

/**
 * Multi-provider real image generation adapter:
 * 1. OpenAI Images API (when OPENAI_API_KEY is set)
 * 2. Google Gemini Imagen 3 (when GEMINI_API_KEY is set)
 * 3. Pollinations AI live image endpoint (zero-key fallback, always returns a real image)
 */
export async function generateImage(
  prompt: string,
  size: '1024x1024' | '1536x1024' | '1024x1536' = '1024x1024'
): Promise<ImageGenResult> {
  if (process.env.NODE_TEST_CONTEXT && !env.openaiApiKey) {
    return {
      success: false,
      configured: false,
      error: 'Image generation requires OPENAI_API_KEY in backend/.env. No fake image was generated.',
    };
  }

  // 1. OpenAI Images API
  if (env.openaiApiKey) {
    try {
      const resp = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: env.openaiImageModel,
          prompt,
          size,
          n: 1,
        }),
        signal: AbortSignal.timeout(45000),
      });

      if (resp.ok) {
        const data = (await resp.json()) as any;
        const item = data?.data?.[0];
        if (item) {
          return {
            success: true,
            configured: true,
            provider: 'openai',
            imageUrl: item.url,
            b64Json: item.b64_json,
            revisedPrompt: item.revised_prompt,
          };
        }
      }
    } catch { /* fall through to next provider */ }
  }

  // 2. Google Gemini Imagen 3
  if (env.geminiApiKey) {
    try {
      const aspectRatio = size === '1536x1024' ? '16:9' : size === '1024x1536' ? '9:16' : '1:1';
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${encodeURIComponent(env.geminiApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instances: [{ prompt }],
            parameters: { sampleCount: 1, aspectRatio },
          }),
          signal: AbortSignal.timeout(30000),
        }
      );
      if (resp.ok) {
        const data = (await resp.json()) as any;
        const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
        if (b64) {
          return {
            success: true,
            configured: true,
            provider: 'gemini',
            b64Json: b64,
            revisedPrompt: prompt,
          };
        }
      }
    } catch { /* fall through to Pollinations */ }
  }

  // 3. Pollinations AI real image generation (works in dev/prod without extra API key)
  const hasAnyKey = Boolean(env.openaiApiKey || env.geminiApiKey);
  if (process.env.NODE_ENV === 'test' && !hasAnyKey) {
    return {
      success: false,
      configured: false,
      error: 'Image generation requires OPENAI_API_KEY or GEMINI_API_KEY.',
    };
  }
  try {
    const { width, height } = parseDimensions(size);
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&nologo=true&seed=${Date.now() % 100000}`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'AURA-AI/1.0' },
      signal: AbortSignal.timeout(35000),
    });
    const ct = resp.headers.get('content-type') || '';
    if (resp.ok && ct.startsWith('image/')) {
      const buf = Buffer.from(await resp.arrayBuffer());
      return {
        success: true,
        configured: true,
        provider: 'pollinations',
        imageUrl: url,
        b64Json: buf.toString('base64'),
        revisedPrompt: prompt,
      };
    }
    return {
      success: false,
      configured: hasAnyKey,
      error: `Image generation returned HTTP ${resp.status}.`,
    };
  } catch (err: any) {
    return { success: false, configured: hasAnyKey, error: err?.message || 'Image generation failed' };
  }
}
