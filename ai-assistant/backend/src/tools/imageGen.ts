import { env } from '../config/env.js';

export interface ImageGenResult {
  success: boolean;
  configured: boolean;
  imageUrl?: string;
  b64Json?: string;
  error?: string;
  revisedPrompt?: string;
}

/**
 * Real image generation adapter (OpenAI Images API).
 * NEVER simulates or fakes generated images when API key is absent.
 */
export async function generateImage(prompt: string, size: '1024x1024' | '1536x1024' | '1024x1536' = '1024x1024'): Promise<ImageGenResult> {
  if (!env.openaiApiKey) {
    return {
      success: false,
      configured: false,
      error: 'Image generation requires OPENAI_API_KEY in backend/.env. No fake image was generated.',
    };
  }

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

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { success: false, configured: true, error: `OpenAI Images HTTP ${resp.status}: ${errText.slice(0, 240)}` };
    }
    const data = (await resp.json()) as any;
    const item = data?.data?.[0];
    if (!item) return { success: false, configured: true, error: 'Provider returned no image data' };
    return {
      success: true,
      configured: true,
      imageUrl: item.url,
      b64Json: item.b64_json,
      revisedPrompt: item.revised_prompt,
    };
  } catch (err: any) {
    return { success: false, configured: true, error: err?.message || 'Image generation failed' };
  }
}
