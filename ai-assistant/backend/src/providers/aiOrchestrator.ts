import { env } from '../config/env.js';
import { getDb } from '../database/db.js';
import { newId } from '../utils/crypto.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface StreamCallbacks {
  onToken: (token: string) => void;
  signal?: AbortSignal;
}

export interface ProviderResult {
  content: string;
  providerId: string;
  modelName: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

const PROVIDER_KEYS: Record<string, () => boolean> = {
  openrouter: () => Boolean(env.openrouterApiKey),
  openai: () => Boolean(env.openaiApiKey),
  gemini: () => Boolean(env.geminiApiKey),
  xai: () => Boolean(env.xaiApiKey),
  anthropic: () => Boolean(env.anthropicApiKey),
  ollama: () => Boolean(process.env.OLLAMA_ENABLED === 'true'),
  elevenlabs: () => Boolean(env.elevenlabsApiKey),
};

export function isProviderConfigured(providerId: string): boolean {
  const fn = PROVIDER_KEYS[providerId];
  return fn ? fn() : false;
}

export interface ModelRow {
  id: string;
  provider_id: string;
  provider_name: string;
  model_name: string;
  display_name: string;
  enabled: number;
  is_default: number;
  max_tokens: number;
  supports_vision: number;
  supports_tools: number;
  tier: string;
  configured: boolean;
}

export function listConfiguredModels(): ModelRow[] {
  const db = getDb();
  const rows = db.prepare(`
    SELECT m.id, m.provider_id, p.name AS provider_name, m.model_name, m.display_name,
           m.enabled, m.is_default, m.max_tokens, m.supports_vision, m.supports_tools, m.tier
    FROM ai_models m
    JOIN ai_providers p ON p.id = m.provider_id
    WHERE m.enabled = 1 AND p.enabled = 1
    ORDER BY p.priority ASC, m.is_default DESC
  `).all() as Array<Omit<ModelRow, 'configured'>>;

  return rows.map((r) => ({
    ...r,
    configured: isProviderConfigured(String(r.provider_id)),
  }));
}

async function callOpenAICompatible(
  baseUrl: string,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  callbacks: StreamCallbacks,
  extraHeaders: Record<string, string> = {}
): Promise<{ content: string; promptTokens: number; completionTokens: number }> {
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 5000);
  const combinedSignal = callbacks.signal
    ? AbortSignal.any([callbacks.signal, timeoutCtrl.signal])
    : timeoutCtrl.signal;

  const isOpenRouterFree = baseUrl.includes('openrouter.ai') && (model.includes(':free') || model === 'openrouter/free');
  const payload: Record<string, unknown> = {
    model,
    messages,
    stream: true,
    max_tokens: 1024,
  };
  if (isOpenRouterFree) {
    // Disable hidden chain-of-thought reasoning on free models so replies arrive in 1-3s instead of timing out at 28s
    payload.reasoning = { enabled: false };
  }

  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify(payload),
      signal: combinedSignal,
    });

    if (!resp.ok || !resp.body) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 240)}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let promptTokens = 0;
    let completionTokens = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (delta) {
            content += delta;
            callbacks.onToken(delta);
          }
          if (parsed?.usage) {
            promptTokens = parsed.usage.prompt_tokens || promptTokens;
            completionTokens = parsed.usage.completion_tokens || completionTokens;
          }
        } catch {
          // ignore partial SSE chunks
        }
      }
    }

    if (!completionTokens) completionTokens = Math.ceil(content.length / 4);
    if (!promptTokens) promptTokens = Math.ceil(messages.reduce((a, m) => a + m.content.length, 0) / 4);
    return { content, promptTokens, completionTokens };
  } finally {
    clearTimeout(timer);
  }
}

