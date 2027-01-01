export interface User {
  id: string;
  email: string;
  display_name: string;
  phone?: string;
  role: 'user' | 'admin' | 'superadmin';
  plan: 'free' | 'pro' | 'enterprise';
}

export interface UserProfile {
  preferred_language?: string;
  bio?: string;
  theme?: 'dark' | 'light';
  voice_enabled?: number;
  voice_auto_play?: number;
  voice_name?: string;
  default_personality?: string;
  memory_consent?: number;
  custom_instructions?: string;
}

export interface Personality {
  id: string;
  name: string;
  description: string;
  icon: string;
}

export interface Conversation {
  id: string;
  title: string;
  project_id?: string | null;
  is_saved?: number;
  personality_id?: string;
  share_token?: string | null;
  summary?: string;
  model_id?: string | null;
  provider_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Citation {
  title: string;
  url: string;
  snippet: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  metadata?: {
    citations?: Citation[];
    provider?: string;
    model?: string;
    latencyMs?: number;
    attachmentIds?: string[];
  };
  created_at?: string;
}

export interface AIModel {
  id: string;
  provider_id: string;
  provider_name: string;
  model_name: string;
  display_name: string;
  enabled: number;
  is_default: number;
  configured: boolean;
  tier: string;
}

export interface UploadedFile {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  analysis?: any;
  created_at?: string;
}

export interface MemoryItem {
  id: string;
  content: string;
  category: string;
  created_at: string;
}

export interface AgentTask {
  id: string;
  goal: string;
  status: string;
  result: string;
  created_at: string;
  steps?: Array<{ step_index: number; title: string; tool_name: string | null; status: string; output: string }>;
}

export interface VoiceOption {
  voice_id: string;
  name: string;
  category: string;
  preview_url: string | null;
  labels: Record<string, string>;
}

export interface VoiceStatus {
  primaryProvider: 'edge' | 'elevenlabs' | 'browser';
  edgeConfigured?: boolean;
  elevenlabsConfigured: boolean;
  modelId: string;
  defaultVoiceId: string | null;
  supportsMultilingualHindiEnglish: boolean;
  conversationalAgentConfigured: boolean;
}

export interface PersonalTask {
  id: string;
  title: string;
  description: string;
  category: 'task' | 'reminder' | 'meeting' | 'daily_plan' | 'habit';
  priority: 'low' | 'medium' | 'high';
  status: 'pending' | 'in_progress' | 'done';
  due_at?: string | null;
  recurrence: string;
  created_at: string;
}

export interface StudyItem {
  id: string;
  subject: string;
  topic: string;
  language: 'en' | 'hi';
  mastery_pct: number;
  quiz_score?: number | null;
  notes: string;
  updated_at: string;
}

export type AppView =
  | 'jarvis'
  | 'chat'
  | 'voice'
  | 'coding'
  | 'images'
  | 'video_studio'
  | 'library'
  | 'research'
  | 'data'
  | 'personal'
  | 'education'
  | 'agents'
  | 'memory'
  | 'projects'
  | 'profile'
  | 'settings'
  | 'history'
  | 'admin';

export type JarvisPhase = 'standby' | 'listening' | 'processing' | 'speaking' | 'confirm' | 'stopped';

export interface JarvisDesktopPermissions {
  openApps: boolean;
  fileRead: boolean;
  fileWrite: boolean;
  screenCapture: boolean;
  windowManagement: boolean;
  openUrls: boolean;
  devTasks: boolean;
  autoSendWhatsApp?: boolean;
}

export interface JarvisSettings {
  wake_word: string;
  wake_word_enabled: number;
  continuous_voice: number;
  response_style: 'concise' | 'balanced' | 'detailed';
  language: 'en' | 'hi' | 'hinglish';
  voice_id: string;
  voice_model_id?: 'eleven_multilingual_v2' | 'eleven_flash_v2_5';
  voice_speed: number;
  voice_stability: number;
  voice_volume?: number;
  agent_url: string;
  agent_enabled: number;
  cpu_alert_pct: number;
  ram_alert_pct: number;
  disk_alert_pct: number;
  battery_alert_pct: number;
  desktop_permissions: JarvisDesktopPermissions;
}

export interface JarvisAgentInfo {
  id: string;
  name: string;
  role: string;
  description: string;
  color: string;
  totalRuns: number;
  lastRunAt: string | null;
  status: string;
  elevenlabsReady?: boolean;
  visionReady?: boolean;
}

export interface JarvisRun {
  id: string;
  prompt: string;
  status: string;
  selected_agents: string[];
  hired_agent?: { id: string; name: string; role: string; color: string };
  confirmation_type?: string | null;
  confirmation_payload?: { prompt?: string; reason?: string };
  client_action?: {
    type: 'open_tab' | 'play_youtube' | 'stop_youtube' | 'next_youtube' | 'prev_youtube' | 'show_playlist' | 'select_youtube' | 'start_screen_share' | 'stop_screen_share' | 'call_phone' | 'pick_contact_call' | 'mobile_settings' | 'mobile_action';
    url?: string;
    label?: string;
    videoId?: string;
    title?: string;
    channel?: string;
    embedUrl?: string;
    showVideo?: boolean;
    playlist?: Array<{ videoId: string; title: string; channel: string; url: string; embedUrl: string }>;
    index?: number;
    autoReturn?: boolean;
    phone?: string;
    query?: string;
    setting?: string;
    mobileAction?: {
      id: string;
      type: string;
      label: string;
      requiredPermissions: string[];
      requiresConfirmation: boolean;
      confirmationReason?: string;
      params: Record<string, any>;
      deepLinkUrl?: string;
    };
  } | null;
  result: string;
  started_at: string;
  ended_at?: string | null;
  logs?: Array<{
    id: string;
    agent_id: string;
    agent_name: string;
    status: string;
    summary: string;
    output: string;
    latency_ms: number;
    created_at: string;
  }>;
}

export interface SystemMetrics {
  source: 'desktop_agent' | 'backend_host';
  hostname: string;
  platform: string;
  uptimeSeconds: number;
  cpu: { usagePct: number; cores: number; model: string };
  memory: { usedBytes: number; totalBytes: number; usagePct: number };
  disk: { usedBytes: number; totalBytes: number; freeBytes: number; usagePct: number; drive: string };
  battery: { available: boolean; percent: number | null; charging: boolean | null };
  network: { connected: boolean; interfaces: Array<{ name: string; address: string }> };
  collectedAt: string;
}
