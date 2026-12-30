/**
 * ZARA Voice Guard — pure self-hearing / duplicate-command decision logic.
 *
 * Deliberately has ZERO dependency on the DOM, SpeechRecognition, or
 * SpeechSynthesis, so it can be unit-tested directly under Node (see
 * tests/voice-guard.test.mjs) instead of only ever being exercised by hand
 * in a real browser. voice.js is the only caller in production.
 *
 * ---------------------------------------------------------------------
 * WHY THIS EXISTS (the actual self-hearing race, not just "isSpeaking"):
 * ---------------------------------------------------------------------
 * The Web Speech API has no acoustic echo cancellation, so while ZARA's
 * TTS audio is playing out of the speakers, the still-open microphone
 * picks it back up. A pure `isSpeaking` boolean checked at transcript-
 * handling time is insufficient for two separate reasons, confirmed by a
 * real production report:
 *
 *   (a) TIMING — speech recognition results can be finalized well after
 *       the audio that produced them was actually spoken (cloud STT
 *       round-trip, silence-detection buffering), so `isSpeaking` can
 *       have already flipped back to false by the time the tail end of
 *       ZARA's own sentence arrives as a "final" transcript.
 *   (b) GARBLING — real acoustic pickup of TTS audio through a physical
 *       mic/speaker path is frequently NOT a clean re-transcription of
 *       what was said. ZARA saying "Boss, task complete ho gaya hai" can
 *       come back from the recognizer as something like "that are ready
 *       hai batao kya karna hai" — a distorted, largely unrelated-looking
 *       string. A content-similarity check (substring/fuzzy match against
 *       ZARA's own last sentence) CANNOT reliably catch this, because
 *       there is no clean textual relationship to detect. Content echo
 *       matching is therefore only ever a secondary safety net here, not
 *       the primary defense.
 *
 * Given (b), the primary defense has to reduce how much of ZARA's own
 * audio the recognizer ever gets a chance to mishear in the first place —
 * i.e. actually stop SpeechRecognition while she is speaking, not just
 * filter whatever comes back. voice.js hard-gates the recognizer for the
 * full SPEAKING duration plus a VOICE_SETTLE_MS recovery window after
 * (recognition.stop() called on speak start; recognition.start() only
 * called again once the settle window elapses — see
 * _markSpeakingStarted/_markSpeakingEnded there). This does mean
 * continuous voice barge-in ("stop" spoken mid-sentence) is no longer
 * reliable, since the mic isn't listening for most of that window — the
 * UI Stop button remains the reliable interrupt path during SPEAKING.
 *
 * The two functions below remain as a SECONDARY layer for the narrow
 * residual race that hard-gating can't fully close (recognition.stop()
 * is not instantaneous, and MAY still finalize a result for audio
 * captured in the brief window before it actually takes effect):
 *
 *   1. SETTLE WINDOW — for a short period right after speaking ends,
 *      still treat incoming transcripts the same as while-speaking
 *      (interrupt-phrases-only).
 *   2. CONTENT ECHO MATCH — for a longer-but-bounded window after
 *      speaking ends, if the incoming transcript is a close textual
 *      match of what ZARA actually just said, treat it as an echo too.
 *      Only catches CLEAN echoes, not garbled ones — see (b) above for
 *      why hard-gating, not this, is the real fix for the garbled case.
 */

// How long to keep SpeechRecognition actually stopped after speaking ends
// before restarting it — the PRIMARY self-hearing defense. Kept within the
// user-specified 500-1200ms range: long enough to cover most STT
// finalization lag and speaker/room echo decay, short enough that
// listening still feels like it resumes almost immediately. Configurable
// per-instance via VoiceSystem.setVoiceSettleMs().
export const VOICE_SETTLE_MS = 900;

// How long after speaking ends to treat any transcript as suspect purely
// by timing, no content check needed — covers ordinary STT finalization
// lag for the last word(s) of ZARA's sentence. Kept small and
// configurable per Layer 6 of the spec: recognition must feel like it
// resumes almost immediately, not after a long dead zone.
export const SELF_ECHO_SETTLE_MS = 700;

// How long after speaking ends a transcript is still checked against the
// content of what ZARA said, for STT lag longer than the settle window.
// Bounded so a genuine, textually-similar command said well after ZARA
// finished (e.g. Boss repeating himself on purpose) is never suppressed.
export const SELF_ECHO_CONTENT_WINDOW_MS = 4000;

// The Web Speech API occasionally fires two "final" results for what was
// actually a single utterance (e.g. right around a recognition restart,
// or on some Android Chrome builds) — without a guard, "youtube kholo"
// heard twice in the same breath would open YouTube twice.
export const DUPLICATE_COMMAND_WINDOW_MS = 2500;

/** Lowercase, trim, collapse whitespace, and drop trailing punctuation —
 * the shared normalization used by every comparison below. */
export function normalizeTranscript(text) {
    return (text || '')
        .toLowerCase()
        .trim()
        .replace(/[.,!?…]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * True while a transcript is young enough after speaking ended to be
 * suspect purely by timing (Layer 1 above).
 */
export function isWithinSettleWindow(msSinceSpeakingEnded, settleMs = SELF_ECHO_SETTLE_MS) {
    return Number.isFinite(msSinceSpeakingEnded) && msSinceSpeakingEnded >= 0 && msSinceSpeakingEnded < settleMs;
}

/**
 * True if `candidateText` looks like an echo of `lastSpokenText` — either
 * because it arrived within the settle window, or because (within the
 * longer content window) it's a close textual match of what ZARA just
 * said. Only meaningful once the caller's own `isSpeaking` flag is
 * already false; while still speaking, the caller applies the same
 * interrupt-only handling unconditionally regardless of this function.
 *
 * @param {string} candidateText - the transcript just recognized
 * @param {string|null} lastSpokenText - the full text ZARA most recently spoke
 * @param {number} msSinceSpeakingEnded - ms since speaking_stopped fired (Infinity/NaN if it never has)
 */
export function isLikelyEcho(candidateText, lastSpokenText, msSinceSpeakingEnded, opts = {}) {
    const settleMs = opts.settleMs ?? SELF_ECHO_SETTLE_MS;
    const contentWindowMs = opts.contentWindowMs ?? SELF_ECHO_CONTENT_WINDOW_MS;
    const minMatchLength = opts.minMatchLength ?? 6;

    if (isWithinSettleWindow(msSinceSpeakingEnded, settleMs)) {
        return true;
    }

    if (!lastSpokenText) return false;
    if (!Number.isFinite(msSinceSpeakingEnded) || msSinceSpeakingEnded < 0 || msSinceSpeakingEnded >= contentWindowMs) {
        return false;
    }

    const candidate = normalizeTranscript(candidateText);
    const spoken = normalizeTranscript(lastSpokenText);
    if (candidate.length < minMatchLength || spoken.length < minMatchLength) {
        return false; // too short to compare safely — avoid false positives on "haan"/"ok"
    }

    return spoken.includes(candidate) || candidate.includes(spoken);
}

/**
 * True if `candidateText` is the same command as `lastCommandText`,
 * heard again within `windowMs` — a duplicate recognition event rather
 * than a deliberate repeat.
 */
export function isDuplicateCommand(candidateText, lastCommandText, msSinceLastCommand, windowMs = DUPLICATE_COMMAND_WINDOW_MS) {
    const candidate = normalizeTranscript(candidateText);
    if (!candidate || !lastCommandText) return false;
    if (candidate !== lastCommandText) return false;
    return Number.isFinite(msSinceLastCommand) && msSinceLastCommand >= 0 && msSinceLastCommand < windowMs;
}