export async function callGeminiInteractions(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  callbacks: StreamCallbacks
): Promise<{ content: string; promptTokens: number; completionTokens: number }> {
  const sysMsg = messages.find((m) => m.role === 'system')?.content;
  const userTurns = messages.filter((m) => m.role !== 'system');
  const inputText = userTurns.length === 1
    ? userTurns[0].content
    : userTurns.map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`).join('\n');

  const body: Record<string, unknown> = { model, input: inputText };
  if (sysMsg) body.system_instruction = sysMsg;

  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 25000);
  const signal = callbacks.signal ? AbortSignal.any([callbacks.signal, timeoutCtrl.signal]) : timeoutCtrl.signal;

  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Gemini Interactions HTTP ${resp.status}: ${errText.slice(0, 240)}`);
    }
    const data = (await resp.json()) as any;
    const text =
      data?.output_text ||
      (Array.isArray(data?.outputs)
        ? data.outputs.map((o: any) => o?.text || (Array.isArray(o?.content) ? o.content.map((c: any) => c?.text || '').join('') : '')).join('')
        : '') ||
      '';
    if (text) callbacks.onToken(text);
    return {
      content: text,
      promptTokens: data?.usage?.input_tokens || Math.ceil(inputText.length / 4),
      completionTokens: data?.usage?.output_tokens || Math.ceil(text.length / 4),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  callbacks: StreamCallbacks
): Promise<{ content: string; promptTokens: number; completionTokens: number }> {
  const sysMsg = messages.find((m) => m.role === 'system')?.content;
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  const body: Record<string, unknown> = { contents };
  if (sysMsg) body.systemInstruction = { parts: [{ text: sysMsg }] };

  const hasFallback = Boolean(env.xaiApiKey || env.openaiApiKey || env.openrouterApiKey);
  const timeoutMs = model.includes('hydrogen') ? (hasFallback ? 6000 : 18000) : (hasFallback ? 4500 : 10000);
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), timeoutMs);
  const signal = callbacks.signal ? AbortSignal.any([callbacks.signal, timeoutCtrl.signal]) : timeoutCtrl.signal;

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal,
      }
    );
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Gemini HTTP ${resp.status}: ${errText.slice(0, 240)}`);
    }
    const data = (await resp.json()) as any;
    const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '';
    if (text) callbacks.onToken(text);
    return {
      content: text,
      promptTokens: data?.usageMetadata?.promptTokenCount || Math.ceil(JSON.stringify(contents).length / 4),
      completionTokens: data?.usageMetadata?.candidatesTokenCount || Math.ceil(text.length / 4),
    };
  } catch (err: any) {
    // If explicitly targeting gemini-4-hydrogen and generateContent errored (not aborted), try Interactions API endpoint too
    if (model.includes('hydrogen') && !callbacks.signal?.aborted) {
      return await callGeminiInteractions(apiKey, model, messages, callbacks);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function callAnthropic(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  callbacks: StreamCallbacks
): Promise<{ content: string; promptTokens: number; completionTokens: number }> {
  const sysMsg = messages.find((m) => m.role === 'system')?.content;
  const conv = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role, content: m.content }));

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({ model, max_tokens: 2048, system: sysMsg, messages: conv }),
    signal: callbacks.signal,
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Anthropic HTTP ${resp.status}: ${errText.slice(0, 240)}`);
  }
  const data = (await resp.json()) as any;
  const text = data?.content?.map((b: any) => b.text || '').join('') || '';
  if (text) callbacks.onToken(text);
  return {
    content: text,
    promptTokens: data?.usage?.input_tokens || 0,
    completionTokens: data?.usage?.output_tokens || 0,
  };
}

async function callOllama(
  baseUrl: string,
  model: string,
  messages: ChatMessage[],
  callbacks: StreamCallbacks
): Promise<{ content: string; promptTokens: number; completionTokens: number }> {
  const resp = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, stream: false }),
    signal: callbacks.signal,
  });
  if (!resp.ok) throw new Error(`Ollama HTTP ${resp.status}`);
  const data = (await resp.json()) as any;
  const text = data?.message?.content || '';
  if (text) callbacks.onToken(text);
  return {
    content: text,
    promptTokens: data?.prompt_eval_count || 0,
    completionTokens: data?.eval_count || Math.ceil(text.length / 4),
  };
}

const FAST_OPENROUTER_FALLBACKS = [
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'openrouter/free',
];

const FAST_GEMINI_FALLBACKS = [
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-4-hydrogen',
];

const FAST_XAI_FALLBACKS = [
  'grok-3-mini-fast',
  'grok-3-mini',
  'grok-2-latest',
];

// Brief cooldown so providers returning 403/401 (e.g. billing disabled) don't slow every request
const providerCooldownUntil = new Map<string, number>();

