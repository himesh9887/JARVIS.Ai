import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beginWelcomeAttempt,
  buildWelcomeGreeting,
  canTriggerWelcomeNow,
  completeWelcomeAttempt,
  getTimeOfDayPeriod,
  resetWelcomeSessionForTest,
} from '../src/services/jarvisWelcome.ts';

// Minimal sessionStorage mock for Node test runner
const store = new Map<string, string>();
(globalThis as any).sessionStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};

test('Time-based greetings cover Morning, Afternoon, Evening, and Night accurately', () => {
  assert.equal(getTimeOfDayPeriod(new Date(2027, 0, 2, 7, 30)), 'morning');
  assert.equal(getTimeOfDayPeriod(new Date(2027, 0, 2, 13, 15)), 'afternoon');
  assert.equal(getTimeOfDayPeriod(new Date(2027, 0, 2, 18, 45)), 'evening');
  assert.equal(getTimeOfDayPeriod(new Date(2027, 0, 2, 22, 10)), 'night');
  assert.equal(getTimeOfDayPeriod(new Date(2027, 0, 2, 2, 0)), 'night');

  const baseStatus = { online: true, aiConfigured: true, elevenlabsConfigured: true };

  const morning = buildWelcomeGreeting({ now: new Date(2027, 0, 2, 8, 0), status: baseStatus, internetOnline: true, micPermission: 'granted' });
  assert.match(morning.text, /^Good Morning, Sir! मैं JARVIS हूँ।/);
  assert.match(morning.text, /आपके सभी सिस्टम तैयार हैं/);

  const afternoon = buildWelcomeGreeting({ now: new Date(2027, 0, 2, 14, 0), status: baseStatus, internetOnline: true, micPermission: 'granted' });
  assert.match(afternoon.text, /^Good Afternoon, Sir!/);

  const evening = buildWelcomeGreeting({ now: new Date(2027, 0, 2, 19, 0), status: baseStatus, internetOnline: true, micPermission: 'granted' });
  assert.match(evening.text, /^Good Evening, Sir!/);

  const night = buildWelcomeGreeting({ now: new Date(2027, 0, 2, 23, 30), status: baseStatus, internetOnline: true, micPermission: 'granted' });
  assert.match(night.text, /^Good Evening, Sir!/);
  assert.match(night.text, /अभी हमें क्या काम करना है/);
});

test('System status awareness reports unavailable voice, denied mic, and offline internet honestly', () => {
  const voiceDown = buildWelcomeGreeting({
    now: new Date(2027, 0, 2, 9, 0),
    status: { online: true, aiConfigured: true, elevenlabsConfigured: false },
    internetOnline: true,
    micPermission: 'granted',
  });
  assert.equal(voiceDown.readiness.allSystemsReady, false);
  assert.ok(voiceDown.readiness.issues.some((i) => i.includes('हिंदी वॉइस सेवा')));
  assert.doesNotMatch(voiceDown.text, /आपके सभी सिस्टम तैयार हैं/);

  const micDenied = buildWelcomeGreeting({
    now: new Date(2027, 0, 2, 9, 0),
    status: { online: true, aiConfigured: true, elevenlabsConfigured: true },
    internetOnline: true,
    micPermission: 'denied',
  });
  assert.equal(micDenied.readiness.allSystemsReady, false);
  assert.ok(micDenied.readiness.issues.some((i) => i.includes('माइक्रोफ़ोन')));

  const offline = buildWelcomeGreeting({
    now: new Date(2027, 0, 2, 9, 0),
    status: null,
    internetOnline: false,
    micPermission: 'granted',
  });
  assert.equal(offline.readiness.allSystemsReady, false);
  assert.ok(offline.readiness.issues.some((i) => i.includes('इंटरनेट')));
});

test('Personalized context includes verified reminders and WhatsApp pending count without inventing anything', () => {
  const g = buildWelcomeGreeting({
    now: new Date(2027, 0, 2, 10, 0),
    status: { online: true, aiConfigured: true, elevenlabsConfigured: true, unacknowledgedAlerts: 1 },
    internetOnline: true,
    micPermission: 'granted',
    pendingReminders: 2,
    pendingWhatsApp: 3,
  });
  assert.match(g.text, /2 रिमाइंडर/);
  assert.match(g.text, /3 नए व्हाट्सएप मैसेज/);
  assert.match(g.text, /1 ज़रूरी अलर्ट/);
});

test('Duplicate greeting prevention blocks re-renders, repeated navigation, and refresh in same session', () => {
  resetWelcomeSessionForTest();
  assert.equal(canTriggerWelcomeNow(), true);
  assert.equal(beginWelcomeAttempt(), true);
  // While in progress, overlapping welcome is blocked
  assert.equal(beginWelcomeAttempt(), false);
  completeWelcomeAttempt(true);
  // After completion in same session (refresh or navigation), duplicate is blocked
  assert.equal(canTriggerWelcomeNow(), false);
  assert.equal(beginWelcomeAttempt(), false);
});
