import { env } from '../config/env.js';

const VECTOR_DIM = 128;

/**
 * Deterministic 128-dim normalized bag-of-ngrams embedding for fast semantic
 * similarity both locally and as a zero-dependency Pinecone vector fallback.
 */
export function buildSemanticVector(text: string): number[] {
  const vec = new Array<number>(VECTOR_DIM).fill(0);
  const clean = String(text || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097F\s]/g, ' ');
  const tokens = clean.split(/\s+/).filter((t) => t.length >= 2);
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % VECTOR_DIM;
    vec[idx] += 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(5)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

export function isPineconeConfigured(): boolean {
  return Boolean(env.pineconeApiKey && env.pineconeIndexHost);
}

export async function upsertMemoryToPinecone(
  userId: string,
  memoryId: string,
  content: string,
  category: string,
  createdAt: string
): Promise<boolean> {
  if (!isPineconeConfigured()) return false;
  try {
    const values = buildSemanticVector(content);
    const resp = await fetch(`${env.pineconeIndexHost}/vectors/upsert`, {
      method: 'POST',
      headers: {
        'Api-Key': env.pineconeApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        namespace: userId,
        vectors: [
          {
            id: memoryId,
            values,
            metadata: { content, category, created_at: createdAt },
          },
        ],
      }),
      signal: AbortSignal.timeout(5000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function queryPineconeMemories(
  userId: string,
  query: string,
  topK = 10
): Promise<Array<{ content: string; category: string; created_at: string }>> {
  if (!isPineconeConfigured()) return [];
  try {
    const vector = buildSemanticVector(query);
    const resp = await fetch(`${env.pineconeIndexHost}/query`, {
      method: 'POST',
      headers: {
        'Api-Key': env.pineconeApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        namespace: userId,
        vector,
        topK,
        includeMetadata: true,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as { matches?: Array<{ metadata?: any }> };
    return (data.matches || [])
      .filter((m) => m?.metadata?.content)
      .map((m) => ({
        content: String(m.metadata.content),
        category: String(m.metadata.category || 'fact'),
        created_at: String(m.metadata.created_at || ''),
      }));
  } catch {
    return [];
  }
}
