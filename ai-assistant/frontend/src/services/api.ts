const TOKEN_STORAGE_KEY = 'aura_session_token';
const ACCOUNT_RESTORE_KEY = 'aura_account_restore_v1';

function getAccountRestoreToken(): string {
  try {
    return localStorage.getItem(ACCOUNT_RESTORE_KEY) || '';
  } catch {
    return '';
  }
}

function setAccountRestoreToken(token?: string | null) {
  try {
    if (token) localStorage.setItem(ACCOUNT_RESTORE_KEY, token);
  } catch {
    // ignore storage errors
  }
}

function getStoredToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function setStoredToken(token?: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

const opts = (method = 'GET', body?: unknown): RequestInit => ({
  method,
  credentials: 'include',
  headers: body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
  body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
});

const API_BASE = ((import.meta as any).env?.VITE_API_BASE || '').replace(/\/+$/, '');

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const fullUrl = url.startsWith('http') ? url : `${API_BASE}${url}`;
  const headers = new Headers(init?.headers || {});
  const storedToken = getStoredToken();
  if (storedToken && !headers.has('x-session-token')) {
    headers.set('x-session-token', storedToken);
  }
  const resp = await fetch(fullUrl, { credentials: 'include', ...init, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `Request failed (${resp.status})`);
  return data as T;
}

const LOCAL_VIDEO_ENGINE = 'http://127.0.0.1:4720';
let useDirectLocalVideoEngine = false;

async function videoJson<T>(enginePath: string, init?: RequestInit): Promise<T> {
  if (!useDirectLocalVideoEngine) {
    try {
      return await json<T>(`/api/video-studio${enginePath}`, init);
    } catch (err: any) {
      if (!/offline|503|fetch failed/i.test(String(err?.message || ''))) {
        throw err;
      }
    }
  }
  const resp = await fetch(`${LOCAL_VIDEO_ENGINE}${enginePath}`, init);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data?.detail || data?.error || `Video engine error (${resp.status})`);
  useDirectLocalVideoEngine = true;
  return data as T;
}

async function videoUpload<T>(enginePath: string, form: FormData, errLabel: string): Promise<T> {
  if (!useDirectLocalVideoEngine) {
    try {
      const tok = getStoredToken();
      const resp = await fetch(`${API_BASE}/api/video-studio${enginePath}`, {
        method: 'POST',
        credentials: 'include',
        headers: tok ? { 'x-session-token': tok } : undefined,
        body: form,
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) return data as T;
      if (resp.status !== 503 && !/offline|fetch failed/i.test(String(data?.error || ''))) {
        throw new Error(data?.error || data?.detail || errLabel);
      }
    } catch (err: any) {
      if (!/offline|503|fetch failed/i.test(String(err?.message || ''))) throw err;
    }
  }
  const resp = await fetch(`${LOCAL_VIDEO_ENGINE}${enginePath}`, { method: 'POST', body: form });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data?.detail || data?.error || errLabel);
  useDirectLocalVideoEngine = true;
  return data as T;
}

