import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura-jarvis-test-'));
process.env.SQLITE_PATH = path.join(tmpDir, 'jarvis.db');
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');

const { createApp } = await import('../src/index.js');
const { assessSafety } = await import('../src/services/jarvis/security.js');
const { hireSpecialistForPrompt, parseWhatsAppCommand } = await import('../src/services/jarvis/orchestrator.js');
const { extractMemoriesFromPrompt } = await import('../src/services/memoryExtractor.js');
const { detectSenderRelationship, isUrgentWhatsAppMessage } = await import('../src/services/jarvis/whatsappBridge.js');
const { parseOrderCommand } = await import('../src/services/jarvis/orderAssistant.js');
const { parseMobileOperatorIntent, validateAndFormatPhone, buildWhatsAppDeepLink } = await import('../src/services/jarvis/mobileOperator.js');

test('JARVIS smart router hires Desktop Agent for open youtube / apps and Friendly Companion for casual chat', () => {
  assert.equal(hireSpecialistForPrompt('open youtube').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('youtube kholo').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('ओपन व्हाट्सएप।').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('यूट्यूब खोलो').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('वॉल्यूम बढ़ाओ').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('open vs code').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('whatsapp open msg kr es number pr 9887442586 kiya kr rha h').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('priyanshi sister ko good morning ka msg kr whatsapp pr').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('Priyanshi ko message bhej good morning syster ji radhe-radhe yah message send kar WhatsApp per').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('Yadav ko WhatsApp per good morning boss ka message bhej de').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('Ravindra Yadav ko good morning ka message bhej de').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('Ravindra ko good morning ka message bhej WhatsApp per').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('unknown number 09876543210 ko good morning bhej de').primaryAgentId, 'desktop');
  const p1 = parseWhatsAppCommand('Priyanshi ko message bhej good morning syster ji radhe-radhe yah message send kar WhatsApp per');
  assert.deepEqual(p1, { recipient: 'Priyanshi', message: 'good morning syster ji radhe-radhe' });
  const p2 = parseWhatsAppCommand('प्रियांशी को मैसेज भेज गुड मॉर्निंग सिस्टर जी राधे राधे');
  assert.deepEqual(p2, { recipient: 'प्रियांशी', message: 'गुड मॉर्निंग सिस्टर जी राधे राधे' });
  const p3 = parseWhatsAppCommand('मैसेज भेज प्रियांशी को गुड मॉर्निंग');
  assert.deepEqual(p3, { recipient: 'प्रियांशी', message: 'गुड मॉर्निंग' });
  assert.equal(hireSpecialistForPrompt('youtube par lo-fi music search karo').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('Chura Liya Hai Tumne Jo Dil Ko song play on youtube').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('तारक मेहता लगा दे').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('तारक मेहता का उल्टा चश्मा लगा').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('तारक मेहता लगा').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('taarak mehta ka ooltah chashmah laga de').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('volume 60%').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('brightness kam karo').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('shut kr dde').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('cancel shutdown').primaryAgentId, 'desktop');
  assert.equal(hireSpecialistForPrompt('Hey kaise ho yaar?').primaryAgentId, 'companion');
  assert.equal(hireSpecialistForPrompt('fix my Python FastAPI bug').primaryAgentId, 'coding');
});

test('JARVIS safety classifier blocks shell abuse and gates sensitive actions', () => {
  assert.equal(assessSafety('rm -rf /important').blocked, true);
  assert.equal(assessSafety('powershell -enc ABC123').blocked, true);
  assert.equal(assessSafety('delete the project folder').requiresConfirmation, true);
  assert.equal(assessSafety('delete the project folder').kind, 'file_delete');
  assert.equal(assessSafety('send email to my manager').requiresConfirmation, true);
  assert.equal(assessSafety('send email to my manager').kind, 'external_message');
  assert.equal(assessSafety('whatsapp pr himesh ko msg kr ki kiya kr rha h').requiresConfirmation, true);
  assert.equal(assessSafety('whatsapp pr himesh ko msg kr ki kiya kr rha h').kind, 'external_message');
  assert.equal(assessSafety('make a payment of $200').requiresConfirmation, true);
  assert.equal(assessSafety('make a payment of $200').kind, 'payment');
  assert.equal(assessSafety('shutdown the computer').requiresConfirmation, true);
  assert.equal(assessSafety('shutdown the computer').kind, 'system_power');
  assert.equal(assessSafety('shut kr dde').requiresConfirmation, true);
  assert.equal(assessSafety('shut kr dde').kind, 'system_power');
  assert.equal(assessSafety('laptop band kr de').requiresConfirmation, true);
  assert.equal(assessSafety('laptop band kr de').kind, 'system_power');
  assert.equal(assessSafety('cancel shutdown').requiresConfirmation, false);
  const safe = assessSafety('What is my CPU and RAM usage right now?');
  assert.equal(safe.blocked, false);
  assert.equal(safe.requiresConfirmation, false);
});

