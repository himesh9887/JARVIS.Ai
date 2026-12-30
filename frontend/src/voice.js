/**
 * ZARA Voice System.
 *
 * Browser-based STT (Web Speech API) and TTS with server-side Edge neural
 * voice synthesis. Includes wake word detection, interruption support,
 * voice queue management, and sentence-level chunked playback for natural
 * conversational delivery.
 */

import { authFetch } from './auth.js?v=14';
import {
    VOICE_SETTLE_MS,
    SELF_ECHO_CONTENT_WINDOW_MS,
    DUPLICATE_COMMAND_WINDOW_MS,
    normalizeTranscript,
    isLikelyEcho,
    isDuplicateCommand,
} from './voice-guard.js';

const STOP_PHRASES = [
    'stop', 'cancel', 'stop listening', "that's all", 'goodbye', 'bye',
    'zara stop', 'zara sleep', 'go to sleep', 'deactivate', 'stop assistant',
    'ruk zara', 'ruk', 'band kar', 'so ja', 'bas',
];

// Interrupt-only phrases: while ZARA is speaking, these stop the current
// utterance but do NOT end the listening session (unlike the full
// deactivation phrases in STOP_PHRASES above, which also apply here since
// any of them said mid-speech should both cut her off and deactivate).
const INTERRUPT_PHRASES = ['stop', 'bas', 'ruk', 'ruk ja', 'chup', 'zara stop', 'stop zara'];

export class VoiceSystem {
    constructor() {
        this.recognition = null;
        this.synthesis = window.speechSynthesis;
        this.isListening = false;
        this.isSpeaking = false;
        this.wakeWordEnabled = true;
        this.wakeWord = 'zara';
        this.language = 'en-IN';
        this.speechRate = 1.0;
        this.volume = 1.0;
        this.continuousMode = false;
        this.preferFemale = true;
        this.autoSpeak = true;
        this.listeners = {};
        this.currentUtterance = null;
        this.currentAudio = null;

        // Server-side natural neural voice (edge-tts) — set from the backend's
        // status payload. Falls back to browser speechSynthesis automatically
        // if this is 'browser', or if an edge synthesis call ever fails.
        this.ttsProvider = 'browser';
        this.ttsVoice = null;

        // Voice queue — prevents overlapping audio. Only the latest response
        // plays; any in-flight speech is cancelled first.
        this._audioQueue = [];
        this._isPlayingQueue = false;
        this._abortController = null;

        // Duplicate-command guard — see DUPLICATE_COMMAND_WINDOW_MS.
        this._lastCommandText = null;
        this._lastCommandAt = 0;

        // Self-hearing guard — see voice-guard.js for why both of these are
        // needed on top of the isSpeaking flag. Updated only through
        // _markSpeakingStarted()/_markSpeakingEnded() below so every TTS
        // code path (chunked, single-shot Edge, browser speechSynthesis,
        // and manual interrupt/cancel) keeps them in sync the same way.
        this._lastSpokenText = null;
        this._speakingEndedAt = null;

        // TTS time-to-first-audio latency tracking — see
        // _logTtsFirstAudioLatency(). Debug-console only.
        this._speakRequestedAt = null;

        // Distinguishes an intentional stopListening() call from the
        // browser/engine ending the recognition session on its own (Chrome
        // silently stops SpeechRecognition after a period of silence or a
        // internal timeout even with continuous=true) — only the latter
        // should trigger an automatic restart while ZARA is still meant to
        // be actively listening.
        this._intentionalRecognitionStop = false;

        // Hard self-hearing gate — the PRIMARY defense (see voice-guard.js
        // module docs for why content/timing filtering alone isn't enough
        // against garbled real-world echo). True for the entire SPEAKING
        // duration plus the settle window after — recognition is actually
        // stopped, not just filtered, for as much of that window as
        // possible. onend must not auto-restart while this is true;
        // _markSpeakingEnded() owns clearing it and resuming listening.
        this._recognitionGatedForSpeech = false;
        this._recognitionResumeToken = 0;
        this.voiceSettleMs = VOICE_SETTLE_MS;

        // Server-side mic fallback (sounddevice + speech_recognition) — kicks in
        // automatically whenever browser SpeechRecognition hits 'network' error
        // (e.g. inside Electron / Antigravity preview tabs / Brave / Firefox).
        this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
        this.useServerStt = false;
        this._serverSttActive = false;
        this._serverSttAbort = null;
        this._networkErrorCount = 0;
        this._ttsFailSafeTimer = null;

        this._initRecognition();
    }

    setTtsProvider(provider, voice) {
        this.ttsProvider = provider === 'edge' ? 'edge' : 'browser';
        this.ttsVoice = voice || null;
    }