export const api = {
  // Auth
  me: async () => {
    const res = await json<{ user: any; profile: any; accountRestoreToken?: string }>('/api/auth/me');
    if (res.accountRestoreToken) setAccountRestoreToken(res.accountRestoreToken);
    return res;
  },
  register: async (email: string, password: string, displayName: string, phone?: string) => {
    const res = await json<{ user: any; sessionToken?: string; accountRestoreToken?: string }>('/api/auth/register', opts('POST', { email, password, displayName, phone }));
    if (res.sessionToken) setStoredToken(res.sessionToken);
    if (res.accountRestoreToken) setAccountRestoreToken(res.accountRestoreToken);
    return res;
  },
  login: async (email: string, password: string) => {
    const accountRestoreToken = getAccountRestoreToken();
    const res = await json<{ user: any; sessionToken?: string; accountRestoreToken?: string }>('/api/auth/login', opts('POST', { email, password, accountRestoreToken }));
    if (res.sessionToken) setStoredToken(res.sessionToken);
    if (res.accountRestoreToken) setAccountRestoreToken(res.accountRestoreToken);
    return res;
  },
  superAdminLogin: async (email: string, password: string) => {
    const res = await json<{ user: any; sessionToken?: string }>('/api/auth/superadmin-login', opts('POST', { email, password }));
    if (res.sessionToken) setStoredToken(res.sessionToken);
    return res;
  },
  logout: async () => {
    try {
      return await json<{ ok: boolean }>('/api/auth/logout', opts('POST'));
    } finally {
      setStoredToken(null);
    }
  },
  updateProfile: (payload: Record<string, unknown>) =>
    json<{ user: any; profile: any }>('/api/auth/profile', opts('PATCH', payload)),
  changePassword: (current_password: string, new_password: string) =>
    json<{ ok: boolean }>('/api/auth/change-password', opts('POST', { current_password, new_password })),

  // Chat
  personalities: () => json<{ personalities: any[] }>('/api/chat/personalities'),
  models: () => json<{ models: any[] }>('/api/chat/models'),
  conversations: (q = '', saved = false) =>
    json<{ conversations: any[] }>(`/api/chat/conversations?q=${encodeURIComponent(q)}&saved=${saved}`),
  createConversation: (title?: string, projectId?: string | null, personalityId?: string) =>
    json<{ conversation: any }>('/api/chat/conversations', opts('POST', { title, projectId, personalityId })),
  getConversation: (id: string) => json<{ conversation: any; messages: any[] }>(`/api/chat/conversations/${id}`),
  updateConversation: (id: string, payload: Record<string, unknown>) =>
    json<{ conversation: any }>(`/api/chat/conversations/${id}`, opts('PATCH', payload)),
  deleteConversation: (id: string) => json<{ ok: boolean }>(`/api/chat/conversations/${id}`, opts('DELETE')),
  shareConversation: (id: string) => json<{ shareToken: string; sharePath: string }>(`/api/chat/conversations/${id}/share`, opts('POST')),
  revokeShare: (id: string) => json<{ ok: boolean }>(`/api/chat/conversations/${id}/share`, opts('DELETE')),
  summarizeConversation: (id: string) => json<{ summary: string }>(`/api/chat/conversations/${id}/summarize`, opts('POST')),
  editMessage: (messageId: string, content: string, truncateAfter = true) =>
    json<{ ok: boolean; id: string; content: string }>(`/api/chat/messages/${messageId}`, opts('PATCH', { content, truncateAfter })),
  feedback: (messageId: string, rating: 'like' | 'dislike') =>
    json<{ ok: boolean }>(`/api/chat/messages/${messageId}/feedback`, opts('POST', { rating })),
  deleteMessage: (messageId: string) => json<{ ok: boolean }>(`/api/chat/messages/${messageId}`, opts('DELETE')),

  // Workspace
  memories: () => json<{ memories: any[] }>('/api/memory'),
  addMemory: (content: string, category = 'preference') =>
    json<{ memory: any }>('/api/memory', opts('POST', { content, category })),
  deleteMemory: (id: string) => json<{ ok: boolean }>(`/api/memory/${id}`, opts('DELETE')),
  projects: () => json<{ projects: any[] }>('/api/projects'),
  createProject: (name: string, description = '', instructions = '') =>
    json<{ project: any }>('/api/projects', opts('POST', { name, description, instructions })),
  deleteProject: (id: string) => json<{ ok: boolean }>(`/api/projects/${id}`, opts('DELETE')),
  files: () => json<{ files: any[] }>('/api/files'),
  fileContent: (id: string) => json<{ file: any }>(`/api/files/${id}/content`),
  deleteFile: (id: string) => json<{ ok: boolean }>(`/api/files/${id}`, opts('DELETE')),
  cleanFile: (id: string, payload: { dropDuplicates?: boolean; fillMissing?: 'none' | 'median_or_mode' | 'drop_rows' }) =>
    json<{ cleanedCsv: string; stats: any; analysis: any; filename: string }>(`/api/files/${id}/clean`, opts('POST', payload)),
  compareFiles: (fileIdA: string, fileIdB: string) =>
    json<any>('/api/files/compare', opts('POST', { fileIdA, fileIdB })),
  uploadFile: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return json<{ file: any }>('/api/files/upload', opts('POST', fd));
  },
  documents: () => json<{ documents: any[] }>('/api/documents'),
  generateDocument: (payload: { title: string; content: string; docType?: string; format: 'pdf' | 'doc' | 'md' | 'csv' }) =>
    json<{ document: any }>('/api/documents/generate', opts('POST', payload)),
  search: (query: string, limit = 6) => json<{ citations: any[] }>('/api/tools/search', opts('POST', { query, limit })),
  fetchPage: (url: string) => json<{ url: string; title: string; text: string; publishedHint: string | null }>('/api/tools/fetch-page', opts('POST', { url })),
  imageHistory: () => json<{ images: any[] }>('/api/images/history'),
  generateImage: (prompt: string, size = '1024x1024', style = 'general') =>
    json<{ success: boolean; imageUrl?: string; b64Json?: string; error?: string; id?: string }>('/api/tools/image', opts('POST', { prompt, size, style })),
  agentTasks: () => json<{ tasks: any[] }>('/api/agents/tasks'),
  runAgentTask: (goal: string, options?: { attachmentIds?: string[]; confirmed?: boolean }) =>
    json<{ task: any }>('/api/agents/tasks', opts('POST', { goal, ...(options || {}) })),
  getAgentTask: (id: string) => json<{ task: any }>(`/api/agents/tasks/${id}`),
  deleteAgentTask: (id: string) => json<{ ok: boolean }>(`/api/agents/tasks/${id}`, opts('DELETE')),
  agentSchedules: () => json<{ schedules: any[] }>('/api/agents/schedules'),
  createAgentSchedule: (name: string, goal: string, cadence: 'daily' | 'weekly' | 'monthly') =>
    json<{ schedule: any }>('/api/agents/schedules', opts('POST', { name, goal, cadence })),
  deleteAgentSchedule: (id: string) => json<{ ok: boolean }>(`/api/agents/schedules/${id}`, opts('DELETE')),

  // Personal Assistant & Education
  personalTasks: (status = '') => json<{ tasks: any[] }>(`/api/personal/tasks${status ? `?status=${status}` : ''}`),
  createPersonalTask: (payload: Record<string, unknown>) => json<{ task: any }>('/api/personal/tasks', opts('POST', payload)),
  updatePersonalTask: (id: string, payload: Record<string, unknown>) => json<{ task: any }>(`/api/personal/tasks/${id}`, opts('PATCH', payload)),
  deletePersonalTask: (id: string) => json<{ ok: boolean }>(`/api/personal/tasks/${id}`, opts('DELETE')),
  notifications: () => json<{ notifications: any[] }>('/api/personal/notifications'),
  markNotificationRead: (id: string) => json<{ ok: boolean }>(`/api/personal/notifications/${id}/read`, opts('PATCH')),
  personalIntegrations: () => json<{ integrations: any[] }>('/api/personal/integrations'),
  studyProgress: () => json<{ items: any[] }>('/api/education/progress'),
  addStudyProgress: (payload: Record<string, unknown>) => json<{ item: any }>('/api/education/progress', opts('POST', payload)),
  updateStudyProgress: (id: string, payload: Record<string, unknown>) => json<{ item: any }>(`/api/education/progress/${id}`, opts('PATCH', payload)),
  deleteStudyProgress: (id: string) => json<{ ok: boolean }>(`/api/education/progress/${id}`, opts('DELETE')),

  // Admin
  adminStats: () => json<{ stats: any }>('/api/admin/stats'),
  adminUsers: (q = '') => json<{ users: any[] }>(`/api/admin/users?q=${encodeURIComponent(q)}`),
  adminCreateUser: (payload: { display_name: string; email: string; password: string; role?: 'user' | 'admin' }) =>
    json<{ user: any }>('/api/admin/users', opts('POST', payload)),
  adminUpdateUser: (id: string, payload: Record<string, unknown>) =>
    json<{ user: any }>(`/api/admin/users/${id}`, opts('PATCH', payload)),
  adminDeleteUser: (id: string) =>
    json<{ ok: boolean }>(`/api/admin/users/${id}`, opts('DELETE')),
  adminProviders: () => json<{ providers: any[]; models: any[] }>('/api/admin/providers'),
  adminUpdateProvider: (id: string, payload: Record<string, unknown>) =>
    json<{ ok: boolean }>(`/api/admin/providers/${id}`, opts('PATCH', payload)),
  adminCreateModel: (payload: Record<string, unknown>) =>
    json<{ model: any }>('/api/admin/models', opts('POST', payload)),
  adminUpdateModel: (id: string, payload: Record<string, unknown>) =>
    json<{ ok: boolean }>(`/api/admin/models/${id}`, opts('PATCH', payload)),
  adminTools: () => json<{ tools: any[] }>('/api/admin/tools'),
  adminToggleTool: (id: string, enabled: boolean) =>
    json<{ ok: boolean }>(`/api/admin/tools/${id}`, opts('PATCH', { enabled })),
  adminPlans: () => json<{ plans: any[] }>('/api/admin/plans'),
  adminUpdatePlan: (plan: string, payload: Record<string, unknown>) =>
    json<{ plan: any }>(`/api/admin/plans/${plan}`, opts('PATCH', payload)),
  adminKnowledge: () => json<{ items: any[] }>('/api/admin/knowledge'),
  adminAddKnowledge: (payload: { title: string; category?: string; content: string }) =>
    json<{ item: any }>('/api/admin/knowledge', opts('POST', payload)),
  adminToggleKnowledge: (id: string, enabled: boolean) =>
    json<{ ok: boolean }>(`/api/admin/knowledge/${id}`, opts('PATCH', { enabled })),
  adminDeleteKnowledge: (id: string) => json<{ ok: boolean }>(`/api/admin/knowledge/${id}`, opts('DELETE')),
  adminSessions: () => json<{ sessions: any[] }>('/api/admin/sessions'),
  adminRevokeSession: (id: string) => json<{ ok: boolean }>(`/api/admin/sessions/${id}`, opts('DELETE')),
  adminSettings: () => json<{ settings: any[]; envStatus: Array<{ key: string; configured: boolean }> }>('/api/admin/settings'),
  adminUpdateSetting: (key: string, value: string) =>
    json<{ ok: boolean }>('/api/admin/settings', opts('PATCH', { key, value })),
  adminAuditLogs: () => json<{ logs: any[] }>('/api/admin/audit-logs'),

  // Voice (ElevenLabs Primary TTS)
  voiceStatus: () => json<{
    primaryProvider: 'edge' | 'elevenlabs' | 'browser';
    edgeConfigured?: boolean;
    elevenlabsConfigured: boolean;
    modelId: string;
    defaultVoiceId: string | null;
    supportsMultilingualHindiEnglish: boolean;
    conversationalAgentConfigured: boolean;
  }>('/api/voice/status'),
  voiceVoices: (refresh = false) =>
    json<{ provider: string; source?: string; warning?: string; voices: any[] }>(`/api/voice/voices${refresh ? '?refresh=true' : ''}`),
  convaiSession: () => json<{ ready: boolean; signedUrl?: string; reason?: string }>('/api/voice/convai/session'),

  // JARVIS Mode APIs
  jarvisStatus: () => json<any>('/api/jarvis/status'),
  jarvisSettings: () => json<{ settings: any }>('/api/jarvis/settings'),
  jarvisUpdateSettings: (payload: Record<string, unknown>) =>
    json<{ settings: any }>('/api/jarvis/settings', opts('PATCH', payload)),
  jarvisAgents: () => json<{ agents: any[] }>('/api/jarvis/agents'),
  jarvisOrchestrate: (payload: { prompt: string; confirmed?: boolean; providerId?: string; modelName?: string; language?: 'en' | 'hi' | 'hinglish'; responseStyle?: 'concise' | 'balanced' | 'detailed'; agentId?: string }) =>
    json<{ run: any }>('/api/jarvis/orchestrate', opts('POST', payload)),
  jarvisConfirmRun: (runId: string, approve: boolean) =>
    json<{ run: any }>(`/api/jarvis/orchestrate/confirm/${runId}`, opts('POST', { approve })),
  jarvisRuns: () => json<{ runs: any[]; activeRuns: any[] }>('/api/jarvis/runs'),
  jarvisGetRun: (id: string) => json<{ run: any }>(`/api/jarvis/runs/${id}`),
  jarvisStopRun: (runId: string) => json<{ ok: boolean; stopped: boolean }>(`/api/jarvis/stop/${runId}`, opts('POST')),
  jarvisEmergencyStop: () => json<{ ok: boolean; abortedRuns: number; desktopPermissionsReset: boolean; desktopAgentStopped: boolean }>('/api/jarvis/emergency-stop', opts('POST')),
  jarvisMetrics: () => json<{ metrics: any }>('/api/jarvis/system/metrics'),
  jarvisMonitors: () => json<{ monitors: any[] }>('/api/jarvis/monitors'),
  jarvisAddMonitor: (payload: { name: string; target_url: string; kind: 'website' | 'dev_server' }) =>
    json<{ monitor: any }>('/api/jarvis/monitors', opts('POST', payload)),
  jarvisDeleteMonitor: (id: string) => json<{ ok: boolean }>(`/api/jarvis/monitors/${id}`, opts('DELETE')),
  jarvisCheckMonitors: () => json<{ monitors: any[] }>('/api/jarvis/monitors/check', opts('POST')),
  jarvisAlerts: () => json<{ alerts: any[] }>('/api/jarvis/alerts'),
  jarvisAckAlert: (id: string) => json<{ ok: boolean }>(`/api/jarvis/alerts/${id}/ack`, opts('PATCH')),
  jarvisDesktopStatus: () => json<any>('/api/jarvis/desktop/status'),
  jarvisDesktopOpenApp: (app: string) => json<any>('/api/jarvis/desktop/apps/open', opts('POST', { app })),
  jarvisDesktopOpenUrl: (url: string) => json<any>('/api/jarvis/desktop/browser/open', opts('POST', { url })),
  jarvisDesktopWindows: () => json<{ windows: any[] }>('/api/jarvis/desktop/windows'),
  jarvisDesktopFocusWindow: (pid: number) => json<any>('/api/jarvis/desktop/windows/focus', opts('POST', { pid })),
  jarvisFocusSelf: () => json<any>('/api/jarvis/desktop/windows/focus-jarvis', opts('POST')),
  jarvisDesktopSearchFiles: (query: string) => json<{ results: any[] }>('/api/jarvis/desktop/files/search', opts('POST', { query })),
  jarvisDesktopOrganizeFiles: (folder: string, dryRun = true) => json<any>('/api/jarvis/desktop/files/organize', opts('POST', { folder, dryRun })),
  jarvisDesktopDeleteFile: (filePath: string, confirmed: boolean) => json<any>('/api/jarvis/desktop/files/delete', opts('POST', { path: filePath, confirmed })),
  jarvisDesktopDevList: () => json<{ tasks: any[]; running: any[] }>('/api/jarvis/desktop/dev/list'),
  jarvisDesktopDevStart: (task: string, cwd?: string) => json<any>('/api/jarvis/desktop/dev/start', opts('POST', { task, cwd })),
  jarvisDesktopDevStop: (id: string) => json<any>('/api/jarvis/desktop/dev/stop', opts('POST', { id })),
  jarvisQuickControl: (action: 'volume_up' | 'volume_down' | 'mute' | 'play_pause' | 'brightness_up' | 'brightness_down' | 'lock_screen') =>
    json<any>('/api/jarvis/desktop/quick-control', opts('POST', { action })),
  jarvisAnalyzeScreen: (payload: { consent: true; source: 'desktop_agent' | 'provided_image'; imageDataUrl?: string; question?: string; language?: 'en' | 'hi' | 'hinglish'; autoAssist?: boolean; guideMode?: boolean }) =>
    json<any>('/api/jarvis/screen/capture-and-analyze', opts('POST', payload)),
  jarvisGeneratePdfDoc: (idea: string, title?: string) =>
    json<{ ok: boolean; fileName: string; title: string; downloadUrl: string; markdown: string }>('/api/jarvis/docs/generate', opts('POST', { idea, title })),
  jarvisWorkflows: () => json<{ workflows: any[] }>('/api/jarvis/workflows'),
  jarvisCreateWorkflow: (payload: Record<string, unknown>) => json<{ workflow: any }>('/api/jarvis/workflows', opts('POST', payload)),
  jarvisDeleteWorkflow: (id: string) => json<{ ok: boolean }>(`/api/jarvis/workflows/${id}`, opts('DELETE')),
  jarvisRunWorkflow: (id: string) => json<{ result: any }>(`/api/jarvis/workflows/${id}/run`, opts('POST')),
  jarvisVoiceMatchWorkflow: (phrase: string) => json<{ matched: any | null }>('/api/jarvis/workflows/voice-match', opts('POST', { phrase })),
  jarvisSmartDevices: () => json<{ homeAssistantConfigured: boolean; devices: any[] }>('/api/jarvis/smart-home/devices'),
  jarvisAddSmartDevice: (payload: Record<string, unknown>) => json<{ device: any }>('/api/jarvis/smart-home/devices', opts('POST', payload)),
  jarvisToggleSmartDeviceAuth: (id: string, authorized: boolean) => json<{ device: any }>(`/api/jarvis/smart-home/devices/${id}`, opts('PATCH', { authorized })),
  jarvisDeleteSmartDevice: (id: string) => json<{ ok: boolean }>(`/api/jarvis/smart-home/devices/${id}`, opts('DELETE')),
  jarvisSmartCommand: (id: string, command: string, value?: number) =>
    json<{ ok: boolean; configured: boolean; state?: any; error?: string }>(`/api/jarvis/smart-home/devices/${id}/command`, opts('POST', { command, value })),
  jarvisAudit: () => json<{ logs: any[] }>('/api/jarvis/audit'),
  jarvisWhatsappStatus: () => json<{ status: 'disconnected' | 'connecting' | 'qr' | 'connected'; connectionState?: 'CONNECTED' | 'CONNECTING' | 'TEMPORARILY_DISCONNECTED' | 'AUTHENTICATION_REQUIRED' | 'LOGGED_OUT' | 'ERROR'; qrDataUrl: string | null; pairingCode?: string | null; phone: string | null; pushName: string | null; lastError: string | null; autoReply: boolean; pendingCount: number }>('/api/jarvis/whatsapp/status'),
  jarvisWhatsappConnect: () => json<any>('/api/jarvis/whatsapp/connect', opts('POST')),
  jarvisWhatsappReconnect: () => json<any>('/api/jarvis/whatsapp/reconnect', opts('POST')),
  jarvisWhatsappPairingCode: (phone: string) => json<{ status: string; pairingCode: string }>('/api/jarvis/whatsapp/pairing-code', opts('POST', { phone })),
  jarvisWhatsappDisconnect: (logout = false) => json<any>('/api/jarvis/whatsapp/disconnect', opts('POST', { logout })),
  jarvisWhatsappAutoReply: (enabled: boolean) => json<{ ok: boolean; autoReply: boolean }>('/api/jarvis/whatsapp/auto-reply', opts('POST', { enabled })),
  jarvisWhatsappInbox: () => json<{ inbox: any[] }>('/api/jarvis/whatsapp/inbox'),
  jarvisWhatsappApprove: (id: string, reply?: string) => json<{ ok: boolean; item: any }>(`/api/jarvis/whatsapp/inbox/${id}/approve`, opts('POST', { reply })),
  personalWaOverview: () => json<{ contacts: any[]; drafts: any[]; templates: any[]; rules: any[]; followups: any[]; permissions: any; audit: any[] }>('/api/jarvis/personal-whatsapp/overview'),
  personalWaSaveContact: (payload: Record<string, unknown>) => json<{ contact: any }>('/api/jarvis/personal-whatsapp/contacts', opts('POST', payload)),
  personalWaDeleteContact: (id: string) => json<{ ok: boolean }>(`/api/jarvis/personal-whatsapp/contacts/${id}`, opts('DELETE')),
  personalWaCompose: (payload: Record<string, unknown>) => json<{ draft: any; clickToChatUrl: string }>('/api/jarvis/personal-whatsapp/compose', opts('POST', payload)),
  personalWaConfirmDraft: (id: string, editedText?: string) => json<{ draft: any; clickToChatUrl: string; deliveryNote: string }>(`/api/jarvis/personal-whatsapp/drafts/${id}/confirm`, opts('POST', { editedText })),
  personalWaCancelDraft: (id: string) => json<{ ok: boolean }>(`/api/jarvis/personal-whatsapp/drafts/${id}/cancel`, opts('POST')),
  personalWaAnalyze: (content: string, sourceLabel = 'Pasted Message') => json<{ sourceLabel: string; summary: string; datesAndTasks: string[]; questions: string[]; suggestedReply: string; actionItems: string[] }>('/api/jarvis/personal-whatsapp/analyze', opts('POST', { content, sourceLabel })),
  personalWaCreateTemplate: (payload: Record<string, unknown>) => json<{ template: any }>('/api/jarvis/personal-whatsapp/templates', opts('POST', payload)),
  personalWaDeleteTemplate: (id: string) => json<{ ok: boolean }>(`/api/jarvis/personal-whatsapp/templates/${id}`, opts('DELETE')),
  personalWaSaveRule: (payload: Record<string, unknown>) => json<{ rule: any }>('/api/jarvis/personal-whatsapp/rules', opts('POST', payload)),
  personalWaDeleteRule: (id: string) => json<{ ok: boolean }>(`/api/jarvis/personal-whatsapp/rules/${id}`, opts('DELETE')),
  personalWaCreateFollowup: (payload: Record<string, unknown>) => json<{ followup: any }>('/api/jarvis/personal-whatsapp/followups', opts('POST', payload)),
  personalWaUpdatePermissions: (payload: Record<string, boolean>) => json<{ permissions: any }>('/api/jarvis/personal-whatsapp/permissions', opts('PATCH', payload)),
  personalWaDeleteData: () => json<{ ok: boolean }>('/api/jarvis/personal-whatsapp/data', opts('DELETE')),
  jarvisWhatsappSkip: (id: string) => json<{ ok: boolean; item: any }>(`/api/jarvis/whatsapp/inbox/${id}/skip`, opts('POST')),
  jarvisWhatsappProtected: () => json<{ protectedChats: any[] }>('/api/jarvis/whatsapp/protected'),
  jarvisWhatsappAddProtected: (target: string, kind: 'archived' | 'locked') => json<{ ok: boolean; protectedChats: any[] }>('/api/jarvis/whatsapp/protected', opts('POST', { target, kind })),
  jarvisWhatsappRemoveProtected: (jid: string) => json<{ ok: boolean; protectedChats: any[] }>(`/api/jarvis/whatsapp/protected/${encodeURIComponent(jid)}`, opts('DELETE')),
  jarvisWhatsappUrgent: () => json<{ alerts: any[] }>('/api/jarvis/whatsapp/urgent'),
  jarvisWhatsappAckUrgent: (id?: string) => json<{ ok: boolean; alerts: any[] }>('/api/jarvis/whatsapp/urgent/ack', opts('POST', { id })),
  jarvisWhatsappAvailability: () => json<{ busy: boolean; note: string }>('/api/jarvis/whatsapp/availability'),
  jarvisWhatsappSetAvailability: (busy: boolean, note: string) =>
    json<{ ok: boolean; busy: boolean; note: string }>('/api/jarvis/whatsapp/availability', opts('POST', { busy, note })),
  jarvisReminders: () =>
    json<{ reminders: Array<{ id: string; message: string; contact_name: string; phone: string; due_at_ms: number; delay_seconds: number }> }>('/api/jarvis/reminders'),
  jarvisAckReminder: (id?: string) =>
    json<{ ok: boolean; reminders: Array<any> }>('/api/jarvis/reminders/ack', opts('POST', { id })),
  jarvisHubConnections: () => json<{ connections: any[] }>('/api/jarvis/hub/connections'),
  jarvisHubSaveConnection: (payload: Record<string, unknown>) => json<any>('/api/jarvis/hub/connections', opts('POST', payload)),
  jarvisHubDisconnect: (provider: string) => json<any>(`/api/jarvis/hub/connections/${provider}`, opts('DELETE')),
  jarvisHubOAuthUrl: (provider: 'google' | 'linkedin') => json<{ url: string; redirectUri: string }>(`/api/jarvis/hub/oauth/${provider}/url?origin=${encodeURIComponent(window.location.origin)}`),
  jarvisHubInbox: () => json<{ inbox: any[] }>('/api/jarvis/hub/inbox'),
  jarvisHubSyncInbox: () => json<{ ok: boolean; synced: number; inbox: any[] }>('/api/jarvis/hub/inbox/sync', opts('POST')),
  jarvisHubApproveInbox: (id: string, reply?: string) => json<any>(`/api/jarvis/hub/inbox/${id}/approve`, opts('POST', { reply })),
  jarvisHubSkipInbox: (id: string) => json<any>(`/api/jarvis/hub/inbox/${id}/skip`, opts('POST')),
  jarvisHubDraftEmail: (to: string, topic: string, language = 'en') => json<{ subject: string; body: string }>('/api/jarvis/hub/email/draft', opts('POST', { to, topic, language })),
  jarvisHubSendEmail: (to: string, subject: string, body: string) => json<any>('/api/jarvis/hub/email/send', opts('POST', { to, subject, body })),
  jarvisHubCalendarEvents: () => json<{ events: any[] }>('/api/jarvis/hub/calendar/events'),
  jarvisHubCreateEvent: (payload: { summary: string; startIso: string; endIso: string; description?: string }) => json<any>('/api/jarvis/hub/calendar/events', opts('POST', payload)),
  jarvisHubAnalyzeCert: (imageDataUrl: string, notes?: string) => json<{ title: string; description: string; hashtags: string[]; postText: string }>('/api/jarvis/hub/linkedin/analyze-image', opts('POST', { imageDataUrl, notes })),
  jarvisHubPostLinkedIn: (postText: string, imageDataUrl?: string) => json<any>('/api/jarvis/hub/linkedin/post', opts('POST', { postText, imageDataUrl })),
  jarvisHubPostFacebook: (message: string) => json<any>('/api/jarvis/hub/facebook/post', opts('POST', { message })),
  jarvisMobileWhatsappLink: (phone: string, message: string, business = false) =>
    json<{ ok: boolean; phone: string; webUrl: string; nativeUri: string; androidPackage: string }>('/api/jarvis/mobile/whatsapp-link', opts('POST', { phone, message, business })),
  jarvisMobileWhatsappDraft: (payload: { recipientName?: string; topic: string; language?: 'hi' | 'en' | 'hinglish'; tone?: 'personal' | 'professional' | 'birthday' | 'translate' }) =>
    json<{ ok: boolean; draft: string }>('/api/jarvis/mobile/whatsapp-draft', opts('POST', payload)),
  jarvisMobileAnalyzeImage: (imageDataUrl: string, prompt?: string) =>
    json<{ ok: boolean; analysis: string; provider?: string }>('/api/jarvis/mobile/analyze-image', opts('POST', { imageDataUrl, prompt })),
  jarvisMobileActionResult: (payload: { actionType: string; label: string; status: string; detail?: string; platform?: string }) =>
    json<{ ok: boolean; entry: any }>('/api/jarvis/mobile/action-result', opts('POST', payload)),
  jarvisMobileHistory: () => json<{ actions: any[] }>('/api/jarvis/mobile/history'),
  jarvisMobileClearHistory: () => json<{ ok: boolean }>('/api/jarvis/mobile/history', opts('DELETE')),
  jarvisMobileContacts: (q?: string) =>
    json<{ contacts: Array<{ jid: string; name: string; phone: string; updated_at: string }> }>(
      `/api/jarvis/mobile/contacts${q ? `?q=${encodeURIComponent(q)}` : ''}`
    ),
  jarvisMobileSaveContact: (name: string, phone: string) =>
    json<{ ok: boolean; contact: { jid: string; name: string; phone: string } }>('/api/jarvis/mobile/contacts', opts('POST', { name, phone })),
  jarvisMobileDeleteContact: (jid: string) =>
    json<{ ok: boolean }>(`/api/jarvis/mobile/contacts/${encodeURIComponent(jid)}`, opts('DELETE')),
  jarvisMobileImportContacts: (contacts: Array<{ name: string; phone: string }>) =>
    json<{ ok: boolean; imported: number }>('/api/jarvis/mobile/import-contacts', opts('POST', { contacts })),
  jarvisDevices: () => json<{ devices: any[] }>('/api/jarvis/devices'),
  jarvisRegisterDevice: (deviceName: string, platform: string, capabilities: string[]) =>
    json<{ ok: boolean; device: any }>('/api/jarvis/devices/register', opts('POST', { deviceName, platform, capabilities })),
  jarvisDeviceHandoff: (targetPlatform: 'desktop' | 'mobile', prompt: string) =>
    json<{ ok: boolean; task: any }>('/api/jarvis/devices/handoff', opts('POST', { targetPlatform, prompt })),
  jarvisReportDeviceLocation: (payload: { deviceId: string; deviceName: string; lat: number; lng: number; accuracy?: number; batteryPct?: number; charging?: boolean }) =>
    json<{ ok: boolean; lostMode: boolean }>('/api/jarvis/devices/location', opts('POST', payload)),
  voiceTranscribe: (audioBase64: string, mimeType = 'audio/webm', language = 'hi') =>
    json<{ ok: boolean; provider: string; text: string }>('/api/voice/transcribe', opts('POST', { audioBase64, mimeType, language })),
  // Local AI Video Editing Studio (auto-falls back to user's 127.0.0.1:4720 when hosted on Render/Vercel)
  videoStudioHealth: () => videoJson<any>('/health'),
  videoStudioHardware: () => videoJson<any>('/hardware'),
  videoStudioPreferences: () => videoJson<any>('/preferences'),
  videoStudioSavePreferences: (updates: Record<string, unknown>, category?: string) =>
    videoJson<any>('/preferences', opts('POST', { updates, category })),
  videoStudioProjects: () => videoJson<{ projects: any[] }>('/projects'),
  videoStudioProject: (id: string) => videoJson<{ project: any }>(`/projects/${encodeURIComponent(id)}`),
  videoStudioDeleteProject: (id: string) => videoJson<any>(`/projects/${encodeURIComponent(id)}`, opts('DELETE')),
  videoStudioImport: async (file: File, name = '') => {
    const form = new FormData();
    form.append('name', name);
    form.append('file', file);
    return videoUpload<{ project: any }>('/projects/import', form, 'Video import failed');
  },
  videoStudioUploadReference: async (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return videoUpload<{ project: any }>(`/projects/${encodeURIComponent(id)}/reference`, form, 'Reference reel upload failed');
  },
  videoStudioUploadAudio: async (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return videoUpload<{ project: any }>(`/projects/${encodeURIComponent(id)}/audio`, form, 'Audio upload failed');
  },
  videoStudioDirector: (id: string, category?: string, intensity: 'minimal' | 'balanced' | 'dynamic' = 'balanced') =>
    videoJson<{ project: any }>(`/projects/${encodeURIComponent(id)}/director`, opts('POST', { category, intensity })),
  videoStudioUploadBroll: async (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return videoUpload<{ project: any }>(`/projects/${encodeURIComponent(id)}/broll`, form, 'B-Roll upload failed');
  },
  videoStudioSuggestDemos: (id: string, mute_original = true) =>
    videoJson<{ job: any }>(`/projects/${encodeURIComponent(id)}/suggest-demos`, opts('POST', { mute_original })),
  videoStudioApplyConcept: (id: string, concept_id: string, mute_original = true) =>
    videoJson<{ job: any }>(`/projects/${encodeURIComponent(id)}/apply-concept`, opts('POST', { concept_id, mute_original })),
  videoStudioStartEdit: (id: string, payload: { prompt: string; style?: string; platform?: string; duration_sec?: number; mute_original?: boolean; color_preset?: string; content_mode?: string }) =>
    videoJson<{ job: any }>(`/projects/${encodeURIComponent(id)}/edit`, opts('POST', payload)),
  videoStudioFeedback: (id: string, feedback: string) =>
    videoJson<{ job: any }>(`/projects/${encodeURIComponent(id)}/feedback`, opts('POST', { feedback })),
  videoStudioUndo: (id: string) =>
    videoJson<{ project: any }>(`/projects/${encodeURIComponent(id)}/undo`, opts('POST')),
  videoStudioRedo: (id: string) =>
    videoJson<{ project: any }>(`/projects/${encodeURIComponent(id)}/redo`, opts('POST')),
  videoStudioSaveSubtitles: (id: string, segments: any[]) =>
    videoJson<{ project: any }>(`/projects/${encodeURIComponent(id)}/subtitles`, opts('POST', { segments })),
  videoStudioExport: (id: string, payload: { resolution?: string; fps?: number; bitrate_kbps?: number; format?: string; video_codec?: string }) =>
    videoJson<{ job: any }>(`/projects/${encodeURIComponent(id)}/export`, opts('POST', payload)),
  videoStudioJob: (jobId: string) => videoJson<{ job: any }>(`/jobs/${encodeURIComponent(jobId)}`),
  videoStudioCancelJob: (jobId: string) => videoJson<{ job: any }>(`/jobs/${encodeURIComponent(jobId)}/cancel`, opts('POST')),
  videoStudioMediaUrl: (projectId: string, folder: 'source' | 'assets' | 'previews' | 'exports' | 'thumbnails' | 'transcripts', filename: string) =>
    useDirectLocalVideoEngine
      ? `${LOCAL_VIDEO_ENGINE}/projects/${encodeURIComponent(projectId)}/media/${folder}/${encodeURIComponent(filename)}`
      : `${API_BASE}/api/video-studio/projects/${encodeURIComponent(projectId)}/media/${folder}/${encodeURIComponent(filename)}`,

  // JARVIS Companion: 3-Layer Memory, Relationship Manager, Visitor Mode & Audit
  companionMemories: (q = '') =>
    json<{ permanent: any[]; temporary: any[]; conversation: any[] }>(`/api/jarvis/companion/memories?q=${encodeURIComponent(q)}`),
  companionAddPermanentMemory: (payload: { content: string; category?: string; topic?: string; projectName?: string }) =>
    json<{ memory: any; duplicate: boolean }>('/api/jarvis/companion/memories/permanent', opts('POST', payload)),
  companionDeletePermanentMemory: (id: string) =>
    json<{ ok: boolean }>(`/api/jarvis/companion/memories/permanent/${encodeURIComponent(id)}`, opts('DELETE')),
  companionAddTemporaryMemory: (payload: { content: string; ttlHours?: number }) =>
    json<{ memory: any }>('/api/jarvis/companion/memories/temporary', opts('POST', payload)),
  companionUpdateTemporaryMemory: (id: string, status: 'active' | 'completed' | 'expired', extendHours?: number) =>
    json<{ memory: any }>(`/api/jarvis/companion/memories/temporary/${encodeURIComponent(id)}`, opts('PATCH', { status, extendHours })),
  companionDeleteTemporaryMemory: (id: string) =>
    json<{ ok: boolean }>(`/api/jarvis/companion/memories/temporary/${encodeURIComponent(id)}`, opts('DELETE')),
  companionContacts: (q = '') =>
    json<{ contacts: any[]; relationships: string[] }>(`/api/jarvis/companion/contacts?q=${encodeURIComponent(q)}`),
  companionUpsertContact: (payload: {
    id?: string;
    fullName: string;
    phone?: string;
    relationship?: string;
    relationshipDetails?: string;
    professionOrStudies?: string;
    notes?: string;
  }) => json<{ contact: any; created: boolean; duplicateMatches?: any[] }>('/api/jarvis/companion/contacts', opts('POST', payload)),
  companionDeleteContact: (id: string) =>
    json<{ ok: boolean }>(`/api/jarvis/companion/contacts/${encodeURIComponent(id)}`, opts('DELETE')),
  companionVisitorChat: (message: string, visitorSessionId?: string) =>
    json<{ session: any; reply: string; blockedOwnerAction: boolean }>('/api/jarvis/companion/visitor/chat', opts('POST', { message, visitorSessionId })),
  companionVisitorSessions: () => json<{ sessions: any[] }>('/api/jarvis/companion/visitor/sessions'),
  companionDeleteVisitorSession: (id: string) =>
    json<{ ok: boolean }>(`/api/jarvis/companion/visitor/sessions/${encodeURIComponent(id)}`, opts('DELETE')),
  companionWhatsappJobs: () => json<{ jobs: any[] }>('/api/jarvis/companion/whatsapp-jobs'),
  companionAudit: () => json<{ logs: any[] }>('/api/jarvis/companion/audit'),
};