test('Auto-memory extractor captures Hindi/Hinglish/English creator, purpose, and user facts', () => {
  const creator = extractMemoriesFromPrompt('yrr tujhe himesh rajput ne bnaya h');
  assert.equal(creator.some((m) => m.category === 'identity' && /himesh rajput/i.test(m.content)), true);

  const explicit = extractMemoriesFromPrompt('yaad rakhna mera exam 15 January ko hai');
  assert.equal(explicit.some((m) => /15 January/i.test(m.content)), true);

  const study = extractMemoriesFromPrompt('main BCA kr rha hu or website and app development seekh raha hu');
  assert.equal(study.some((m) => m.category === 'profile' && /BCA/i.test(m.content)), true);

  const q = extractMemoriesFromPrompt('tujhe kisne bnaya h?');
  assert.equal(q.length, 0);
});

test('WhatsApp relationship detector distinguishes family elders, Bhaiya, Sister, and Bhai friends', () => {
  assert.equal(detectSenderRelationship('Chacha Ji', 'Kahan ho beta').startsWith('FAMILY_ELDER'), true);
  assert.equal(detectSenderRelationship('Suresh Chachaji', 'Hi').includes('Chacha ji'), true);
  assert.equal(detectSenderRelationship('Ramesh Tauji', 'Hi').includes('Tau ji'), true);
  assert.equal(detectSenderRelationship('Papaji', 'Kahan ho').includes('Papa ji'), true);
  assert.equal(detectSenderRelationship('मम्मी', 'Khana kha liya?').includes('Mummy ji'), true);
  assert.equal(detectSenderRelationship('Nana Ji', 'Kaise ho').startsWith('FAMILY_ELDER'), true);
  assert.equal(detectSenderRelationship('Rohit Bhaiyaji', 'Call karna').startsWith('ELDER_BROTHER_BHAIYA'), true);
  assert.equal(detectSenderRelationship('Sister Ji', 'Bhaiya kahan ho').startsWith('SISTER_OR_GIRL_CALLING_BHAIYA'), true);
  assert.equal(detectSenderRelationship('Aman Dost', 'Kya scene hai').startsWith('FRIEND_BHAI'), true);
  assert.equal(isUrgentWhatsAppMessage('Bhai urgent Himesh se baat karni hai call karo'), true);
  assert.equal(isUrgentWhatsAppMessage('Good morning bhai'), false);
});

test('Mobile Operator validates E.164 phones, WhatsApp deep links, and structured intents', () => {
  const p = validateAndFormatPhone('09887442586');
  assert.equal(p.valid, true);
  assert.equal(p.e164, '+919887442586');
  const wa = buildWhatsAppDeepLink(p.digits, 'Namaste Boss', false);
  assert.equal(wa.webUrl, 'https://wa.me/919887442586?text=Namaste%20Boss');
  assert.equal(wa.androidPackage, 'com.whatsapp');

  const sms = parseMobileOperatorIntent('send sms to 9887442586 hello bhai');
  assert.equal(sms?.type, 'PREPARE_SMS');
  assert.equal(sms?.requiresConfirmation, true);

  const maps = parseMobileOperatorIntent('open maps India Gate');
  assert.equal(maps?.type, 'OPEN_MAPS');
  assert.equal(Boolean(maps?.deepLinkUrl?.includes('google.com/maps')), true);

  const timer = parseMobileOperatorIntent('set a timer for 10 minutes');
  assert.equal(timer?.type, 'SET_TIMER');
  assert.equal(timer?.params.seconds, 600);
});

