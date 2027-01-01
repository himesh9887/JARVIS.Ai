import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const env = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 87600),
  cookieSecure: String(process.env.COOKIE_SECURE || 'false').toLowerCase() === 'true',

  sqlitePath: path.resolve(__dirname, '../../', process.env.SQLITE_PATH || './data/aura.db'),
  databaseUrl: process.env.DATABASE_URL || '',
  uploadDir: path.resolve(__dirname, '../../', process.env.UPLOAD_DIR || './data/uploads'),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 15),

  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  superadminEmail: (process.env.SUPERADMIN_EMAIL || 'superadmin@jarvis.local').trim().toLowerCase(),
  superadminPassword: process.env.SUPERADMIN_PASSWORD || '',

  defaultAiProvider: (process.env.DEFAULT_AI_PROVIDER || 'openrouter').toLowerCase(),
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'openrouter/free',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  openaiImageModel: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  xaiApiKey: process.env.XAI_API_KEY || process.env.GROK_API_KEY || '',
  xaiModel: process.env.XAI_MODEL || 'grok-3-mini-fast',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-latest',
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
  ollamaModel: process.env.OLLAMA_MODEL || 'llama3',

  elevenlabsApiKey: process.env.ELEVENLABS_API_KEY || '',
  elevenlabsModelId: process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2',
  elevenlabsDefaultVoiceId: process.env.ELEVENLABS_DEFAULT_VOICE_ID || '',
  elevenlabsConvaiAgentId: process.env.ELEVENLABS_CONVAI_AGENT_ID || '',

  jarvisAgentUrl: process.env.JARVIS_AGENT_URL || 'http://127.0.0.1:4717',
  jarvisAgentToken: process.env.JARVIS_AGENT_TOKEN || '',
  homeAssistantUrl: process.env.HOME_ASSISTANT_URL || '',
  homeAssistantToken: process.env.HOME_ASSISTANT_TOKEN || '',

  pineconeApiKey: process.env.PINECONE_API_KEY || '',
  pineconeIndexHost: (process.env.PINECONE_INDEX_HOST || '').replace(/\/+$/, ''),
  githubToken: process.env.GITHUB_TOKEN || '',
  slackWebhookUrl: process.env.SLACK_WEBHOOK_URL || '',
  whatsappWebhookUrl: process.env.WHATSAPP_WEBHOOK_URL || '',

  stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
};
