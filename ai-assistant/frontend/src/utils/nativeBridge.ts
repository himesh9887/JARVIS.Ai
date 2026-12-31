// Unified Mobile & Native Bridge Layer (Android Kotlin WebView Bridge + Mobile PWA / iOS Safari)

export type PermissionStatusState = 'granted' | 'denied' | 'not_requested' | 'restricted' | 'unavailable';

export type MobilePermKey =
  | 'microphone'
  | 'camera'
  | 'location'
  | 'contacts'
  | 'notifications'
  | 'photos_media'
  | 'bluetooth'
  | 'calendar'
  | 'nearby_devices'
  | 'files';

export interface MobilePermissionInfo {
  key: MobilePermKey;
  label: string;
  whyNeeded: string;
  status: PermissionStatusState;
  canRequest: boolean;
  note?: string;
}

export interface AuraAndroidBridgeInterface {
  getPlatformVersion?: () => string;
  checkPermission?: (perm: string) => string; // 'granted' | 'denied' | 'not_requested' | 'restricted'
  requestPermission?: (perm: string) => void;
  requestAllPermissions?: () => void;
  getAllContactsJson?: () => string;
  openAppSettings?: () => void;
  isPackageInstalled?: (pkg: string) => boolean;
  openApp?: (pkg: string) => boolean;
  resolveAndOpenApp?: (query: string) => string;
  openWhatsAppChat?: (phoneDigits: string, text: string, business: boolean) => boolean;
  openDialer?: (phone: string) => boolean;
  prepareSms?: (phone: string, body: string) => boolean;
  openCamera?: () => boolean;
  openSettings?: (target: string) => boolean;
  setTimer?: (seconds: number, label: string) => boolean;
  getBatteryInfo?: () => string;
  getStorageInfo?: () => string;
  isNotificationListenerEnabled?: () => boolean;
  openNotificationListenerSettings?: () => void;
  syncUrgentGuardSession?: (apiBase: string, token: string, userName: string) => void;
  startUrgentGuardService?: () => boolean;
  stopUrgentGuardService?: () => boolean;
  isUrgentGuardRunning?: () => boolean;
  triggerTestUrgentRing?: (senderName: string, message: string) => boolean;
  playBackgroundMedia?: (embedUrl: string, title: string, channel: string) => boolean;
  stopBackgroundMedia?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => boolean;
  setTorch?: (enabled: boolean) => boolean;
  startLiveScreenShare?: () => boolean;
  stopLiveScreenShare?: () => boolean;
  startBackgroundVoiceService?: (apiBase: string, token: string, userName: string) => boolean;
  stopBackgroundVoiceService?: () => boolean;
  isBackgroundVoiceRunning?: () => boolean;
}

declare global {
  interface Window {
    AuraAndroidBridge?: AuraAndroidBridgeInterface;
  }
}

export function detectRuntimePlatform(): 'android-native' | 'android-web' | 'ios-web' | 'desktop-web' {
  if (typeof window !== 'undefined' && window.AuraAndroidBridge) return 'android-native';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Android/i.test(ua)) return 'android-web';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios-web';
  return 'desktop-web';
}

const PERM_DEFS: Array<{ key: MobilePermKey; label: string; whyNeeded: string; webName?: string }> = [
  { key: 'microphone', label: 'Microphone', whyNeeded: 'Voice commands & Hindi/Hinglish speech recognition.', webName: 'microphone' },
  { key: 'camera', label: 'Camera', whyNeeded: 'Capture photos, scan documents & AI visual analysis.', webName: 'camera' },
  { key: 'location', label: 'Location', whyNeeded: 'Current location, nearby places & Google Maps navigation.', webName: 'geolocation' },
  { key: 'contacts', label: 'Contacts', whyNeeded: 'Resolve contact names for calls, SMS & WhatsApp drafts.' },
  { key: 'notifications', label: 'Notifications', whyNeeded: 'Urgent WhatsApp alerts, timers & bedtime reminders.', webName: 'notifications' },
  { key: 'photos_media', label: 'Photos & Media', whyNeeded: 'Pick gallery images for AI analysis & LinkedIn posts.' },
  { key: 'bluetooth', label: 'Bluetooth', whyNeeded: 'Audio headset & nearby Bluetooth device status.' },
  { key: 'calendar', label: 'Calendar', whyNeeded: 'Read schedule & create calendar events.' },
  { key: 'nearby_devices', label: 'Nearby Devices', whyNeeded: 'Android nearby Wi-Fi/Bluetooth accessories.' },
  { key: 'files', label: 'Files & Documents', whyNeeded: 'Pick PDFs/docs for AI summarization & translation.' },
];