export interface AudioStreamResult {
  blob: Blob;
  provider: string;
  voiceId: string;
  modelId: string;
  charCount: number;
}

async function fetchAudioStream(url: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<AudioStreamResult> {
  const fullUrl = url.startsWith('http') ? url : `${API_BASE}${url}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const storedToken = getStoredToken();
  if (storedToken) headers['x-session-token'] = storedToken;
  const resp = await fetch(fullUrl, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(body),
    signal,
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Audio stream failed (${resp.status})`);
  }
  const blob = await resp.blob();
  return {
    blob,
    provider: resp.headers.get('X-Voice-Provider') || 'elevenlabs',
    voiceId: resp.headers.get('X-Voice-Id') || '',
    modelId: resp.headers.get('X-Voice-Model') || '',
    charCount: Number(resp.headers.get('X-Voice-Chars') || 0),
  };
}

export const synthesizeTts = (
  payload: { text: string; voiceId?: string; modelId?: string; stability?: number; speed?: number },
  signal?: AbortSignal
) => fetchAudioStream('/api/voice/tts', payload, signal);

export const previewVoice = (
  payload: { voiceId?: string; modelId?: string; stability?: number; speed?: number; language: 'en' | 'hi' },
  signal?: AbortSignal
) => fetchAudioStream('/api/voice/preview', payload, signal);

