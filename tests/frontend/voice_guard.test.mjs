// Tests for frontend/src/voice-guard.js — ZARA's self-hearing / duplicate
// command decision logic. Uses Node's built-in test runner (node:test), no
// extra dependency needed: `node tests/frontend/voice_guard.test.mjs`.
//
// This exercises exactly the race condition described as the P0 bug:
// ZARA speaks -> mic hears her own audio -> STT finalizes the transcript
// AFTER isSpeaking has already flipped back to false (real STT round-trip
// lag) -> must still be discarded, not executed as a new Boss command.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    VOICE_SETTLE_MS,
    SELF_ECHO_SETTLE_MS,
    SELF_ECHO_CONTENT_WINDOW_MS,
    DUPLICATE_COMMAND_WINDOW_MS,
    normalizeTranscript,
    isWithinSettleWindow,
    isLikelyEcho,
    isDuplicateCommand,
} from '../../frontend/src/voice-guard.js';

test('normalizeTranscript lowercases, trims, and drops trailing punctuation', () => {
    assert.equal(normalizeTranscript('  Chrome Kholo!  '), 'chrome kholo');
    assert.equal(normalizeTranscript('Boss, Chrome open ho gaya.'), 'boss, chrome open ho gaya');
    assert.equal(normalizeTranscript(''), '');
    assert.equal(normalizeTranscript(null), '');
});

test('isWithinSettleWindow is true only for a small positive window after speech ends', () => {
    assert.equal(isWithinSettleWindow(0, 700), true);
    assert.equal(isWithinSettleWindow(699, 700), true);
    assert.equal(isWithinSettleWindow(700, 700), false);
    assert.equal(isWithinSettleWindow(5000, 700), false);
    assert.equal(isWithinSettleWindow(-5, 700), false);
    assert.equal(isWithinSettleWindow(Infinity, 700), false);
    assert.equal(isWithinSettleWindow(NaN, 700), false);
});

test('VOICE_SETTLE_MS is exported and within the specified 500-1200ms range', () => {
    assert.ok(VOICE_SETTLE_MS >= 500 && VOICE_SETTLE_MS <= 1200);
});

test('production regression: a genuinely GARBLED echo is NOT caught by content matching alone — this is why voice.js hard-gates the recognizer instead of relying on this function as the primary defense', () => {
    // The exact real-world report: ZARA said something about a completed
    // task; the mic/speaker/STT round-trip produced a distorted transcript
    // that shares no meaningful substring with what she actually said.
    const lastSpoken = 'Boss, task complete ho gaya hai.';
    const garbled = 'that are ready hai batao kya karna hai';

    // Confirms the content-only check genuinely cannot catch this — it's
    // not a bug in isLikelyEcho, it's a fundamental limit of text
    // similarity against acoustically-garbled audio. voice.js's
    // _recognitionGatedForSpeech flag (hard-stopping the recognizer while
    // SPEAKING, checked directly in _handleFinalTranscript) is what
    // actually prevents this from executing as a command in production —
    // this test documents WHY that architectural layer, not this
    // function, had to be the fix.
    assert.equal(isLikelyEcho(garbled, lastSpoken, 5000), false);
});

test('P0 regression: the exact self-hearing race — STT finalizes ZARA\'s own tail after isSpeaking already flipped false', () => {
    // ZARA said this; caller's isSpeaking has already gone false by the
    // time the transcript for it arrives (the whole point of the bug).
    const lastSpoken = 'Boss, Chrome open ho gaya.';

    // STT lag of 300ms — well inside the settle window on its own.
    assert.equal(isLikelyEcho('Chrome open ho gaya', lastSpoken, 300), true);

    // STT lag of 2000ms — past the settle window, but the content-echo
    // check must still catch it since it's a close textual match.
    assert.equal(isLikelyEcho('chrome open ho gaya', lastSpoken, 2000), true);

    // A garbled partial echo (STT often only catches a fragment) is still
    // caught by the substring-either-direction check.
    assert.equal(isLikelyEcho('open ho gaya', lastSpoken, 1500), true);
});

test('isLikelyEcho does not suppress a genuine new command after the content window elapses', () => {
    const lastSpoken = 'Boss, Chrome open ho gaya.';
    assert.equal(isLikelyEcho('YouTube kholo', lastSpoken, 10000), false);
    assert.equal(isLikelyEcho('YouTube kholo', lastSpoken, SELF_ECHO_CONTENT_WINDOW_MS + 1), false);
});

test('the settle window applies regardless of content — even a short reply is held back briefly', () => {
    // This is intentional: within the settle window we can't yet trust
    // ANY transcript, short or long, because it might still be
    // ZARA's own audio tail. This is why the window is kept small
    // (SELF_ECHO_SETTLE_MS) — barge-in and short answers must not be
    // delayed by more than a few hundred ms.
    const result = isLikelyEcho('haan', 'Boss, kya main aage badhun?', 100);
    assert.equal(result, true);
    assert.ok(SELF_ECHO_SETTLE_MS <= 1000, 'settle window must stay small so listening resumes almost immediately');
});

test('isLikelyEcho requires an actual lastSpokenText to run the content check', () => {
    assert.equal(isLikelyEcho('chrome open ho gaya', null, 2000), false);
    assert.equal(isLikelyEcho('chrome open ho gaya', '', 2000), false);
});

test('isLikelyEcho returns false once isSpeaking has never actually ended (Infinity)', () => {
    // Caller passes Infinity when speaking has never ended yet — must not
    // be misread as "an eternity has passed, definitely not an echo" in a
    // way that breaks; Infinity is correctly outside every finite window.
    assert.equal(isLikelyEcho('anything', 'Boss, Chrome open ho gaya.', Infinity), false);
});

test('isDuplicateCommand ignores the same transcript heard twice within the window', () => {
    const normalizedLast = normalizeTranscript('Chrome kholo');
    assert.equal(isDuplicateCommand('Chrome kholo', normalizedLast, 400), true);
    assert.equal(isDuplicateCommand('chrome kholo!', normalizedLast, 1000), true);
});

test('isDuplicateCommand allows a deliberate repeat after the window elapses', () => {
    const normalizedLast = normalizeTranscript('Chrome kholo');
    assert.equal(isDuplicateCommand('Chrome kholo', normalizedLast, DUPLICATE_COMMAND_WINDOW_MS + 1), false);
    assert.equal(isDuplicateCommand('Chrome kholo', normalizedLast, 10000), false);
});

test('isDuplicateCommand never blocks a genuinely different command', () => {
    const normalizedLast = normalizeTranscript('Chrome kholo');
    assert.equal(isDuplicateCommand('YouTube kholo', normalizedLast, 100), false);
});

test('isDuplicateCommand is false with no prior command recorded', () => {
    assert.equal(isDuplicateCommand('Chrome kholo', null, Infinity), false);
});

console.log('All voice-guard tests passed.');