export async function generateWithFallback(
  userId: string,
  messages: ChatMessage[],
  preferredProviderId: string | undefined,
  preferredModelName: string | undefined,
  callbacks: StreamCallbacks
): Promise<ProviderResult> {
  const db = getDb();
  const candidates = listConfiguredModels().filter((m) => m.configured);

  const effectivePrefProvider = preferredProviderId || (env.geminiApiKey ? 'gemini' : undefined);
  if (effectivePrefProvider) {
    candidates.sort((a, b) => (a.provider_id === effectivePrefProvider ? -1 : b.provider_id === effectivePrefProvider ? 1 : 0));
  }

  if (candidates.length === 0 && !env.xaiApiKey) {
    throw new Error(
      'No AI provider API key is configured. Add GEMINI_API_KEY, XAI_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in backend/.env.'
    );
  }

  // Deduplicate provider attempts and expand fast verified fallback chains
  const seenProvider = new Set<string>();
  const attempts: Array<{ providerId: string; modelName: string }> = [];
  for (const cand of candidates) {
    const providerId = String(cand.provider_id);
    if (seenProvider.has(providerId)) continue;
    seenProvider.add(providerId);
    if ((providerCooldownUntil.get(providerId) || 0) > Date.now()) continue;
    const baseModel = (providerId === preferredProviderId && preferredModelName)
      ? preferredModelName
      : String(cand.model_name);
    if (providerId === 'gemini') {
      const list = [
        ...(preferredProviderId === 'gemini' && preferredModelName ? [preferredModelName] : []),
        ...FAST_GEMINI_FALLBACKS,
        baseModel,
      ];
      for (const m of new Set(list)) attempts.push({ providerId, modelName: m });
    } else if (providerId === 'openrouter') {
      const list = [
        ...FAST_OPENROUTER_FALLBACKS,
        baseModel,
      ];
      for (const m of new Set(list)) attempts.push({ providerId, modelName: m });
    } else {
      attempts.push({ providerId, modelName: baseModel });
    }
  }
  // Always ensure xAI Grok is in the fast fallback chain when XAI_API_KEY is configured
  if (env.xaiApiKey && !seenProvider.has('xai') && (providerCooldownUntil.get('xai') || 0) <= Date.now()) {
    for (const m of new Set([env.xaiModel, ...FAST_XAI_FALLBACKS])) {
      attempts.push({ providerId: 'xai', modelName: m });
    }
  }
  if (attempts.length === 0) {
    // Allow retry if everything was in cooldown
    for (const cand of candidates) {
      attempts.push({ providerId: String(cand.provider_id), modelName: String(cand.model_name) });
    }
  }

  let lastErr: Error | null = null;
  for (const att of attempts) {
    const { providerId, modelName } = att;
    const t0 = Date.now();
    try {
      let res: { content: string; promptTokens: number; completionTokens: number };
      if (providerId === 'openrouter') {
        res = await callOpenAICompatible('https://openrouter.ai/api/v1', env.openrouterApiKey, modelName, messages, callbacks, {
          'HTTP-Referer': 'https://aura-ai.local',
          'X-Title': 'AURA AI',
        });
      } else if (providerId === 'openai') {
        res = await callOpenAICompatible('https://api.openai.com/v1', env.openaiApiKey, modelName, messages, callbacks);
      } else if (providerId === 'gemini') {
        res = await callGemini(env.geminiApiKey, modelName, messages, callbacks);
      } else if (providerId === 'xai') {
        res = await callOpenAICompatible('https://api.x.ai/v1', env.xaiApiKey, modelName, messages, callbacks);
      } else if (providerId === 'anthropic') {
        res = await callAnthropic(env.anthropicApiKey, modelName, messages, callbacks);
      } else if (providerId === 'ollama') {
        res = await callOllama(env.ollamaBaseUrl, modelName, messages, callbacks);
      } else {
        continue;
      }

      if (!res.content || !res.content.trim()) {
        throw new Error(`Model ${modelName} returned an empty response.`);
      }

      const latencyMs = Date.now() - t0;
      db.prepare(`
        INSERT INTO model_usage (id, user_id, provider_id, model_id, prompt_tokens, completion_tokens, latency_ms, success)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1)
      `).run(newId('use'), userId, providerId, modelName, res.promptTokens, res.completionTokens, latencyMs);

      return { ...res, providerId, modelName, latencyMs };
    } catch (err: any) {
      const latencyMs = Date.now() - t0;
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (/HTTP 403|HTTP 401/.test(lastErr.message)) {
        providerCooldownUntil.set(providerId, Date.now() + 5 * 60 * 1000);
      }
      db.prepare(`
        INSERT INTO model_usage (id, user_id, provider_id, model_id, prompt_tokens, completion_tokens, latency_ms, success, error_message)
        VALUES (?, ?, ?, ?, 0, 0, ?, 0, ?)
      `).run(newId('use'), userId, providerId, modelName, latencyMs, lastErr.message.slice(0, 300));
      if (callbacks.signal?.aborted) throw lastErr;
    }
  }

  throw lastErr || new Error('All configured AI providers failed');
}