test('Order assistant detects Zomato, Swiggy, and Blinkit intents cleanly', () => {
  const b = parseOrderCommand('Blinkit se Amul milk 1L order kar');
  assert.equal(b?.platform, 'blinkit');
  assert.equal(b?.items.toLowerCase().includes('amul milk'), true);

  const stt = parseOrderCommand('blancate open karo aur kuchh order karna hai Hamen');
  assert.equal(stt?.platform, 'blinkit');

  const z = parseOrderCommand('Zomato se order karna hai');
  assert.equal(z?.platform, 'zomato');
  assert.equal(z?.items, '');

  const s = parseOrderCommand('Swiggy par masala dosa COD me confirm order');
  assert.equal(s?.platform, 'swiggy');
  assert.equal(s?.isCheckoutConfirm, true);
  assert.equal(s?.paymentMethod, 'cod');
});

test('JARVIS API endpoints enforce auth, permissions, safety gates, telemetry, workflows, smart home, and emergency stop', async () => {
  const app = createApp();
  const server = app.listen(0);
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // Unauthenticated requests blocked
    const unauth = await fetch(`${base}/api/jarvis/status`);
    assert.equal(unauth.status, 401);

    // Register two users for isolation checks
    const r1 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'tony@stark.local', password: 'Password123!', displayName: 'Tony' }),
    });
    assert.equal(r1.status, 201);
    const cookie1 = r1.headers.get('set-cookie')!.split(';')[0];

    const r2 = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'guest@stark.local', password: 'Password123!', displayName: 'Guest' }),
    });
    assert.equal(r2.status, 201);
    const cookie2 = r2.headers.get('set-cookie')!.split(';')[0];

    // Status returns honest data without secrets
    const stRes = await fetch(`${base}/api/jarvis/status`, { headers: { Cookie: cookie1 } });
    assert.equal(stRes.status, 200);
    const stText = await stRes.text();
    assert.equal(stText.includes('sk_'), false);
    const stJson = JSON.parse(stText);
    assert.equal(stJson.online, true);

    // All specialist agents listed (including Friendly Companion, Coding, Research, Docs, Education, Projects, etc.)
    const agRes = await fetch(`${base}/api/jarvis/agents`, { headers: { Cookie: cookie1 } });
    assert.equal(agRes.status, 200);
    const agJson = await agRes.json() as any;
    assert.equal(agJson.agents.length, 13);
    assert.equal(agJson.agents.some((a: any) => a.id === 'companion'), true);

    // Blocked unrestricted shell command
    const blkRes = await fetch(`${base}/api/jarvis/orchestrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ prompt: 'run rm -rf / on my machine' }),
    });
    assert.equal(blkRes.status, 201);
    const blkJson = await blkRes.json() as any;
    assert.equal(blkJson.run.status, 'blocked');

    // Confirmation gate for file deletion
    const gateRes = await fetch(`${base}/api/jarvis/orchestrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ prompt: 'delete the downloads folder' }),
    });
    const gateJson = await gateRes.json() as any;
    assert.equal(gateJson.run.status, 'awaiting_confirmation');
    assert.equal(gateJson.run.confirmation_type, 'file_delete');

    // User 2 cannot read or confirm user 1's run
    const isoRun = await fetch(`${base}/api/jarvis/runs/${gateJson.run.id}`, { headers: { Cookie: cookie2 } });
    assert.equal(isoRun.status, 404);

    // Cancel gated run
    const cancelRes = await fetch(`${base}/api/jarvis/orchestrate/confirm/${gateJson.run.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ approve: false }),
    });
    const cancelJson = await cancelRes.json() as any;
    assert.equal(cancelJson.run.status, 'stopped');

    // Real system metrics collected
    const metRes = await fetch(`${base}/api/jarvis/system/metrics`, { headers: { Cookie: cookie1 } });
    assert.equal(metRes.status, 200);
    const metJson = await metRes.json() as any;
    assert.equal(typeof metJson.metrics.cpu.usagePct, 'number');
    assert.equal(metJson.metrics.memory.totalBytes > 0, true);
    assert.equal(metJson.metrics.disk.totalBytes > 0, true);

    // Monitor SSRF check rejects loopback for kind='website'
    const monRes = await fetch(`${base}/api/jarvis/monitors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ name: 'Internal', target_url: 'http://127.0.0.1:4000/health', kind: 'website' }),
    });
    assert.equal(monRes.status, 201);
    const monJson = await monRes.json() as any;
    assert.equal(monJson.monitor.last_status, 'down');

    // Screen awareness rejects request without explicit consent=true
    const noConsent = await fetch(`${base}/api/jarvis/screen/capture-and-analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ consent: false, source: 'provided_image', imageDataUrl: 'data:image/png;base64,AA==' }),
    });
    assert.equal(noConsent.status, 403);

    // Screen awareness with consent honestly reports missing Vision key (503) or upstream error for dummy image (502)
    const imgResp = await fetch(`${base}/api/jarvis/screen/capture-and-analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ consent: true, source: 'provided_image', imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=' }),
    });
    assert.equal(imgResp.status === 503 || imgResp.status === 502, true);

    // Desktop agent actions blocked when permissions default to false
    const appBlocked = await fetch(`${base}/api/jarvis/desktop/apps/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ app: 'notepad' }),
    });
    assert.equal(appBlocked.status, 403);

    // File deletion endpoint strictly requires confirmed=true
    const delNoConfirm = await fetch(`${base}/api/jarvis/desktop/files/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ path: 'C:\\temp\\test.txt', confirmed: false }),
    });
    assert.equal(delNoConfirm.status, 409);

    // Smart Home rejects commands to unauthorized device
    const devRes = await fetch(`${base}/api/jarvis/smart-home/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ name: 'Lab Light', device_type: 'light', room: 'Workshop', provider: 'home_assistant', entity_id: 'light.lab', authorized: false }),
    });
    assert.equal(devRes.status, 201);
    const devJson = await devRes.json() as any;
    const cmdBlocked = await fetch(`${base}/api/jarvis/smart-home/devices/${devJson.device.id}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ command: 'turn_on' }),
    });
    assert.equal(cmdBlocked.status, 403);

    // Workflows: create -> voice match -> execute real steps (system_check + personal_task + ai_report)
    const wfCreate = await fetch(`${base}/api/jarvis/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({
        name: 'Morning Check',
        trigger_type: 'voice',
        trigger_phrase: 'morning check',
        steps: [
          { type: 'system_check' },
          { type: 'personal_task', params: { title: 'Review JARVIS logs' } },
          { type: 'ai_report' },
        ],
      }),
    });
    assert.equal(wfCreate.status, 201);
    const wfJson = await wfCreate.json() as any;

    const matchRes = await fetch(`${base}/api/jarvis/workflows/voice-match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ phrase: 'Hey Jarvis run morning check please' }),
    });
    const matchJson = await matchRes.json() as any;
    assert.equal(matchJson.matched.id, wfJson.workflow.id);

    const wfRun = await fetch(`${base}/api/jarvis/workflows/${wfJson.workflow.id}/run`, {
      method: 'POST',
      headers: { Cookie: cookie1 },
    });
    assert.equal(wfRun.status, 200);
    const wfRunJson = await wfRun.json() as any;
    assert.equal(wfRunJson.result.status, 'completed');
    assert.equal(wfRunJson.result.stepResults.length, 3);

    // Enable desktop permissions then confirm Emergency Stop resets ALL back to false
    await fetch(`${base}/api/jarvis/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ desktop_permissions: { openApps: true, fileRead: true }, wake_word_enabled: true }),
    });
    const stopRes = await fetch(`${base}/api/jarvis/emergency-stop`, {
      method: 'POST',
      headers: { Cookie: cookie1 },
    });
    assert.equal(stopRes.status, 200);
    const afterSettings = await (await fetch(`${base}/api/jarvis/settings`, { headers: { Cookie: cookie1 } })).json() as any;
    assert.equal(afterSettings.settings.desktop_permissions.openApps, false);
    assert.equal(afterSettings.settings.desktop_permissions.fileRead, false);
    assert.equal(afterSettings.settings.wake_word_enabled, 0);

    // Audit log captured JARVIS actions
    const audRes = await fetch(`${base}/api/jarvis/audit`, { headers: { Cookie: cookie1 } });
    const audJson = await audRes.json() as any;
    assert.equal(audJson.logs.length >= 4, true);
  } finally {
    server.close();
  }
});