async function queryBrowserPermission(name: string): Promise<PermissionStatusState> {
  try {
    if (!navigator.permissions?.query) return 'not_requested';
    const res = await navigator.permissions.query({ name: name as PermissionName });
    if (res.state === 'granted') return 'granted';
    if (res.state === 'denied') return 'denied';
    return 'not_requested';
  } catch {
    return 'not_requested';
  }
}

export async function checkAllMobilePermissions(): Promise<MobilePermissionInfo[]> {
  const plat = detectRuntimePlatform();
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;

  const out: MobilePermissionInfo[] = [];
  for (const def of PERM_DEFS) {
    let status: PermissionStatusState = 'not_requested';
    let canRequest = true;
    let note: string | undefined;

    if (plat === 'android-native' && bridge?.checkPermission) {
      const raw = String(bridge.checkPermission(def.key) || 'not_requested').toLowerCase();
      status = (['granted', 'denied', 'not_requested', 'restricted'].includes(raw) ? raw : 'not_requested') as PermissionStatusState;
    } else {
      if (def.key === 'notifications') {
        if (typeof Notification === 'undefined') { status = 'restricted'; canRequest = false; note = 'Unsupported in this browser.'; }
        else if (Notification.permission === 'granted') status = 'granted';
        else if (Notification.permission === 'denied') status = 'denied';
        else status = 'not_requested';
      } else if (def.webName) {
        status = await queryBrowserPermission(def.webName);
      } else if (def.key === 'contacts') {
        const supported = typeof navigator !== 'undefined' && 'contacts' in navigator && 'select' in (navigator as any).contacts;
        status = supported ? 'not_requested' : 'restricted';
        canRequest = supported;
        if (!supported) note = 'Contact Picker API requires Android Chrome or Kotlin Android app.';
      } else if (def.key === 'bluetooth') {
        const supported = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
        status = supported ? 'not_requested' : 'restricted';
        canRequest = supported;
        if (!supported) note = 'Web Bluetooth requires Chrome/Android or Kotlin app.';
      } else if (def.key === 'calendar' || def.key === 'nearby_devices') {
        status = 'restricted';
        canRequest = false;
        note = 'Requires Kotlin Android Companion App (browser sandboxed).';
      } else if (def.key === 'photos_media' || def.key === 'files') {
        status = 'not_requested';
        note = 'Granted per-file when you use the native picker.';
      }
    }

    out.push({ key: def.key, label: def.label, whyNeeded: def.whyNeeded, status, canRequest, note });
  }
  return out;
}

export async function requestMobilePermission(key: MobilePermKey): Promise<{ status: PermissionStatusState; message: string }> {
  const plat = detectRuntimePlatform();
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (plat === 'android-native' && bridge?.requestPermission) {
    bridge.requestPermission(key);
    const updated = bridge.checkPermission ? (bridge.checkPermission(key) as PermissionStatusState) : 'not_requested';
    return { status: updated, message: `Android permission dialog triggered for ${key}.` };
  }

  try {
    if (key === 'microphone') {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      return { status: 'granted', message: 'Microphone permission granted.' };
    }
    if (key === 'camera') {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      s.getTracks().forEach((t) => t.stop());
      return { status: 'granted', message: 'Camera permission granted.' };
    }
    if (key === 'location') {
      await new Promise<GeolocationPosition>((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000 }));
      return { status: 'granted', message: 'Location permission granted.' };
    }
    if (key === 'notifications' && typeof Notification !== 'undefined') {
      const p = await Notification.requestPermission();
      return { status: p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'not_requested', message: `Notifications: ${p}` };
    }
    if (key === 'contacts' && 'contacts' in navigator && 'select' in (navigator as any).contacts) {
      await (navigator as any).contacts.select(['name', 'tel'], { multiple: false });
      return { status: 'granted', message: 'Contact selected.' };
    }
    if (key === 'bluetooth' && 'bluetooth' in navigator) {
      await (navigator as any).bluetooth.requestDevice({ acceptAllDevices: true });
      return { status: 'granted', message: 'Bluetooth device access granted.' };
    }
    return { status: 'restricted', message: 'Open Android Companion App or use the native picker when prompted.' };
  } catch (err: any) {
    const denied = /denied|notallowed|permission/i.test(err?.name || err?.message || '');
    return { status: denied ? 'denied' : 'not_requested', message: err?.message || 'Permission request cancelled or denied.' };
  }
}

