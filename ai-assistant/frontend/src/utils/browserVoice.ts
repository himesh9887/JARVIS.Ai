export type VoiceGenderFilter = 'all' | 'female' | 'male';
export type VoiceLangFilter = 'all' | 'hi' | 'en';

const FEMALE_VOICE_HINTS =
  /swara|neerja|heera|kalpana|lekha|veena|aditi|kavya|priya|ananya|rachel|sarah|alice|laura|lily|jessica|matilda|aria|zira|samantha|victoria|karen|moira|tessa|serena|jenny|sonia|libby|natasha|ava|emma|allison|susan|female|woman|हिन्दी/i;

const MALE_VOICE_HINTS =
  /\b(madhur|prabhat|ravi|george|brian|adam|daniel|liam|roger|callum|charlie|eric|chris|will|antoni|david|mark|alex|fred|male|man|hemant|kunal|arjun|vikram)\b/i;

export function guessVoiceGender(name: string): 'female' | 'male' | 'unknown' {
  if (FEMALE_VOICE_HINTS.test(name) && !MALE_VOICE_HINTS.test(name)) return 'female';
  if (MALE_VOICE_HINTS.test(name)) return 'male';
  return 'unknown';
}

export function getBrowserVoices(opts?: { gender?: VoiceGenderFilter; lang?: VoiceLangFilter }): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const all = window.speechSynthesis.getVoices() || [];

  const filtered = all.filter((v) => {
    const l = v.lang.toLowerCase();
    if (opts?.lang === 'hi' && !l.startsWith('hi') && !/hindi|हिन्दी|swara|madhur|kalpana|lekha|hemant/i.test(v.name)) return false;
    if (opts?.lang === 'en' && !l.startsWith('en')) return false;
    if (opts?.gender === 'female') {
      const g = guessVoiceGender(v.name);
      if (g === 'male') return false;
    }
    if (opts?.gender === 'male') {
      const g = guessVoiceGender(v.name);
      if (g !== 'male') return false;
    }
    return true;
  });

  // Sort: Hindi (hi-IN) & Indian English (en-IN) first, then Female first, then all others
  return [...filtered].sort((a, b) => {
    const score = (v: SpeechSynthesisVoice) => {
      let s = 0;
      const g = guessVoiceGender(v.name);
      if (g === 'female') s += 60;
      if (g === 'male') s += 20;
      if (/hi-in/i.test(v.lang)) s += 50;
      else if (/en-in/i.test(v.lang)) s += 35;
      else if (/en-/i.test(v.lang)) s += 15;
      return s;
    };
    return score(b) - score(a);
  });
}

export function getVoiceLabel(v: SpeechSynthesisVoice): string {
  const g = guessVoiceGender(v.name);
  const tag = g === 'female' ? 'Female' : g === 'male' ? 'Male' : 'Voice';
  const langTag = /^hi/i.test(v.lang) ? 'Hindi' : /^en-in/i.test(v.lang) ? 'English-IN' : v.lang;
  return `${v.name} · ${tag} · ${langTag}`;
}

export function pickBestFemaleVoice(lang: 'en' | 'hi' | 'hinglish', savedBrowserVoiceName?: string): SpeechSynthesisVoice | null {
  const voices = getBrowserVoices();
  if (voices.length === 0) return null;

  if (savedBrowserVoiceName) {
    const exact = voices.find((v) => v.name === savedBrowserVoiceName);
    if (exact) return exact;
  }

  const targetLang = (lang === 'hi' || lang === 'hinglish') ? 'hi' : 'en';
  const femaleMatch = voices.find(
    (v) => v.lang.toLowerCase().startsWith(targetLang) && guessVoiceGender(v.name) === 'female'
  );
  if (femaleMatch) return femaleMatch;

  // If Hindi/Hinglish requested and no female Hindi voice exists, still try ANY Hindi voice first!
  if (lang === 'hi' || lang === 'hinglish') {
    const anyHindi = voices.find((v) => v.lang.toLowerCase().startsWith('hi') || /hindi|हिन्दी/i.test(v.name));
    if (anyHindi) return anyHindi;
  }

  const anyFemale = voices.find((v) => guessVoiceGender(v.name) === 'female');
  if (anyFemale) return anyFemale;

  const langMatch = voices.find((v) => v.lang.toLowerCase().startsWith(targetLang));
  return langMatch || voices[0];
}

export function getSavedBrowserVoiceName(): string {
  try { return localStorage.getItem('aura_browser_voice') || ''; } catch { return ''; }
}

export function setSavedBrowserVoiceName(name: string): void {
  try { localStorage.setItem('aura_browser_voice', name); } catch { /* ignore */ }
}

export function speakWithBrowserVoice(opts: {
  text: string;
  lang: 'en' | 'hi' | 'hinglish';
  voiceName?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  onEnd?: () => void;
  onError?: () => void;
}): string | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    opts.onError?.();
    return null;
  }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(opts.text.slice(0, 1200));
  const chosen = pickBestFemaleVoice(opts.lang, opts.voiceName || getSavedBrowserVoiceName());
  const gender = chosen ? guessVoiceGender(chosen.name) : 'unknown';
  if (chosen) {
    u.voice = chosen;
    u.lang = chosen.lang;
  } else {
    u.lang = (opts.lang === 'hi' || opts.lang === 'hinglish') ? 'hi-IN' : 'en-IN';
  }
  u.rate = Math.max(0.75, Math.min(1.4, opts.rate ?? 1.0));
  u.volume = Math.max(0, Math.min(1, opts.volume ?? 1.0));
  // Keep natural pitch for male vs slightly softer pitch for female
  u.pitch = opts.pitch ?? (gender === 'male' ? 0.96 : 1.06);
  u.onend = () => opts.onEnd?.();
  u.onerror = () => opts.onError?.();
  window.speechSynthesis.speak(u);
  return chosen?.name || 'System default';
}