    _initRecognition() {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            console.warn('[ZARA Voice] Speech recognition not supported');
            this.emit('unsupported', 'stt');
            return;
        }

        this.recognition = new SpeechRecognition();
        // Android Chrome handles continuous=false far more reliably than continuous=true
        // (auto-restarted cleanly in onend while continuousMode is active).
        this.recognition.continuous = !this.isMobile;
        this.recognition.interimResults = true;
        this.recognition.lang = this.language;

        this.recognition.onresult = (event) => {
            let interim = '';
            let final = '';

            for (let i = event.resultIndex; i < event.results.length; i++) {
                const transcript = event.results[i][0].transcript;
                if (event.results[i].isFinal) {
                    final += transcript;
                } else {
                    interim += transcript;
                }
            }

            if (interim) {
                this.emit('interim', interim);
            }

            if (final) {
                this._handleFinalTranscript(final.trim());
            }
        };

        this.recognition.onstart = () => {
            this.isListening = true;
            this.emit('listening_started');
        };

        this.recognition.onend = () => {
            this.isListening = false;
            this.emit('listening_stopped');

            const wasIntentional = this._intentionalRecognitionStop;
            this._intentionalRecognitionStop = false;
            if (wasIntentional) return;

            // Stopped because ZARA is speaking (the hard self-hearing gate)
            // — _markSpeakingEnded() owns restarting recognition after the
            // settle window, not this handler. Restarting here would
            // defeat the whole point of the gate (recognition could come
            // back up mid-speech the moment .stop()'s onend fires, which
            // can happen well before TTS playback actually finishes).
            if (this._recognitionGatedForSpeech) return;

            // The browser/engine can end a recognition session on its own at
            // any time — Chrome silently stops SpeechRecognition after a
            // period of silence or an internal timeout even with
            // continuous=true — so an ACTIVATED session (continuousMode)
            // must restart itself here just like passive wake-word
            // listening does, or "ZARA stays listening until Boss says
            // stop" would silently break the first time the engine times
            // out. Never restarts after an intentional stopListening()/
            // deactivation (wasIntentional above), and never fights an
            // explicit wake-word-disabled state.
            if (this.useServerStt) return;
            if (this.continuousMode) {
                setTimeout(() => {
                    if (this.continuousMode && !this.useServerStt && !this._recognitionGatedForSpeech) {
                        this._startPassiveListening();
                    }
                }, 400);
            } else if (this.wakeWordEnabled) {
                setTimeout(() => {
                    if (this.wakeWordEnabled && !this.useServerStt && !this._recognitionGatedForSpeech) {
                        this._startPassiveListening();
                    }
                }, 500);
            }
        };

