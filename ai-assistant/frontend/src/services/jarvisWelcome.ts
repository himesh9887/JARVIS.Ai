export type TimeOfDayPeriod = 'morning' | 'afternoon' | 'evening' | 'night';

export type MicPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface SystemReadinessReport {
  internetOnline: boolean;
  backendAvailable: boolean;
  aiAvailable: boolean;
  voiceAvailable: boolean;
  micPermission: MicPermissionState;
  allSystemsReady: boolean;
  issues: string[];
}

export interface WelcomeContextInput {
  now?: Date;
  status?: {
    online?: boolean;
    aiConfigured?: boolean;
    elevenlabsConfigured?: boolean;
    unacknowledgedAlerts?: number;
    desktopAgent?: { connected?: boolean };
  } | null;
  internetOnline?: boolean;
  micPermission?: MicPermissionState;
  pendingReminders?: number;
  pendingWhatsApp?: number;
  unfinishedTasks?: number;
}

export interface WelcomeGreetingResult {
  period: TimeOfDayPeriod;
  englishGreeting: string;
  text: string;
  readiness: SystemReadinessReport;
}

const SESSION_WELCOME_KEY = 'jarvis_welcome_spoken_session_v1';
let welcomeInProgress = false;

export function getTimeOfDayPeriod(now: Date = new Date()): TimeOfDayPeriod {
  const hour = now.getHours();
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

export function getEnglishGreetingForPeriod(period: TimeOfDayPeriod): string {
  switch (period) {
    case 'morning':
      return 'Good Morning, Sir!';
    case 'afternoon':
      return 'Good Afternoon, Sir!';
    case 'evening':
    case 'night':
    default:
      return 'Good Evening, Sir!';
  }
}

export async function detectMicPermissionState(): Promise<MicPermissionState> {
  try {
    if (typeof navigator === 'undefined') return 'unknown';
    if (!navigator.permissions?.query) return 'unknown';
    const res = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    if (res.state === 'granted' || res.state === 'denied' || res.state === 'prompt') {
      return res.state;
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export function evaluateSystemReadiness(input: WelcomeContextInput): SystemReadinessReport {
  const internetOnline =
    input.internetOnline !== undefined
      ? input.internetOnline
      : typeof navigator !== 'undefined'
        ? navigator.onLine
        : true;
  const backendAvailable = Boolean(internetOnline && input.status?.online);
  const aiAvailable = Boolean(backendAvailable && input.status?.aiConfigured);
  const hasBrowserSpeech = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const voiceAvailable = Boolean(input.status?.elevenlabsConfigured || hasBrowserSpeech);
  const micPermission: MicPermissionState = input.micPermission ?? 'unknown';

  const issues: string[] = [];
  if (!internetOnline) {
    issues.push('इंटरनेट कनेक्शन उपलब्ध नहीं है');
  } else if (!backendAvailable) {
    issues.push('बैकएंड सर्वर अभी उपलब्ध नहीं है');
  } else {
    if (!aiAvailable) issues.push('AI सेवा अभी तैयार नहीं है');
    if (!input.status?.elevenlabsConfigured) {
      issues.push('मुख्य हिंदी वॉइस सेवा अभी उपलब्ध नहीं है, इसलिए बैकअप वॉइस उपयोग की जा रही है');
    }
  }
  if (micPermission === 'denied') {
    issues.push('माइक्रोफ़ोन की अनुमति बंद है');
  }

  return {
    internetOnline,
    backendAvailable,
    aiAvailable,
    voiceAvailable,
    micPermission,
    allSystemsReady: issues.length === 0,
    issues,
  };
}

export function buildWelcomeGreeting(input: WelcomeContextInput): WelcomeGreetingResult {
  const now = input.now ?? new Date();
  const period = getTimeOfDayPeriod(now);
  const englishGreeting = getEnglishGreetingForPeriod(period);
  const readiness = evaluateSystemReadiness(input);

  const closingLine =
    period === 'night'
      ? 'बताइए सर, अभी हमें क्या काम करना है?'
      : 'बताइए सर, आज हम क्या करने वाले हैं?';

  const contextParts: string[] = [];
  if ((input.pendingReminders ?? 0) > 0) {
    contextParts.push(`आपके ${input.pendingReminders} रिमाइंडर बाकी हैं`);
  }
  if ((input.pendingWhatsApp ?? 0) > 0) {
    contextParts.push(`${input.pendingWhatsApp} नए व्हाट्सएप मैसेज इंतज़ार कर रहे हैं`);
  }
  if ((input.unfinishedTasks ?? 0) > 0) {
    contextParts.push(`${input.unfinishedTasks} अधूरे कार्य लंबित हैं`);
  }
  if ((input.status?.unacknowledgedAlerts ?? 0) > 0) {
    contextParts.push(`${input.status?.unacknowledgedAlerts} ज़रूरी अलर्ट मौजूद हैं`);
  }
  const contextSentence = contextParts.length > 0 ? ` ${contextParts.join(' और ')}।` : '';

  let statusSentence = 'आपके सभी सिस्टम तैयार हैं और मैं आपकी सहायता के लिए उपलब्ध हूँ।';
  if (!readiness.allSystemsReady && readiness.issues.length > 0) {
    statusSentence = `ध्यान दें सर: ${readiness.issues.join(', ')}। फिर भी मैं आपकी सहायता के लिए उपलब्ध हूँ।`;
  }

  const text = `${englishGreeting} मैं JARVIS हूँ। आपका स्वागत है। ${statusSentence}${contextSentence} ${closingLine}`;

  return {
    period,
    englishGreeting,
    text,
    readiness,
  };
}

export function hasWelcomeSpokenThisSession(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SESSION_WELCOME_KEY) === '1';
  } catch {
    return false;
  }
}

export function canTriggerWelcomeNow(): boolean {
  if (welcomeInProgress) return false;
  return !hasWelcomeSpokenThisSession();
}

export function beginWelcomeAttempt(): boolean {
  if (!canTriggerWelcomeNow()) return false;
  welcomeInProgress = true;
  return true;
}

export function completeWelcomeAttempt(spoken: boolean): void {
  welcomeInProgress = false;
  if (spoken) {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(SESSION_WELCOME_KEY, '1');
      }
    } catch {
      // ignore storage errors
    }
  }
}

export function resetWelcomeSessionForTest(): void {
  welcomeInProgress = false;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SESSION_WELCOME_KEY);
    }
  } catch {
    // ignore
  }
}