export async function requestAllMobilePermissions(): Promise<string> {
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (bridge?.requestAllPermissions) {
    bridge.requestAllPermissions();
    return 'Android permission prompt opened for all permissions at once.';
  }
  const results: string[] = [];
  for (const key of ['microphone', 'camera', 'location', 'notifications'] as MobilePermKey[]) {
    const r = await requestMobilePermission(key);
    results.push(`${key}: ${r.status}`);
  }
  return results.join(' · ');
}

export async function importBulkContacts(): Promise<Array<{ name: string; phone: string }>> {
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (bridge?.getAllContactsJson) {
    try {
      const parsed = JSON.parse(bridge.getAllContactsJson() || '[]');
      if (Array.isArray(parsed)) return parsed;
    } catch { /* ignore */ }
  }
  if ('contacts' in navigator && 'select' in (navigator as any).contacts) {
    const picked = await (navigator as any).contacts.select(['name', 'tel'], { multiple: true });
    const out: Array<{ name: string; phone: string }> = [];
    for (const c of picked || []) {
      const name = String(c?.name?.[0] || '').trim();
      for (const t of c?.tel || []) {
        out.push({ name, phone: String(t) });
      }
    }
    return out;
  }
  throw new Error('Bulk contact import requires Android Chrome (Select All in picker) or the Android Companion App.');
}

export function openNativeSettings(target = 'app') {
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (bridge) {
    if (target === 'app' && bridge.openAppSettings) { bridge.openAppSettings(); return true; }
    if (bridge.openSettings) { bridge.openSettings(target); return true; }
  }
  if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)) {
    const action = target === 'wifi'
      ? 'android.settings.WIFI_SETTINGS'
      : target === 'bluetooth'
        ? 'android.settings.BLUETOOTH_SETTINGS'
        : 'android.settings.SETTINGS';
    window.location.href = `intent:#Intent;action=${action};end`;
    return true;
  }
  return false;
}

let webTorchStream: MediaStream | null = null;

export async function setMobileTorch(enabled: boolean): Promise<boolean> {
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (bridge?.setTorch) {
    return Boolean(bridge.setTorch(enabled));
  }
  try {
    if (!enabled) {
      if (webTorchStream) {
        const track = webTorchStream.getVideoTracks()[0];
        if (track && 'applyConstraints' in track) {
          await track.applyConstraints({ advanced: [{ torch: false }] } as any).catch(() => {});
        }
        webTorchStream.getTracks().forEach((t) => t.stop());
        webTorchStream = null;
      }
      return true;
    }
    if (!navigator.mediaDevices?.getUserMedia) return false;
    webTorchStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const track = webTorchStream.getVideoTracks()[0];
    if (!track) return false;
    await track.applyConstraints({ advanced: [{ torch: true }] } as any);
    return true;
  } catch {
    if (webTorchStream) {
      webTorchStream.getTracks().forEach((t) => t.stop());
      webTorchStream = null;
    }
    return false;
  }
}

export function openDialerSafe(phone: string): boolean {
  const cleaned = String(phone || '').replace(/[^\d+]/g, '');
  if (!cleaned) return false;
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (bridge?.openDialer) return Boolean(bridge.openDialer(cleaned));
  window.location.href = `tel:${cleaned}`;
  return true;
}

export function prepareSmsSafe(phone: string, body = ''): boolean {
  const cleaned = String(phone || '').replace(/[^\d+]/g, '');
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (bridge?.prepareSms) return Boolean(bridge.prepareSms(cleaned, body));
  window.location.href = `sms:${cleaned}${body ? `?body=${encodeURIComponent(body)}` : ''}`;
  return true;
}

export function openWhatsAppChatSafe(phoneDigits: string, text = '', business = false): boolean {
  const digits = String(phoneDigits || '').replace(/[^\d]/g, '');
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (bridge?.openWhatsAppChat) return Boolean(bridge.openWhatsAppChat(digits, text, business));
  const url = digits
    ? `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`
    : `https://wa.me/${text ? `?text=${encodeURIComponent(text)}` : ''}`;
  window.open?.(url, '_blank', 'noopener,noreferrer');
  return true;
}

export function startNativeBackgroundVoice(apiBase: string, token: string, userName: string): boolean {
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (bridge?.startBackgroundVoiceService) {
    return Boolean(bridge.startBackgroundVoiceService(apiBase, token, userName));
  }
  return false;
}

export function stopNativeBackgroundVoice(): boolean {
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  if (bridge?.stopBackgroundVoiceService) {
    return Boolean(bridge.stopBackgroundVoiceService());
  }
  return false;
}

export function isNativeBackgroundVoiceRunning(): boolean {
  const bridge = typeof window !== 'undefined' ? window.AuraAndroidBridge : undefined;
  return Boolean(bridge?.isBackgroundVoiceRunning?.());
}