        this.recognition.onerror = (event) => {
            // Browser Web Speech API fails with 'network' in Electron/Antigravity/Brave
            // even when internet is fine — switch to Laptop Server Mic immediately on desktop!
            // On mobile over HTTPS, fall back to phone WAV upload STT (/api/stt/transcribe).
            if (event.error === 'network' || event.error === 'service-not-allowed') {
                this._networkErrorCount++;
                if (!this.isMobile && !this.useServerStt && this.continuousMode) {
                    console.warn('[ZARA Voice] Browser STT unavailable (' + event.error + ') — switching to Laptop Mic STT.');
                    this._switchToServerStt();
                } else if (this.isMobile && window.isSecureContext && this.continuousMode) {
                    console.warn('[ZARA Voice] Mobile Web Speech hit ' + event.error + ' — switching to phone WAV upload STT.');
                    this._recordPhoneAudioOnce();
                } else if (this.isMobile) {
                    this.emit('error', 'mobile-network');
                }
                return;
            }
            if (event.error !== 'no-speech' && event.error !== 'aborted') {
                console.error('[ZARA Voice] Recognition error:', event.error);
                this.emit('error', event.error);
            }
            if (this.continuousMode && !this.useServerStt && !this._recognitionGatedForSpeech && event.error !== 'not-allowed' && event.error !== 'service-not-allowed') {
                setTimeout(() => {
                    if (this.continuousMode && !this.useServerStt && !this._recognitionGatedForSpeech && !this.isListening) {
                        this._startPassiveListening();
                    }
                }, 600);
            }
        };
    }

    _handleFinalTranscript(text) {
        const textLower = text.toLowerCase().trim();

        // ZARA must never react to her own voice. The PRIMARY defense
        // against this is architectural, not a check here: recognition is
        // actually stopped (see _markSpeakingStarted) for the whole
        // SPEAKING duration plus a settle window after, so most of the
        // time this function simply isn't called with ZARA's own audio at
        // all. What follows is defense-in-depth for what a hard stop can't
        // fully close: recognition.stop() isn't instantaneous, so a result
        // for audio captured in the brief window before it took effect can
        // still arrive here — either while isSpeaking briefly reads true,
        // or just after, within the settle/content-echo windows checked by
        // isLikelyEcho(). Real garbled acoustic echo (e.g. "that are ready
        // hai batao kya karna hai" from ZARA saying something completely
        // different) will often NOT textually resemble what she said, so
        // isLikelyEcho()'s content check alone was never going to be
        // sufficient — see voice-guard.js module docs for the full
        // reasoning behind hard-gating as the real fix.
        // isLikelyEcho()'s own timing sub-check is intentionally disabled
        // here (settleMs: 0) — _recognitionGatedForSpeech above already
        // covers that exact window, precisely, using the actual configured
        // voiceSettleMs. Re-applying isLikelyEcho's separate, independent
        // SELF_ECHO_SETTLE_MS on top would be a second, unsynchronized
        // timer doing the same job — harmless only by coincidence when the
        // two constants happen to agree, and a real bug the moment they
        // don't (a shorter voiceSettleMs would let the gate clear while
        // this second timer keeps blocking a genuinely new command).
        // What's left active here is purely the CONTENT-based check, for
        // the longer residual window after the gate has already cleared.
        const msSinceSpeakingEnded = this._speakingEndedAt === null ? Infinity : Date.now() - this._speakingEndedAt;
        const likelyEcho = !this.isSpeaking && isLikelyEcho(text, this._lastSpokenText, msSinceSpeakingEnded, {
            settleMs: 0,
            contentWindowMs: SELF_ECHO_CONTENT_WINDOW_MS,
        });

        // _recognitionGatedForSpeech is the SAME authoritative flag that
        // drives whether the recognizer itself is stopped — checking it
        // directly (rather than only re-deriving "are we probably still in
        // the danger window" from timestamps) covers the whole gated
        // period exactly, independent of content, and is what makes a
        // garbled/unrelated-looking echo transcript still get rejected.
        if (this.isSpeaking || this._recognitionGatedForSpeech || likelyEcho) {
            const isFullStop = STOP_PHRASES.includes(textLower);
            const isInterrupt = isFullStop || INTERRUPT_PHRASES.includes(textLower);
            if (isInterrupt) {
                this.stopSpeaking();
                if (isFullStop) {
                    this.continuousMode = false;
                    this.emit('continuous_stopped');
                } else {
                    this.emit('interrupted', text);
                }
            } else if (this._recognitionGatedForSpeech) {
                console.log('[ZARA Voice] Transcript ignored — recognition still gated for speech:', text);
            } else if (likelyEcho) {
                console.log('[ZARA Voice] Likely self-echo ignored:', text);
            }
            return;
        }

        // Check for wake word
        if (this.wakeWordEnabled && !this.continuousMode) {
            if (textLower.includes(this.wakeWord)) {
                // Extract command after wake word
                const afterWake = textLower.split(this.wakeWord).pop().trim();
                // Also support "zara suno" as a wake variant
                const cleanedAfter = afterWake.replace(/^(suno|sun)\s*/i, '').trim();
                if (cleanedAfter) {
                    this._emitCommand(cleanedAfter);
                } else {
                    // Just the wake word — enter active listening
                    this.continuousMode = true;
                    this.emit('wake_word_detected');
                    this.emit('active_listening');
                }
                return;
            }
            // No wake word — ignore in passive mode
            return;
        }

        // In continuous mode — process command (isSpeaking already handled above)
        if (this.continuousMode) {
            // Check for stop commands
            if (STOP_PHRASES.includes(textLower)) {
                this.continuousMode = false;
                this.emit('continuous_stopped');
                return;
            }

            this._emitCommand(text);
        }
    }

    /**
     * Emit a 'command' event, unless this exact transcript was just emitted
     * a moment ago (see DUPLICATE_COMMAND_WINDOW_MS) — guards against the
     * Web Speech API's occasional duplicate "final" result for one spoken
     * utterance without blocking a genuine, deliberate repeat later on.
     */
    _emitCommand(text) {
        const now = Date.now();
        const msSinceLastCommand = this._lastCommandAt ? now - this._lastCommandAt : Infinity;
        if (isDuplicateCommand(text, this._lastCommandText, msSinceLastCommand)) {
            console.log('[ZARA Voice] Duplicate transcript ignored:', text);
            return;
        }
        this._lastCommandText = normalizeTranscript(text);
        this._lastCommandAt = now;
        this.emit('command', text);
    }

    _startPassiveListening() {
        if (this.useServerStt) {
            if (this.continuousMode) this._runServerSttLoop();
            return;
        }
        if (this._recognitionGatedForSpeech) return;
        if (this.recognition && !this.isListening) {
            try {
                this.recognition.lang = this.language;
                this.recognition.start();
            } catch (e) {
                // Already started or busy restarting — retry once briefly
                if (this.continuousMode) {
                    setTimeout(() => {
                        if (this.continuousMode && !this._recognitionGatedForSpeech && !this.isListening) {
                            try { this.recognition.start(); } catch (_) {}
                        }
                    }, 350);
                }
            }
        }
    }

    _switchToServerStt() {
        this.useServerStt = true;
        this._intentionalRecognitionStop = true;
        try { this.recognition?.stop(); } catch (_) {}
        this.emit('stt_mode', 'server');
        this._runServerSttLoop();
    }

    async _runServerSttLoop() {
        if (this._serverSttActive) return;
        this._serverSttActive = true;
        while (this.continuousMode && this.useServerStt) {
            if (this.isSpeaking || this._recognitionGatedForSpeech) {
                await this._sleep(150);
                continue;
            }
            try {
                this._serverSttAbort = new AbortController();
                const resp = await authFetch('/api/stt/listen', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ language: this.language, timeout: 7 }),
                    signal: this._serverSttAbort.signal,
                });
                if (!resp.ok) {
                    await this._sleep(800);
                    continue;
                }
                const data = await resp.json();
                if (!this.continuousMode || this.isSpeaking || this._recognitionGatedForSpeech) {
                    continue;
                }
                if (data.status === 'ok' && data.text) {
                    // Self-echo protection for Server STT: tight window so fast follow-up commands still fire
                    const msSinceSpoke = this._speakingEndedAt === null ? Infinity : Date.now() - this._speakingEndedAt;
                    if (isLikelyEcho(data.text, this._lastSpokenText, msSinceSpoke, { settleMs: 900, contentWindowMs: 3000 })) {
                        console.log('[ZARA Voice] Server STT ignored self-echo:', data.text);
                        continue;
                    }
                    this.emit('interim', data.text);
                    this._handleFinalTranscript(data.text);
                } else if (data.status === 'unclear') {
                    this.emit('interim', 'Awaaz clear nahi aayi — phir boliye...');
                } else if (data.status === 'network_error' || data.status === 'error') {
                    this.emit('error', data.status);
                    await this._sleep(1000);
                }
            } catch (e) {
                if (e.name === 'AbortError') break;
                await this._sleep(600);
            }
        }
        this._serverSttActive = false;
    }

    async startListening() {
        this.continuousMode = true;

        // If on a phone over plain HTTP (not localhost/HTTPS), browsers block mic APIs!
        // Never silently switch a phone user to the laptop's microphone.
        if (this.isMobile && !window.isSecureContext) {
            this.continuousMode = false;
            this.emit('error', 'mobile-http');
            return;
        }

        // Re-check SpeechRecognition lazily on user gesture (some mobile webviews expose it late)
        if (!this.recognition && (window.SpeechRecognition || window.webkitSpeechRecognition)) {
            this._initRecognition();
        }

        // Desktop-only fallback to laptop microphone
        if (!this.isMobile && (this.useServerStt || !this.recognition)) {
            this.useServerStt = true;
            this.emit('stt_mode', 'server');
            this.emit('active_listening');
            this._runServerSttLoop();
            return;
        }

        if (this.isMobile && !this.recognition) {
            // Safari/Firefox/Brave on HTTPS without Web Speech: record WAV straight from phone mic & transcribe!
            this.emit('active_listening');
            await this._recordPhoneAudioOnce();
            return;
        }

        // Request explicit mic permission on mobile first gesture so Android/iOS shows the Allow prompt
        if (this.isMobile && navigator.mediaDevices?.getUserMedia) {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                stream.getTracks().forEach((t) => t.stop());
            } catch (err) {
                this.continuousMode = false;
                this.emit('error', 'not-allowed');
                return;
            }
        }

        if (!this.isListening) {
            try {
                this.recognition.lang = this.language;
                this.recognition.continuous = !this.isMobile;
                this.recognition.start();
            } catch (e) {
                // If SpeechRecognition fails to start on mobile, fall back to direct phone WAV recording!
                if (this.isMobile) {
                    await this._recordPhoneAudioOnce();
                }
            }
        }
        this.emit('active_listening');
    }

    /**
     * Universal Mobile Microphone Recorder (zero ffmpeg required!).
     * Captures mono PCM16 WAV from the PHONE's own mic via AudioContext,
     * auto-stops on silence (or after 7s), uploads to /api/stt/transcribe,
     * and emits 'command' so ZARA immediately executes the spoken task.
     */
    async _recordPhoneAudioOnce(maxMs = 7000) {
        if (this._phoneRecordingActive) return;
        if (!navigator.mediaDevices?.getUserMedia) {
            this.continuousMode = false;
            this.emit('error', 'mobile-http');
            return;
        }
        this._phoneRecordingActive = true;
        let stream = null;
        let ctx = null;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            ctx = new AudioCtx();
            const source = ctx.createMediaStreamSource(stream);
            const processor = ctx.createScriptProcessor(4096, 1, 1);
            const chunks = [];
            const inRate = ctx.sampleRate;
            let heardSpeech = false;
            let silentSince = null;
            const startedAt = Date.now();

            this.isListening = true;
            this.emit('listening_started');
            this.emit('interim', 'Recording from phone mic... boliye boss!');

            await new Promise((resolve) => {
                processor.onaudioprocess = (e) => {
                    const data = new Float32Array(e.inputBuffer.getChannelData(0));
                    chunks.push(data);
                    let sum = 0;
                    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
                    const rms = Math.sqrt(sum / data.length);
                    const now = Date.now();
                    if (rms > 0.025) {
                        heardSpeech = true;
                        silentSince = null;
                    } else if (heardSpeech) {
                        if (!silentSince) silentSince = now;
                        if (now - silentSince > 1100) { resolve(); return; }
                    }
                    if (!this.continuousMode || now - startedAt > maxMs) resolve();
                };
                source.connect(processor);
                processor.connect(ctx.destination);
            });

            processor.disconnect();
            source.disconnect();
            stream.getTracks().forEach((t) => t.stop());
            await ctx.close();
            this.isListening = false;
            this.emit('listening_stopped');

            if (!heardSpeech || chunks.length === 0) return;
            this.emit('interim', 'Transcribing phone voice...');
            const wavBlob = this._encodeWav16k(chunks, inRate);
            const resp = await authFetch(`/api/stt/transcribe?language=${encodeURIComponent(this.language || 'en-IN')}`, {
                method: 'POST',
                headers: { 'Content-Type': 'audio/wav' },
                body: wavBlob,
            });
            if (!resp.ok) { this.emit('error', 'mobile-network'); return; }
            const data = await resp.json();
            if (data.status === 'ok' && data.text) {
                this.emit('interim', data.text);
                this._emitCommand(data.text);
            } else if (data.status === 'network_error') {
                this.emit('error', 'mobile-network');
            }
        } catch (err) {
            this.continuousMode = false;
            this.emit('error', 'not-allowed');
        } finally {
            try { stream?.getTracks().forEach((t) => t.stop()); } catch (_) {}
            try { if (ctx && ctx.state !== 'closed') await ctx.close(); } catch (_) {}
            this._phoneRecordingActive = false;
            this.isListening = false;
        }
    }

    _encodeWav16k(floatChunks, inputSampleRate) {
        const total = floatChunks.reduce((s, c) => s + c.length, 0);
        const merged = new Float32Array(total);
        let offset = 0;
        for (const c of floatChunks) { merged.set(c, offset); offset += c.length; }

        const targetRate = 16000;
        const ratio = inputSampleRate / targetRate;
        const outLen = Math.floor(merged.length / ratio);
        const buffer = new ArrayBuffer(44 + outLen * 2);
        const view = new DataView(buffer);
        const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };

        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + outLen * 2, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, targetRate, true);
        view.setUint32(28, targetRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeStr(36, 'data');
        view.setUint32(40, outLen * 2, true);

        let pos = 44;
        for (let i = 0; i < outLen; i++) {
            const sample = Math.max(-1, Math.min(1, merged[Math.floor(i * ratio)] || 0));
            view.setInt16(pos, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);
            pos += 2;
        }
        return new Blob([buffer], { type: 'audio/wav' });
    }

    stopListening() {
        this.continuousMode = false;
        this._recognitionResumeToken++;
        if (this._serverSttAbort) {
            try { this._serverSttAbort.abort(); } catch (_) {}
            this._serverSttAbort = null;
        }
        if (this.recognition && this.isListening) {
            this._intentionalRecognitionStop = true;
            try {
                this.recognition.stop();
            } catch (e) {
                this._intentionalRecognitionStop = false;
            }
        }
    }

    enableWakeWord(enabled = true) {
        this.wakeWordEnabled = enabled;
        if (enabled) {
            this._startPassiveListening();
        } else {
            this.stopListening();
        }
    }

    // Known female voice names across common browser/OS voice packs — used as a
    // fallback signal when a voice isn't explicitly labeled "female" in its name.
    static FEMALE_VOICE_NAMES = [
        'female', 'zira', 'susan', 'samantha', 'victoria', 'karen', 'moira',
        'tessa', 'veena', 'heera', 'lekha', 'aditi', 'raveena', 'kalpana',
        'google uk english female', 'google us english', 'google हिन्दी',
        'hazel', 'catherine', 'linda',
    ];

    _pickVoice() {
        const voices = this.synthesis.getVoices();
        if (!voices.length) return null;

        const langPrefix = this.language.split('-')[0];
        const inLanguage = voices.filter(v => v.lang.startsWith(langPrefix));
        const pool = inLanguage.length ? inLanguage : voices;

        // Prioritize Microsoft Natural/Neural voices and Google voices first for clearest speech
        const naturalFemale = pool.find(v => {
            const n = v.name.toLowerCase();
            return (n.includes('natural') || n.includes('neural') || n.includes('neerja') || n.includes('swara'))
                && (!this.preferFemale || VoiceSystem.FEMALE_VOICE_NAMES.some(name => n.includes(name)) || n.includes('neerja') || n.includes('swara'));
        });
        if (naturalFemale) return naturalFemale;

        if (this.preferFemale) {
            const female = pool.find(v => {
                const n = v.name.toLowerCase();
                return VoiceSystem.FEMALE_VOICE_NAMES.some(name => n.includes(name));
            });
            if (female) return female;
        }

        // Fall back to a Google voice in-language, then any in-language voice.
        return pool.find(v => v.name.toLowerCase().includes('google')) || pool[0] || null;
    }

    setVoiceGender(preferFemale = true) {
        this.preferFemale = preferFemale;
    }

    /**
     * The single authoritative place isSpeaking flips true — every TTS
     * path (chunked, single-shot Edge, browser speechSynthesis) calls this
     * instead of setting the flag/emitting the event inline, so the
     * self-hearing guard's bookkeeping can never be forgotten in one path.
     *
     * Also where the PRIMARY self-hearing defense engages: recognition is
     * actually stopped (not just filtered) for the duration of SPEAKING.
     * See voice-guard.js module docs for why filtering alone is not
     * sufficient against garbled real-world echo.
     */
    _markSpeakingStarted() {
        this.isSpeaking = true;
        this._recognitionGatedForSpeech = true;
        this._recognitionResumeToken++;
        if (this.recognition && this.isListening) {
            this._intentionalRecognitionStop = true;
            try {
                this.recognition.stop();
            } catch (e) {
                this._intentionalRecognitionStop = false;
            }
        }
        // Fail-safe: never leave the microphone permanently locked if TTS audio stalls or fails to fire onended
        clearTimeout(this._ttsFailSafeTimer);
        this._ttsFailSafeTimer = setTimeout(() => {
            if (this.isSpeaking) {
                console.warn('[ZARA Voice] Speaking fail-safe triggered — reopening microphone.');
                this._markSpeakingEnded();
            }
        }, 12000);
        this.emit('speaking_started');
    }

    /**
     * Logs how long it took from speak() being called to actual audible
     * audio/speech starting — the client-side half of TTS latency (the
     * server logs its own time-to-first-chunk for /api/tts/chunked). Debug
     * console output only, per Phase 34/observability requirements — never
     * spoken or shown to Boss. Only fires once per speak() call.
     */
    _logTtsFirstAudioLatency() {
        if (this._speakRequestedAt == null) return;
        const latencyMs = Math.round(performance.now() - this._speakRequestedAt);
        console.debug(`[ZARA Voice] TTS time-to-first-audio: ${latencyMs}ms`);
        this._speakRequestedAt = null;
    }

    /**
     * The single authoritative place isSpeaking flips false — records
     * *when* speaking ended (used by the settle-window/content-echo check
     * in _handleFinalTranscript, and by the settle-window recognition
     * resume below) and always emits 'speaking_stopped' so the UI can
     * never get stuck showing "speaking" after an error or cancellation
     * that forgot to emit it.
     */
    _markSpeakingEnded() {
        clearTimeout(this._ttsFailSafeTimer);
        this._ttsFailSafeTimer = null;
        const wasSpeaking = this.isSpeaking;
        this.isSpeaking = false;
        // Only start the echo-detection clock from an ACTUAL end of speech —
        // stopSpeaking() is also called defensively when nothing was playing
        // (e.g. at the top of every speak() call, or on deactivate while
        // idle), and those calls must not reset it.
        if (wasSpeaking) {
            this._speakingEndedAt = Date.now();
            this._scheduleRecognitionResumeAfterSettle();
        }
        this.emit('speaking_stopped');
    }

    /**
     * Keeps recognition off for voiceSettleMs after speaking genuinely
     * ends, then clears the self-hearing gate and resumes listening (if
     * ZARA is still meant to be listening at all). Uses a resume token
     * rather than a plain timeout so that if ZARA starts speaking AGAIN
     * before this fires (_markSpeakingStarted() bumps the token), this
     * stale timer harmlessly no-ops instead of prematurely reopening the
     * mic mid-speech.
     */
    _scheduleRecognitionResumeAfterSettle() {
        const tokenAtSchedule = this._recognitionResumeToken;
        setTimeout(() => {
            if (this._recognitionResumeToken !== tokenAtSchedule) return; // superseded by a newer speaking cycle
            this._recognitionGatedForSpeech = false;
            if (this.continuousMode || this.wakeWordEnabled) {
                this._startPassiveListening();
            }
        }, this.useServerStt ? Math.max(this.voiceSettleMs, 1500) : this.voiceSettleMs);
    }

    /**
     * Lets the settle window be tuned at runtime (e.g. from a settings
     * panel) without touching the module-level default.
     */
    setVoiceSettleMs(ms) {
        if (Number.isFinite(ms) && ms >= 0) {
            this.voiceSettleMs = ms;
        }
    }

    /**
     * Speak text using sentence-level chunked playback for natural pauses.
     * Falls back to single-shot if chunked API fails.
     * Optionally nudged by an emotion/style hint from the server.
     */
    async speak(text, styleHint = null) {
        if (!text) return;
        // Strip emojis & markdown symbols so TTS never reads "red heart" or asterisks aloud
        const cleanText = String(text)
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
            .replace(/\*\*/g, '')
            .replace(/[#*_`]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        if (!cleanText) return;
        text = cleanText;
        this._lastSpokenText = text;
        // Time-to-first-audio latency — debug-only (console), never spoken
        // or shown to Boss. Cleared by _logTtsFirstAudioLatency() the first
        // time actual audio/speech begins for this call.
        this._speakRequestedAt = performance.now();
        this.stopSpeaking();

        if (this.ttsProvider === 'edge') {
            const played = await this._speakChunked(text);
            if (played) return;
            // Chunked failed, try single-shot Edge
            const singlePlayed = await this._speakViaEdgeSingle(text, styleHint);
            if (singlePlayed) return;
        }

        // Final fallback: browser speechSynthesis
        const rateDelta = styleHint?.rate_delta || 0;
        const pitchHz = styleHint?.pitch_hz || 0;
        const effectiveRate = Math.max(0.5, Math.min(2.0, this.speechRate + rateDelta));
        this._speakViaBrowser(text, effectiveRate, pitchHz);
    }

    /**
     * Chunked speech: streams sentence-level audio from /api/tts/chunked as
     * newline-delimited JSON and plays each segment as soon as it arrives —
     * sentence 1 starts playing while sentence 2+ are still being
     * synthesized server-side, instead of waiting for the whole reply.
     */
    async _speakChunked(text) {
        let sawAnyChunk = false;
        let playedAny = false;
        try {
            this._abortController = new AbortController();
            const resp = await authFetch('/api/tts/chunked', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    text,
                    rate: this.speechRate,
                    volume: this.volume,
                    voice: this.ttsVoice,
                }),
                signal: this._abortController.signal,
            });

            if (!resp.ok || !resp.body) return false;

            const reader = resp.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            this._markSpeakingStarted();

            while (true) {
                if (!this.isSpeaking) break; // interrupted mid-stream

                const { done, value } = await reader.read();
                if (value) buffer += decoder.decode(value, { stream: true });

                const lines = buffer.split('\n');
                buffer = lines.pop() ?? '';

                for (const line of lines) {
                    if (!this.isSpeaking) break;
                    if (!line.trim()) continue;

                    let chunk;
                    try {
                        chunk = JSON.parse(line);
                    } catch (e) {
                        continue;
                    }
                    sawAnyChunk = true;

                    if (chunk.audio) {
                        const audioData = Uint8Array.from(atob(chunk.audio), c => c.charCodeAt(0));
                        const blob = new Blob([audioData], { type: 'audio/mpeg' });
                        const url = URL.createObjectURL(blob);
                        this._logTtsFirstAudioLatency();
                        await this._playAudioUrl(url);
                        URL.revokeObjectURL(url);
                        playedAny = true;
                    } else if (chunk.text) {
                        // Edge failed for this chunk — use browser TTS
                        this._logTtsFirstAudioLatency();
                        await this._speakViaBrowserAsync(chunk.text);
                        playedAny = true;
                    }

                    if (chunk.pause_after_ms > 0 && this.isSpeaking) {
                        await this._sleep(chunk.pause_after_ms);
                    }
                }

                if (done) break;
            }

            this.currentAudio = null;
            this._markSpeakingEnded();
            return sawAnyChunk && playedAny;
        } catch (e) {
            if (e.name === 'AbortError') {
                // User interrupted — this is expected
                this._markSpeakingEnded();
                return true;
            }
            console.warn('[ZARA Voice] Chunked TTS failed, falling back:', e);
            this._markSpeakingEnded();
            return false;
        }
    }

    /**
     * Play a single audio URL and return a promise that resolves when done.
     */
    _playAudioUrl(url) {
        return new Promise((resolve, reject) => {
            const audio = new Audio(url);
            audio.volume = this.volume;
            this.currentAudio = audio;

            audio.onended = () => {
                this.currentAudio = null;
                resolve();
            };
            audio.onerror = (e) => {
                this.currentAudio = null;
                resolve(); // Don't reject — let the next chunk play
            };

            audio.play().catch(() => {
                this.currentAudio = null;
                resolve();
            });
        });
    }

    /**
     * Browser TTS wrapped in a promise for chunked playback.
     */
    _speakViaBrowserAsync(text) {
        return new Promise((resolve) => {
            if (!this.synthesis) { resolve(); return; }

            const utterance = new SpeechSynthesisUtterance(text);
            utterance.rate = this.speechRate;
            utterance.volume = this.volume;
            utterance.lang = this.language;

            const preferred = this._pickVoice();
            if (preferred) utterance.voice = preferred;

            utterance.onend = () => resolve();
            utterance.onerror = () => resolve();

            this.synthesis.speak(utterance);
        });
    }

    /**
     * Simple helper to wait for a duration.
     */
    _sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Single-shot Edge TTS (fallback if chunked fails).
     */
    async _speakViaEdgeSingle(text, styleHint = null) {
        const rateDelta = styleHint?.rate_delta || 0;
        const pitchHz = styleHint?.pitch_hz || 0;
        const effectiveRate = Math.max(0.5, Math.min(2.0, this.speechRate + rateDelta));

        try {
            const resp = await authFetch('/api/tts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    text,
                    rate: effectiveRate,
                    volume: this.volume,
                    pitch_hz: pitchHz,
                    voice: this.ttsVoice,
                }),
            });
            if (!resp.ok) return false;

            const blob = await resp.blob();
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audio.volume = this.volume;

            audio.onplay = () => {
                this._logTtsFirstAudioLatency();
                this._markSpeakingStarted();
            };
            const cleanup = () => {
                this.currentAudio = null;
                URL.revokeObjectURL(url);
                this._markSpeakingEnded();
            };
            audio.onended = cleanup;
            audio.onerror = cleanup;

            this.currentAudio = audio;
            await audio.play();
            return true;
        } catch (e) {
            console.warn('[ZARA Voice] Edge TTS single-shot failed:', e);
            return false;
        }
    }

    _speakViaBrowser(text, rate = this.speechRate, pitchHz = 0) {
        if (!this.synthesis) {
            console.warn('[ZARA Voice] Speech synthesis not supported');
            return;
        }

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = rate;
        utterance.volume = this.volume;
        utterance.lang = this.language;
        // Web Speech API pitch is a 0-2 scale (1 = default) — approximate the
        // Hz-based hint used by Edge TTS onto that scale.
        utterance.pitch = Math.max(0, Math.min(2, 1 + pitchHz / 50));

        const preferred = this._pickVoice();
        if (preferred) {
            utterance.voice = preferred;
        }

        utterance.onstart = () => {
            this._logTtsFirstAudioLatency();
            this._markSpeakingStarted();
        };

        utterance.onend = () => {
            this.currentUtterance = null;
            this._markSpeakingEnded();
        };

        utterance.onerror = (event) => {
            this.currentUtterance = null;
            // _markSpeakingEnded() always emits 'speaking_stopped' — this
            // used to skip it entirely on error, which could leave the UI
            // stuck showing "speaking" forever after a synthesis failure.
            this._markSpeakingEnded();
            if (event.error !== 'interrupted') {
                this.emit('error', event.error);
            }
        };

        this.currentUtterance = utterance;
        this.synthesis.speak(utterance);
    }

    stopSpeaking() {
        // Abort any in-flight fetch requests
        if (this._abortController) {
            this._abortController.abort();
            this._abortController = null;
        }

        // Stop browser speechSynthesis
        if (this.synthesis) {
            this.synthesis.cancel();
        }

        // Stop current HTML5 audio
        if (this.currentAudio) {
            this.currentAudio.pause();
            this.currentAudio.currentTime = 0;
            this.currentAudio = null;
        }

        this.currentUtterance = null;
        this._audioQueue = [];
        this._isPlayingQueue = false;
        this._markSpeakingEnded();
    }

    setLanguage(lang) {
        this.language = lang;
        if (this.recognition) {
            this.recognition.lang = lang;
        }
    }

    setSpeechRate(rate) {
        this.speechRate = rate;
    }

    setVolume(volume) {
        this.volume = Math.max(0, Math.min(1, volume));
    }

    setAutoSpeak(enabled) {
        this.autoSpeak = enabled;
    }

    on(event, callback) {
        if (!this.listeners[event]) {
            this.listeners[event] = [];
        }
        this.listeners[event].push(callback);
    }

    emit(event, data) {
        if (this.listeners[event]) {
            this.listeners[event].forEach(cb => cb(data));
        }
    }

    get isSupported() {
        return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    }

    get isTTSSupported() {
        return !!window.speechSynthesis;
    }
}