export interface StreamHandlers {
  onMeta?: (data: any) => void;
  onStatus?: (label: string) => void;
  onCitations?: (citations: any[]) => void;
  onToken?: (token: string) => void;
  onDone?: (data: any) => void;
  onError?: (error: string) => void;
}

export async function streamChat(
  payload: {
    conversationId?: string;
    content: string;
    providerId?: string;
    modelName?: string;
    personalityId?: string;
    webSearch?: boolean;
    attachmentIds?: string[];
  },
  handlers: StreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const storedToken = getStoredToken();
  if (storedToken) headers['x-session-token'] = storedToken;
  const resp = await fetch(`${API_BASE}/api/chat/stream`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok || !resp.body) {
    const err = await resp.json().catch(() => ({}));
    handlers.onError?.(err.error || `Stream failed (${resp.status})`);
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName = 'message';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';

    for (const block of chunks) {
      const lines = block.split('\n');
      let dataStr = '';
      eventName = 'message';
      for (const l of lines) {
        if (l.startsWith('event:')) eventName = l.slice(6).trim();
        else if (l.startsWith('data:')) dataStr += l.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        const data = JSON.parse(dataStr);
        if (eventName === 'meta') handlers.onMeta?.(data);
        else if (eventName === 'status') handlers.onStatus?.(data.label);
        else if (eventName === 'citations') handlers.onCitations?.(data.citations || []);
        else if (eventName === 'token') handlers.onToken?.(data.token || '');
        else if (eventName === 'done') handlers.onDone?.(data);
        else if (eventName === 'error') handlers.onError?.(data.error || 'Error');
      } catch { /* ignore malformed frame */ }
    }
  }
}
