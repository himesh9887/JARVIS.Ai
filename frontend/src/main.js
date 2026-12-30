/**
 * ZARA Pro — Main Application Entry Point.
 *
 * Orchestrates WebSocket, Voice, Multi-view Dashboard, Laptop Control,
 * Interactive Q&A Cards, Live Telemetry, Mobile Pairing, and PWA Install.
 */

const WAKE_GREETINGS = ["Yes boss?", "Haan boss, bolo.", "Boliye boss?"];
const STOP_CONFIRMATIONS = [
    "Okay boss, main listening mode off kar rahi hoon. Jab bulao, aa jaungi.",
    "Theek hai boss, listening band kar rahi hoon.",
];

const VIEW_TITLES = {
    command: 'Command Center',
    team: 'AI Organization Team',
    control: 'Laptop Control Center',
    tasks: 'Tasks & Reminders',
    memory: 'Memory & Brain Profile',
    mobile: 'Mobile & Live Setup',
    settings: 'Settings',
};

import { ZaraWebSocket } from './websocket.js?v=14';
import { VoiceSystem } from './voice.js?v=14';
import { authFetch, saveTokenFromUrl, getToken } from './auth.js?v=14';
import { saveBackendFromUrl, getBackendUrl, setBackendUrl } from './config.js?v=14';

class ZaraApp {
    constructor() {
        saveBackendFromUrl();
        saveTokenFromUrl();

        this.ws = new ZaraWebSocket();
        this.voice = new VoiceSystem();
        this.currentState = 'idle';
        this.currentView = 'command';
        this.voiceEnabled = true;

        this.isActivated = false;
        this.guestMode = false;
        this._wakeLock = null;
        this._pendingGreeting = null;
        this._deferredInstallPrompt = null;
        this._allMemories = [];

        this._requestSeq = 0;
        this._latestRequestId = null;

        this.elements = {
            stateLabel: document.getElementById('state-label'),
            orbContainer: document.getElementById('orb-container'),
            chatMessages: document.getElementById('chat-messages'),
            chatInput: document.getElementById('chat-input'),
            btnSend: document.getElementById('btn-send'),
            btnMic: document.getElementById('btn-mic'),
            btnStop: document.getElementById('btn-stop'),
            btnActivate: document.getElementById('btn-activate'),
            btnActivateLabel: document.getElementById('btn-activate-label'),
            connectionStatus: document.getElementById('connection-status'),
            toolActivity: document.getElementById('tool-activity'),
            memoryIndicator: document.getElementById('memory-indicator'),
            orbParticles: document.getElementById('orb-particles'),
        };

        this._loadPersistedSettings();
        this._setupViews();
        this._setupWebSocket();
        this._setupVoice();
        this._setupActivation();
        this._setupUI();
        this._setupQuickActions();
        this._setupDirectControls();
        this._setupMemoryPanel();
        this._setupRemindersPanel();
        this._setupMobileAndPWA();
        this._setupTeamView();
        this._setupProfileEditor();
        this._setupCloudConfig();
        this._createParticles();
        this._updateGreetingLine();
        this._startClock();
        this._startTelemetryPolling();
        this._loadConfirmationSettings();
        this._loadToolsCatalog();

        // Check URL hash for shortcut launches
        const hashView = window.location.hash.replace('#', '');
        if (hashView && VIEW_TITLES[hashView]) {
            this.switchView(hashView);
        }

        this.ws.connect();
    }

    // ==================== Toast Feedback ====================

    showToast(message, type = 'info') {
        const container = document.getElementById('toast-container');
        if (!container) return;
        const el = document.createElement('div');
        el.className = `toast ${type}`;
        el.textContent = message;
        container.appendChild(el);
        setTimeout(() => {
            el.style.opacity = '0';
            setTimeout(() => el.remove(), 220);
        }, 2800);
    }

    // ==================== Persisted Settings ====================

    _loadPersistedSettings() {
        let saved = {};
        try {
            saved = JSON.parse(localStorage.getItem('zara-settings') || '{}');
        } catch (e) {
            saved = {};
        }
        this._settings = saved;

        const rate = saved.speechRate ?? 1.0;
        const volume = saved.volume ?? 1.0;
        const wakeword = saved.wakewordEnabled ?? true;
        const voiceOn = saved.voiceEnabled ?? true;
        const autoSpeak = saved.autoSpeak ?? true;
        const theme = saved.theme || 'dark';
        const language = saved.language || 'en-IN';

        this.voice.setSpeechRate(rate);
        this.voice.setVolume(volume);
        this.voice.setLanguage(language);
        this.voice.setAutoSpeak(autoSpeak);
        this.voiceEnabled = voiceOn;
        document.documentElement.setAttribute('data-theme', theme);

        const rateSlider = document.getElementById('setting-speech-rate');
        const rateValue = document.getElementById('speech-rate-value');
        if (rateSlider) rateSlider.value = rate;
        if (rateValue) rateValue.textContent = `${rate.toFixed(1)}x`;

        const volumeSlider = document.getElementById('setting-volume');
        const volumeValue = document.getElementById('volume-value');
        if (volumeSlider) volumeSlider.value = volume;
        if (volumeValue) volumeValue.textContent = `${Math.round(volume * 100)}%`;

        const wakeToggle = document.getElementById('setting-wakeword');
        if (wakeToggle) wakeToggle.checked = wakeword;

        const voiceToggle = document.getElementById('setting-voice');
        if (voiceToggle) voiceToggle.checked = voiceOn;

        const autoSpeakToggle = document.getElementById('setting-auto-speak');
        if (autoSpeakToggle) autoSpeakToggle.checked = autoSpeak;

        const themeSelect = document.getElementById('setting-theme');
        if (themeSelect) themeSelect.value = theme;

        const langSelect = document.getElementById('setting-language');
        if (langSelect) langSelect.value = language;
    }

    _saveSetting(key, value) {
        this._settings = this._settings || {};
        this._settings[key] = value;
        try {
            localStorage.setItem('zara-settings', JSON.stringify(this._settings));
        } catch (e) { /* private mode */ }
    }

    async _loadConfirmationSettings() {
        try {
            const resp = await authFetch('/api/settings');
            if (!resp.ok) return;
            const data = await resp.json();
            const highBox = document.getElementById('setting-confirm-high');
            const medBox = document.getElementById('setting-confirm-medium');
            if (highBox && data.confirm_high !== undefined) highBox.checked = data.confirm_high;
            if (medBox && data.confirm_medium !== undefined) medBox.checked = data.confirm_medium;
        } catch (e) { /* ignore until ready */ }
    }

    // ==================== Multi-View Routing ====================

    _setupViews() {
        document.querySelectorAll('.nav-item, .mob-tab').forEach((btn) => {
            btn.addEventListener('click', () => {
                const view = btn.dataset.view;
                if (view) this.switchView(view);
            });
        });

        document.querySelectorAll('[data-jump]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const view = btn.dataset.jump;
                if (view) this.switchView(view);
            });
        });
    }

    switchView(viewName) {
        if (!VIEW_TITLES[viewName]) return;
        this.currentView = viewName;

        document.querySelectorAll('.view').forEach((sec) => {
            sec.classList.toggle('active', sec.dataset.view === viewName);
        });
        document.querySelectorAll('.nav-item, .mob-tab').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.view === viewName);
        });

        const titleEl = document.getElementById('topbar-view-title');
        if (titleEl) titleEl.textContent = VIEW_TITLES[viewName];

        if (window.location.hash !== `#${viewName}`) {
            window.history.replaceState(null, '', `#${viewName}`);
        }

        if (viewName === 'control') {
            this._refreshTelemetry();
            this._loadLatestScreenshot();
        } else if (viewName === 'team') {
            this._loadAgentsTeam();
        } else if (viewName === 'memory') {
            this._refreshMemoryList();
            this._loadProfile();
        } else if (viewName === 'tasks') {
            this._refreshReminders();
        } else if (viewName === 'mobile') {
            this._loadMobileInfo();
            this._loadToolsCatalog();
            this._renderBackendConfig();
        }
    }

    // ==================== Clock & Greeting ====================

    _startClock() {
        const timeEl = document.getElementById('top-bar-time');
        const dateEl = document.getElementById('top-bar-date');
        const tick = () => {
            const now = new Date();
            if (timeEl) timeEl.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            if (dateEl) dateEl.textContent = now.toLocaleDateString([], { day: '2-digit', month: 'short' });
        };
        tick();
        setInterval(tick, 15000);
    }

    _updateGreetingLine() {
        const el = document.getElementById('greeting-line');
        if (!el) return;
        const hour = new Date().getHours();
        if (hour >= 5 && hour < 12) el.textContent = 'Good morning, Himesh';
        else if (hour >= 12 && hour < 17) el.textContent = 'Good afternoon, Himesh';
        else if (hour >= 17 && hour < 21) el.textContent = 'Good evening, Himesh';
        else el.textContent = 'Good night, Himesh';
    }

    // ==================== Live Telemetry ====================

    _startTelemetryPolling() {
        this._refreshTelemetry();
        setInterval(() => this._refreshTelemetry(), 8000);

        document.getElementById('btn-refresh-metrics')?.addEventListener('click', () => {
            this._refreshTelemetry();
            this.showToast('System metrics refreshed', 'success');
        });
    }

    async _refreshTelemetry() {
        try {
            const resp = await authFetch('/api/system/metrics');
            if (!resp.ok) return;
            const m = await resp.json();

            const cpu = Math.round(m.cpu_percent ?? 0);
            const ram = Math.round(m.memory_percent ?? 0);
            const disk = Math.round(m.disk_percent ?? 0);

            // Topbar pills
            const miniCpu = document.getElementById('mini-cpu');
            const miniRam = document.getElementById('mini-ram');
            const miniBatWrap = document.getElementById('mini-battery-wrap');
            const miniBat = document.getElementById('mini-battery');
            if (miniCpu) miniCpu.textContent = `${cpu}%`;
            if (miniRam) miniRam.textContent = `${ram}%`;
            if (m.battery_present && miniBatWrap && miniBat) {
                miniBatWrap.style.display = 'inline-block';
                miniBat.textContent = `${Math.round(m.battery_percent)}%${m.battery_plugged ? '⚡' : ''}`;
            }

            // Control center KPIs
            const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
            const setWidth = (id, p) => { const el = document.getElementById(id); if (el) el.style.width = `${Math.min(100, Math.max(0, p))}%`; };

            setText('kpi-cpu', `${cpu}%`);
            setWidth('kpi-cpu-bar', cpu);
            setText('kpi-cpu-sub', `${m.cpu_count || 1} cores · ${m.hostname || 'Laptop'}`);

            setText('kpi-ram', `${ram}%`);
            setWidth('kpi-ram-bar', ram);
            setText('kpi-ram-sub', `${m.memory_used_gb} / ${m.memory_total_gb} GB`);

            setText('kpi-disk', `${disk}%`);
            setWidth('kpi-disk-bar', disk);
            setText('kpi-disk-sub', `${m.disk_used_gb} / ${m.disk_total_gb} GB`);

            if (m.battery_present) {
                const bp = Math.round(m.battery_percent);
                setText('kpi-bat', `${bp}%${m.battery_plugged ? ' ⚡' : ''}`);
                setWidth('kpi-bat-bar', bp);
            } else {
                setText('kpi-bat', 'AC');
                setWidth('kpi-bat-bar', 100);
            }
            setText('kpi-wifi-sub', m.wifi_connected ? `WiFi: ${m.wifi_ssid || 'Connected'}` : 'WiFi: Disconnected');
            setText('sys-os-label', `${m.os || 'OS'} · Brightness ${m.brightness !== null && m.brightness !== undefined ? m.brightness + '%' : 'N/A'}`);
            setText('sys-uptime-label', `Uptime: ${m.uptime || '—'}`);

            // Processes table
            const tbody = document.getElementById('process-list-body');
            if (tbody && Array.isArray(m.top_apps)) {
                tbody.innerHTML = m.top_apps.map((app) => `
                    <tr>
                        <td>${this._escapeHtml(app.name)}</td>
                        <td class="mono">${app.instances}</td>
                        <td class="mono">${app.memory_mb} MB</td>
                    </tr>
                `).join('');
            }
        } catch (e) { /* backend offline or unavailable */ }
    }

    // ==================== Direct Controls & Screenshots ====================

    _setupDirectControls() {
        document.querySelectorAll('[data-tool]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const tool = btn.dataset.tool;
                let args = {};
                try {
                    args = JSON.parse(btn.dataset.args || '{}');
                } catch (e) { args = {}; }

                btn.disabled = true;
                try {
                    const res = await this._runTool(tool, args);
                    if (res && res.success) {
                        this.showToast(res.message || `${tool} done`, 'success');
                        if (tool === 'take_screenshot') {
                            this._loadLatestScreenshot();
                        }
                    } else if (res) {
                        this.showToast(res.message || res.error || 'Action failed', 'error');
                    }
                } finally {
                    btn.disabled = false;
                }
            });
        });

        document.getElementById('btn-capture-screen')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = 'Capturing...';
            try {
                const res = await this._runTool('take_screenshot', {});
                if (res && res.success) {
                    this._loadLatestScreenshot();
                    this.showToast('Screen captured!', 'success');
                } else {
                    this.showToast(res?.message || 'Screenshot failed', 'error');
                }
            } finally {
                btn.disabled = false;
                btn.textContent = 'Capture Screen';
            }
        });

        document.getElementById('btn-capture-camera')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = 'Capturing...';
            try {
                const res = await this._runTool('camera_snapshot', {});
                if (res && res.success) {
                    this._loadPreviewUrl('/api/camera/latest');
                    this.showToast('Camera snapshot captured by LENS!', 'success');
                } else {
                    this.showToast(res?.message || 'Camera unavailable', 'error');
                }
            } finally {
                btn.disabled = false;
                btn.textContent = '📷 Camera';
            }
        });
    }

    async _loadPreviewUrl(endpoint) {
        const img = document.getElementById('screenshot-img');
        const placeholder = document.getElementById('screenshot-placeholder');
        if (!img) return;
        try {
            const resp = await authFetch(`${endpoint}?t=${Date.now()}`);
            if (!resp.ok) return;
            const blob = await resp.blob();
            const url = URL.createObjectURL(blob);
            if (img.dataset.blobUrl) URL.revokeObjectURL(img.dataset.blobUrl);
            img.dataset.blobUrl = url;
            img.src = url;
            img.style.display = 'block';
            if (placeholder) placeholder.style.display = 'none';
        } catch (e) { /* none yet */ }
    }

    async _loadLatestScreenshot() {
        const img = document.getElementById('screenshot-img');
        const placeholder = document.getElementById('screenshot-placeholder');
        if (!img) return;
        try {
            const resp = await authFetch(`/api/screenshots/latest?t=${Date.now()}`);
            if (!resp.ok) return;
            const blob = await resp.blob();
            const url = URL.createObjectURL(blob);
            if (img.dataset.blobUrl) URL.revokeObjectURL(img.dataset.blobUrl);
            img.dataset.blobUrl = url;
            img.src = url;
            img.style.display = 'block';
            if (placeholder) placeholder.style.display = 'none';
        } catch (e) { /* none yet */ }
    }

    // ==================== Quick Actions ====================

    _setupQuickActions() {
        const handlers = {
            'open-vscode': () => this._runTool('open_application', { application: 'vscode' }),
            'open-chrome': () => this._runTool('open_application', { application: 'chrome' }),
            'open-terminal': () => this._runTool('open_application', { application: 'terminal' }),
            'open-explorer': () => this._runTool('open_application', { application: 'explorer' }),
            'open-calc': () => this._runTool('open_application', { application: 'calculator' }),
            'open-website': async () => {
                const url = prompt('Which website should ZARA open?', 'https://');
                if (!url) return null;
                return this._runTool('open_url', { url });
            },
            'search': async () => {
                const query = prompt('What should ZARA search?');
                if (!query) return null;
                return this._runTool('open_url', { url: `https://www.google.com/search?q=${encodeURIComponent(query)}` });
            },
            'screenshot': async () => {
                const r = await this._runTool('take_screenshot', {});
                if (r?.success) this._loadLatestScreenshot();
                return r;
            },
            'create-note': async () => {
                const text = prompt('Note content:');
                if (!text) return null;
                const stamp = new Date().toISOString().replace(/[:.]/g, '-');
                return this._runTool('write_file', { path: `data/notes/note-${stamp}.txt`, content: text });
            },
            'system-info': () => this._runTool('system_info', {}),
        };

        document.querySelectorAll('.quick-action-btn').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const handler = handlers[btn.dataset.action];
                if (!handler) return;
                btn.disabled = true;
                try {
                    const res = await handler();
                    if (res && res.success) this.showToast(res.message || 'Done', 'success');
                } finally {
                    btn.disabled = false;
                }
            });
        });
    }

    async _runTool(tool, args) {
        try {
            const resp = await authFetch('/api/tools/execute', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tool, args }),
            });
            const result = await resp.json();

            if (resp.status === 409) {
                this._addToolMessage({ tool, success: false, message: result.message || 'Needs confirmation — use chat instead.' });
                return result;
            }
            if (!resp.ok) {
                this._addToolMessage({ tool, success: false, message: result.error || 'Action failed.' });
                return result;
            }

            this._handleToolActivity([{ tool, success: result.success, message: result.message, needs_confirmation: false }]);
            this.ws.requestStatus();
            return result;
        } catch (e) {
            this.showToast('Could not reach ZARA backend', 'error');
            return null;
        }
    }

    // ==================== Memory Panel ====================

    _setupMemoryPanel() {
        const addBtn = document.getElementById('memory-add-btn');
        const addInput = document.getElementById('memory-add-input');
        const searchInput = document.getElementById('memory-search-input');

        const submit = async () => {
            const content = addInput.value.trim();
            if (!content) return;
            addBtn.disabled = true;
            try {
                const resp = await authFetch('/api/memory', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ content }),
                });
                if (resp.ok) {
                    addInput.value = '';
                    this._refreshMemoryList();
                    this.ws.requestStatus();
                    this.showToast('Memory saved', 'success');
                }
            } finally {
                addBtn.disabled = false;
            }
        };

        addBtn?.addEventListener('click', submit);
        addInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') submit();
        });
        searchInput?.addEventListener('input', () => {
            this._renderMemoryList(searchInput.value.trim().toLowerCase());
        });

        this._refreshMemoryList();
    }

    async _refreshMemoryList() {
        try {
            const resp = await authFetch('/api/memory');
            const data = await resp.json();
            this._allMemories = data.memories || [];
            const vaultCount = document.getElementById('memory-vault-count');
            if (vaultCount) vaultCount.textContent = this._allMemories.length;
            document.querySelectorAll('.memory-count').forEach((el) => { el.textContent = this._allMemories.length; });
            const searchTerm = (document.getElementById('memory-search-input')?.value || '').trim().toLowerCase();
            this._renderMemoryList(searchTerm);
        } catch (e) {
            const listEl = document.getElementById('memory-list');
            if (listEl) listEl.innerHTML = '<div class="empty-state">Couldn\'t load memories</div>';
        }
    }

    _renderMemoryList(filter = '') {
        const listEl = document.getElementById('memory-list');
        if (!listEl) return;
        const items = filter
            ? this._allMemories.filter((m) => (m.content || '').toLowerCase().includes(filter))
            : this._allMemories;

        if (items.length === 0) {
            listEl.innerHTML = `<div class="empty-state">${filter ? 'No matching memories' : 'No memories saved yet'}</div>`;
            return;
        }

        listEl.innerHTML = items.map((m) => `
            <div class="memory-item" data-id="${m.id}">
                <span class="memory-item-content">${this._escapeHtml(m.content)}</span>
                <button class="memory-item-delete" data-id="${m.id}" title="Forget this">✕</button>
            </div>
        `).join('');

        listEl.querySelectorAll('.memory-item-delete').forEach((btn) => {
            btn.addEventListener('click', async () => {
                await authFetch(`/api/memory/${btn.dataset.id}`, { method: 'DELETE' });
                this._refreshMemoryList();
                this.ws.requestStatus();
                this.showToast('Memory removed', 'success');
            });
        });
    }

    // ==================== Reminders Panel ====================

    _setupRemindersPanel() {
        this._reminderFilter = 'today';

        const addBtn = document.getElementById('reminder-add-btn');
        const titleInput = document.getElementById('reminder-add-title');
        const dueInput = document.getElementById('reminder-add-due');
        const recurrenceSelect = document.getElementById('reminder-add-recurrence');

        const submit = async () => {
            const title = titleInput.value.trim();
            const due_at = dueInput.value;
            if (!title || !due_at) {
                this.showToast('Enter title and due date/time', 'error');
                return;
            }
            addBtn.disabled = true;
            try {
                const resp = await authFetch('/api/reminders', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ title, due_at, recurrence: recurrenceSelect.value }),
                });
                const result = await resp.json();
                if (resp.ok) {
                    titleInput.value = '';
                    dueInput.value = '';
                    recurrenceSelect.value = 'none';
                    this._refreshReminders();
                    this.showToast('Reminder added!', 'success');
                } else {
                    this.showToast(result.message || 'Could not set reminder', 'error');
                }
            } finally {
                addBtn.disabled = false;
            }
        };

        addBtn?.addEventListener('click', submit);
        titleInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') submit();
        });

        document.getElementById('reminder-filter-tabs')?.addEventListener('click', (e) => {
            const btn = e.target.closest('.reminder-tab');
            if (!btn) return;
            document.querySelectorAll('.reminder-tab').forEach((t) => t.classList.remove('active'));
            btn.classList.add('active');
            this._reminderFilter = btn.dataset.filter;
            this._refreshReminders();
        });

        this._refreshReminders();
    }

    async _refreshReminders() {
        const listEl = document.getElementById('reminder-list');
        if (!listEl) return;
        const filter = this._reminderFilter || 'today';
        try {
            const resp = await authFetch(`/api/reminders?filter=${filter}`);
            const data = await resp.json();
            const reminders = data.reminders || [];
            const counts = data.counts || {};

            const badge = document.getElementById('nav-reminders-badge');
            const pendingCount = (counts.today || 0) + (counts.overdue || 0);
            if (badge) {
                badge.textContent = pendingCount;
                badge.style.display = pendingCount > 0 ? 'inline-flex' : 'none';
            }

            if (reminders.length === 0) {
                listEl.innerHTML = `<div class="empty-state">No ${filter} reminders</div>`;
                return;
            }

            listEl.innerHTML = reminders.map((r) => `
                <div class="reminder-item" data-id="${r.id}">
                    <div class="reminder-item-main">
                        <span class="reminder-item-title">${this._escapeHtml(r.title)}</span>
                        <span class="reminder-item-due">${this._formatReminderDue(r.due_at)}${r.recurrence !== 'none' ? ` · ${r.recurrence}` : ''}</span>
                    </div>
                    <div class="reminder-item-actions">
                        ${r.status === 'pending' ? `<button class="reminder-item-complete" data-id="${r.id}" title="Mark done">✓</button>` : ''}
                        <button class="reminder-item-delete" data-id="${r.id}" title="Delete">✕</button>
                    </div>
                </div>
            `).join('');

            listEl.querySelectorAll('.reminder-item-complete').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    await authFetch(`/api/reminders/${btn.dataset.id}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ status: 'completed' }),
                    });
                    this._refreshReminders();
                });
            });
            listEl.querySelectorAll('.reminder-item-delete').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    await authFetch(`/api/reminders/${btn.dataset.id}`, { method: 'DELETE' });
                    this._refreshReminders();
                });
            });
        } catch (e) {
            listEl.innerHTML = '<div class="empty-state">Couldn\'t load reminders</div>';
        }
    }

    _formatReminderDue(isoStr) {
        try {
            const d = new Date(isoStr);
            return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        } catch (e) {
            return isoStr;
        }
    }

    // ==================== AI Organization Team ====================

    _setupTeamView() {
        document.getElementById('btn-refresh-agents')?.addEventListener('click', () => {
            this._loadAgentsTeam();
            this.showToast('AI Team status refreshed', 'success');
        });
    }

    async _loadAgentsTeam() {
        const chiefSlot = document.getElementById('team-chief-slot');
        const grid = document.getElementById('team-specialists-grid');
        const logList = document.getElementById('delegation-log-list');
        const totalEl = document.getElementById('team-total-delegations');
        if (!grid) return;
        try {
            const resp = await authFetch('/api/agents');
            if (!resp.ok) return;
            const data = await resp.json();
            const agents = data.agents || [];
            const chief = agents.find((a) => a.id === 'chief');
            const specialists = agents.filter((a) => a.id !== 'chief');

            if (chief && chiefSlot) {
                chiefSlot.innerHTML = `
                    <div class="team-chief-banner">
                        <div class="team-avatar lg" style="color:${this._escapeHtml(chief.color)}">${this._escapeHtml(chief.icon)}</div>
                        <div class="team-chief-meta">
                            <div class="team-chief-title">${this._escapeHtml(chief.name)} — ${this._escapeHtml(chief.role)}</div>
                            <div class="team-chief-sub">${this._escapeHtml(chief.description)}</div>
                        </div>
                        <span class="agent-status-pill ${chief.status === 'working' ? 'working' : ''}">${this._escapeHtml(chief.status)} · ${chief.tasks_handled || 0}</span>
                    </div>`;
            }

            const samplePrompts = {
                research: 'Research latest AI agents',
                desktop: 'Laptop ka status batao',
                files: 'List files in current project',
                vision: 'Take a screenshot of my laptop',
                comms: 'List my reminders',
            };

            grid.innerHTML = specialists.map((a) => `
                <div class="agent-card">
                    <div class="agent-card-head">
                        <div class="team-avatar" style="color:${this._escapeHtml(a.color)}">${this._escapeHtml(a.icon)}</div>
                        <div class="agent-card-info">
                            <div class="agent-card-name">${this._escapeHtml(a.name)}</div>
                            <div class="agent-card-role">${this._escapeHtml(a.role)}</div>
                        </div>
                        <span class="agent-status-pill ${a.status === 'working' ? 'working' : ''}">${this._escapeHtml(a.status)}</span>
                    </div>
                    <div class="agent-card-desc">${this._escapeHtml(a.description)}</div>
                    <div class="agent-card-foot">
                        <span>${a.tool_count || 0} tools · ${a.tasks_handled || 0} tasks</span>
                        <button class="text-link-btn agent-try-btn" data-prompt="${this._escapeHtml(samplePrompts[a.id] || 'Hello')}">Assign →</button>
                    </div>
                </div>
            `).join('');

            grid.querySelectorAll('.agent-try-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this.switchView('command');
                    this._sendMessage(btn.dataset.prompt);
                });
            });

            if (totalEl) totalEl.textContent = `${data.total_delegations || 0} routed`;
            if (logList) {
                const del = data.recent_delegations || [];
                if (!del.length) {
                    logList.innerHTML = '<div class="empty-state">No delegations yet — send a command in Command Center!</div>';
                } else {
                    logList.innerHTML = del.map((d) => `
                        <div class="delegation-item">
                            <span class="delegation-route" style="color:${this._escapeHtml(d.color || '#22d3ee')}">ZARA → ${this._escapeHtml(d.to_name)}</span>
                            <span class="delegation-task">${this._escapeHtml(d.task || '')}</span>
                            <span class="mono muted-sm">${d.success ? '✓' : '✗'}</span>
                        </div>
                    `).join('');
                }
            }
        } catch (e) { /* ignore */ }
    }

    // ==================== Human-Brain Profile Editor ====================

    _setupProfileEditor() {
        document.getElementById('btn-save-profile')?.addEventListener('click', async () => {
            const contactsRaw = (document.getElementById('prof-contacts')?.value || '').split('\n');
            const contacts = {};
            for (const line of contactsRaw) {
                const idx = line.indexOf(':');
                if (idx > 0) {
                    const name = line.slice(0, idx).trim();
                    const num = line.slice(idx + 1).trim();
                    if (name && num) contacts[name] = num;
                }
            }
            const payload = {
                name: document.getElementById('prof-name')?.value.trim() || '',
                preferred_address: document.getElementById('prof-address')?.value.trim() || 'boss',
                languages: document.getElementById('prof-languages')?.value.trim() || '',
                timezone: document.getElementById('prof-timezone')?.value.trim() || '',
                bio: document.getElementById('prof-bio')?.value.trim() || '',
                goals: document.getElementById('prof-goals')?.value.trim() || '',
                custom_instructions: document.getElementById('prof-instructions')?.value.trim() || '',
                contacts,
            };
            try {
                const resp = await authFetch('/api/profile', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                });
                if (resp.ok) this.showToast('Brain profile saved!', 'success');
                else this.showToast('Failed to save profile', 'error');
            } catch (e) {
                this.showToast('Could not reach backend', 'error');
            }
        });
    }

    async _loadProfile() {
        try {
            const resp = await authFetch('/api/profile');
            if (!resp.ok) return;
            const data = await resp.json();
            const p = data.profile || {};
            const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
            set('prof-name', p.name);
            set('prof-address', p.preferred_address);
            set('prof-languages', p.languages);
            set('prof-timezone', p.timezone);
            set('prof-bio', p.bio);
            set('prof-goals', p.goals);
            set('prof-instructions', p.custom_instructions);
            const cLines = Object.entries(p.contacts || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
            set('prof-contacts', cLines);
        } catch (e) { /* ignore */ }
    }

    // ==================== Render / Vercel Cloud Backend Config ====================

    _setupCloudConfig() {
        document.getElementById('btn-save-backend-url')?.addEventListener('click', () => {
            const val = document.getElementById('backend-url-input')?.value.trim() || '';
            setBackendUrl(val);
            this._renderBackendConfig();
            this.showToast(val ? 'Backend URL saved — reconnecting...' : 'Switched back to local backend', 'success');
            setTimeout(() => window.location.reload(), 500);
        });
    }

    _renderBackendConfig() {
        const input = document.getElementById('backend-url-input');
        const status = document.getElementById('backend-url-status');
        const current = getBackendUrl();
        if (input) input.value = current;
        if (status) {
            status.textContent = current
                ? `Connected API target: ${current}`
                : 'Using same-origin local server (127.0.0.1 / LAN).';
        }
    }

    // ==================== Mobile PWA Install & Pairing ====================

    _setupMobileAndPWA() {
        const headerBtn = document.getElementById('btn-install-pwa-header');
        const mainBtn = document.getElementById('btn-install-pwa');
        const settingsBtn = document.getElementById('btn-install-pwa-settings');
        const statusEl = document.getElementById('pwa-install-status');

        const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
        if (isStandalone) {
            if (mainBtn) { mainBtn.textContent = '✓ App Installed'; mainBtn.disabled = true; }
            if (settingsBtn) { settingsBtn.textContent = '✓ Installed'; settingsBtn.disabled = true; }
            if (statusEl) statusEl.textContent = 'ZARA is already running as an installed app.';
            return;
        }

        if (headerBtn) headerBtn.style.display = 'grid';
        if (mainBtn) mainBtn.style.display = 'inline-block';

        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            this._deferredInstallPrompt = e;
            if (headerBtn) headerBtn.style.display = 'grid';
            if (mainBtn) { mainBtn.style.display = 'inline-block'; mainBtn.textContent = '📲 Install ZARA App Now'; }
            if (settingsBtn) settingsBtn.textContent = '📲 Install App Now';
            if (statusEl) statusEl.textContent = 'Ready for 1-tap installation!';
        });

        window.addEventListener('appinstalled', () => {
            this.showToast('ZARA installed successfully!', 'success');
            this._deferredInstallPrompt = null;
            if (mainBtn) { mainBtn.textContent = '✓ App Installed'; mainBtn.disabled = true; }
            if (settingsBtn) { settingsBtn.textContent = '✓ Installed'; settingsBtn.disabled = true; }
        });

        const triggerInstall = async () => {
            if (this._deferredInstallPrompt) {
                this._deferredInstallPrompt.prompt();
                const choice = await this._deferredInstallPrompt.userChoice;
                if (choice?.outcome === 'accepted') {
                    this.showToast('ZARA installed as an app!', 'success');
                }
                this._deferredInstallPrompt = null;
                return;
            }
            const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
            const guide = isIOS
                ? 'iPhone Safari: tap Share icon (⬆) → "Add to Home Screen"'
                : 'Chrome/Edge: tap menu (⋮) → "Install app" / "Add to Home screen" (use HTTPS or localhost for 1-tap prompt)';
            this.showToast(guide, 'info');
            if (statusEl) statusEl.textContent = guide;
            this._switchView?.('mobile');
        };

        headerBtn?.addEventListener('click', triggerInstall);
        mainBtn?.addEventListener('click', triggerInstall);
        settingsBtn?.addEventListener('click', triggerInstall);

        document.getElementById('btn-copy-pairing')?.addEventListener('click', async () => {
            const url = document.getElementById('pairing-url-text')?.textContent || '';
            if (!url) return;
            try {
                await navigator.clipboard.writeText(url);
                this.showToast('Pairing link copied!', 'success');
            } catch (e) {
                this.showToast('Copy failed — select and copy manually', 'error');
            }
        });
    }

    async _loadMobileInfo() {
        try {
            const resp = await authFetch('/api/mobile/info');
            if (!resp.ok) return;
            const info = await resp.json();

            const badge = document.getElementById('lan-status-badge');
            const desc = document.getElementById('mobile-pairing-desc');
            const box = document.getElementById('pairing-box');
            const urlEl = document.getElementById('pairing-url-text');
            const tip = document.getElementById('lan-host-tip');

            if (badge) {
                badge.textContent = info.is_lan_enabled ? 'LAN Active' : 'Local Only';
                badge.className = `badge-soft ${info.is_lan_enabled ? '' : 'warn'}`;
            }
            if (desc) {
                desc.textContent = info.lan_ip
                    ? `Laptop LAN IP detected: ${info.lan_ip} (port ${info.port}). Open this one-time link on your phone on the same WiFi.`
                    : 'No LAN IP detected right now. Connect to WiFi to pair your phone.';
            }
            if (info.pairing_url && box && urlEl) {
                urlEl.textContent = info.pairing_url;
                box.style.display = 'flex';
            }
            if (tip) {
                tip.style.display = info.is_lan_enabled ? 'none' : 'block';
            }
        } catch (e) { /* ignore */ }
    }

    async _loadToolsCatalog() {
        const container = document.getElementById('tools-catalog');
        const countEl = document.getElementById('tools-total-count');
        if (!container) return;
        try {
            const resp = await authFetch('/api/tools');
            if (!resp.ok) return;
            const data = await resp.json();
            const tools = data.tools || [];
            if (countEl) countEl.textContent = `${tools.length} tools`;
            container.innerHTML = tools.map((t) => `
                <div class="tool-card-mini">
                    <div class="tool-card-name">${this._escapeHtml(t.name)}</div>
                    <div class="tool-card-desc">${this._escapeHtml(t.description || '')}</div>
                </div>
            `).join('');
        } catch (e) { /* ignore */ }
    }

    // ==================== Activation ====================

    _setupActivation() {
        this.elements.btnActivate?.addEventListener('click', () => {
            if (this.isActivated) this._deactivate();
            else this._activate();
        });

        document.getElementById('btn-guest-mode')?.addEventListener('click', () => {
            const next = !this.guestMode;
            this._setGuestModeUI(next);
            this.ws.sendGuestMode(next);
            if (next && !this.isActivated) {
                this._activate();
            }
            this.showToast(next ? 'Guest Talk Mode ON (safe chat only)' : 'Guest Mode OFF — Welcome back Boss', 'info');
        });

        this.voice.on('continuous_stopped', () => {
            this._setActivationUI(false);
        });
    }

    _setGuestModeUI(active) {
        this.guestMode = Boolean(active);
        const btn = document.getElementById('btn-guest-mode');
        const label = document.getElementById('btn-guest-label');
        btn?.classList.toggle('active', this.guestMode);
        if (label) label.textContent = this.guestMode ? 'Guest On' : 'Guest Off';
    }

    async _acquireWakeLock() {
        try {
            if ('wakeLock' in navigator && !this._wakeLock) {
                this._wakeLock = await navigator.wakeLock.request('screen');
                this._wakeLock.addEventListener('release', () => { this._wakeLock = null; });
            }
        } catch (e) { /* unsupported or blocked */ }
    }

    _releaseWakeLock() {
        try {
            if (this._wakeLock) {
                this._wakeLock.release();
                this._wakeLock = null;
            }
        } catch (e) { /* ignore */ }
    }

    _activate() {
        this.isActivated = true;
        this._setActivationUI(true);
        // Listen IMMEDIATELY — do NOT speak a greeting over the user and lock the mic!
        this.voice.startListening();
        this._acquireWakeLock();
        this.elements.btnMic?.classList.add('active');
    }

    _setVoiceLiveBar(text, isError = false, actionHtml = '') {
        const bar = document.getElementById('voice-live-bar');
        const label = document.getElementById('voice-live-text');
        if (!bar || !label) return;
        bar.style.display = 'flex';
        bar.classList.toggle('error', Boolean(isError));
        if (actionHtml) {
            label.innerHTML = `${this._escapeHtml(text)} ${actionHtml}`;
        } else {
            label.textContent = text;
        }
    }

    _hideVoiceLiveBar() {
        const bar = document.getElementById('voice-live-bar');
        if (bar) bar.style.display = 'none';
    }

    _deactivate() {
        this.isActivated = false;
        this._setActivationUI(false);
        this.voice.stopSpeaking();
        this.voice.stopListening();
        this._releaseWakeLock();
        this._hideVoiceLiveBar();
        this.elements.btnMic?.classList.remove('active');
        this.ws.sendCancel();
        this.setState('idle');
    }

    _setActivationUI(active) {
        this.elements.btnActivate?.classList.toggle('active', active);
        if (this.elements.btnActivateLabel) {
            this.elements.btnActivateLabel.textContent = active ? 'Voice On' : 'Voice Off';
        }
    }

    // ==================== WebSocket ====================

    _setupWebSocket() {
        this.ws.on('connected', () => this._updateConnectionStatus(true));
        this.ws.on('disconnected', () => {
            this._updateConnectionStatus(false);
            if (this.currentState === 'thinking') {
                this._removeTypingIndicator();
                this.setState('failed');
                this.showToast('Disconnected from ZARA server — reconnecting...', 'error');
            }
        });
        this.ws.on('status', (data) => this._handleStatusUpdate(data));
        this.ws.on('state', (data) => this.setState(data.state));
        this.ws.on('response', (data) => this._handleResponse(data));
        this.ws.on('tool_activity', (data) => this._handleToolActivity(data));
        this.ws.on('reminder_due', (data) => this._handleReminderDue(data));
    }

    // ==================== Voice ====================

    _setupVoice() {
        this.voice.on('command', (text) => this._sendMessage(text));

        this.voice.on('wake_word_detected', () => {
            this.setState('listening');
            const greeting = WAKE_GREETINGS[Math.floor(Math.random() * WAKE_GREETINGS.length)];
            this._addMessage('assistant', greeting);
            this.voice.speak(greeting);
        });

        this.voice.on('continuous_stopped', () => {
            this.setState('idle');
            const text = STOP_CONFIRMATIONS[Math.floor(Math.random() * STOP_CONFIRMATIONS.length)];
            this._addMessage('assistant', text);
            if (this.voiceEnabled) this.voice.speak(text);
        });

        this.voice.on('active_listening', () => {
            this.setState('listening');
            this.elements.btnMic?.classList.add('active');
            this._setVoiceLiveBar(
                this.voice.useServerStt
                    ? 'Laptop Mic Active — ab boliye boss (e.g. "Open Chrome" ya "Open WhatsApp")'
                    : 'Listening... ab boliye boss (e.g. "Open Chrome" ya "Open WhatsApp")',
                false
            );
        });

        this.voice.on('stt_mode', (mode) => {
            if (mode === 'server') {
                this._setVoiceLiveBar('Laptop Mic Active (auto-switched) — ab boliye boss!', false);
                this.showToast('Using Laptop Microphone directly!', 'success');
            }
        });

        this.voice.on('interim', (text) => {
            if (text && this.isActivated) {
                this._setVoiceLiveBar(`Heard: ${text}`, false);
            }
        });

        this.voice.on('error', (err) => {
            const msgs = {
                'not-allowed': 'Microphone blocked — browser address bar / site settings mein mic Allow karein.',
                'service-not-allowed': 'Speech recognition blocked — Chrome/Edge use karein.',
                'audio-capture': 'Microphone nahi mila — phone/laptop mic check karein.',
                'network': 'Speech recognition network error — internet check karein (auto-retrying...).',
                'mobile-network': 'Mobile Speech-to-Text network error — internet check karein ya keyboard mic (🎙️) use karein.',
                'mobile-http': 'Phone mic HTTP (192.168.x.x) par blocked hota hai! HTTPS link open karein ya chat box mein phone keyboard ka mic (🎙️) dabayein.',
                'mobile-unsupported': 'Is mobile browser mein Web Speech supported nahi hai — Chrome use karein ya keyboard mic (🎙️) dabayein.',
            };
            const text = msgs[err] || `Voice issue: ${err}`;
            let actionHtml = '';
            if (err === 'mobile-http') {
                const tok = getToken();
                const httpsUrl = `https://${window.location.hostname}:5443/${tok ? `?token=${encodeURIComponent(tok)}` : ''}`;
                actionHtml = `<a href="${httpsUrl}" style="display:inline-block;margin-left:8px;padding:4px 10px;border-radius:8px;background:#22d3ee;color:#080a0f;font-weight:700;text-decoration:none;">🔒 Switch to HTTPS</a>`;
            }
            this._setVoiceLiveBar(text, true, actionHtml);
            if (err === 'mobile-http' || err === 'mobile-unsupported' || err === 'not-allowed') {
                this.isActivated = false;
                this._setActivationUI(false);
                this.elements.btnMic?.classList.remove('active');
                this.showToast(text, 'error');
            }
        });

        this.voice.on('listening_stopped', () => {
            // Keep mic visually active while always-on continuousMode restarts!
            if (!this.isActivated) {
                this.elements.btnMic?.classList.remove('active');
                this._hideVoiceLiveBar();
                if (this.currentState === 'listening') this.setState('idle');
            }
        });

        this.voice.on('speaking_started', () => {
            this.setState('speaking');
            if (this.isActivated) this._setVoiceLiveBar('Speaking...', false);
        });
        this.voice.on('speaking_stopped', () => {
            if (this.currentState === 'speaking') this.setState('idle');
            if (this.isActivated) this._setVoiceLiveBar('Listening... boliye boss', false);
        });

        if (this.voice.isSupported) {
            this._updateStatusItem('status-voice', 'active', 'Ready');
        } else {
            this._updateStatusItem('status-voice', '', 'Unsupported');
        }
    }

    // ==================== UI & Settings ====================

    _setupUI() {
        this.elements.btnSend?.addEventListener('click', () => {
            const text = this.elements.chatInput.value.trim();
            if (text) {
                this._sendMessage(text);
                this.elements.chatInput.value = '';
            }
        });

        this.elements.chatInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.elements.btnSend.click();
            }
        });

        document.querySelectorAll('.hero-chip').forEach((chip) => {
            chip.addEventListener('click', () => {
                const prompt = chip.dataset.prompt;
                if (prompt) this._sendMessage(prompt);
            });
        });

        this.elements.btnMic?.addEventListener('click', () => {
            if (this.isActivated) this._deactivate();
            else this._activate();
        });

        this.elements.btnStop?.addEventListener('click', () => {
            this.voice.stopSpeaking();
            this.voice.stopListening();
            this.ws.sendCancel();
            this.setState('idle');
        });

        this._setupSettings();
        this.elements.chatInput?.focus();
    }

    _setupSettings() {
        // Provider live switch
        document.getElementById('btn-apply-provider')?.addEventListener('click', async () => {
            const select = document.getElementById('setting-provider');
            const feedback = document.getElementById('provider-switch-feedback');
            if (!select) return;
            const provider = select.value;
            try {
                const resp = await authFetch('/api/provider', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ provider }),
                });
                const data = await resp.json();
                if (resp.ok) {
                    if (feedback) feedback.textContent = `Switched live to ${provider}.`;
                    this.showToast(`AI provider switched to ${provider}`, 'success');
                    this.ws.requestStatus();
                } else {
                    if (feedback) feedback.textContent = data.message || 'Provider unavailable (check API key in .env).';
                    this.showToast(data.message || 'Provider unavailable', 'error');
                }
            } catch (e) {
                this.showToast('Failed to switch provider', 'error');
            }
        });

        const rateSlider = document.getElementById('setting-speech-rate');
        const rateValue = document.getElementById('speech-rate-value');
        rateSlider?.addEventListener('input', (e) => {
            const rate = parseFloat(e.target.value);
            this.voice.setSpeechRate(rate);
            if (rateValue) rateValue.textContent = `${rate.toFixed(1)}x`;
            this._saveSetting('speechRate', rate);
        });

        document.getElementById('setting-language')?.addEventListener('change', (e) => {
            this.voice.setLanguage(e.target.value);
            this._saveSetting('language', e.target.value);
        });

        document.getElementById('setting-wakeword')?.addEventListener('change', (e) => {
            this.voice.enableWakeWord(e.target.checked);
            this._saveSetting('wakewordEnabled', e.target.checked);
        });

        document.getElementById('setting-voice')?.addEventListener('change', (e) => {
            this.voiceEnabled = e.target.checked;
            this._saveSetting('voiceEnabled', e.target.checked);
        });

        document.getElementById('setting-theme')?.addEventListener('change', (e) => {
            document.documentElement.setAttribute('data-theme', e.target.value);
            this._saveSetting('theme', e.target.value);
        });

        const volumeSlider = document.getElementById('setting-volume');
        const volumeValue = document.getElementById('volume-value');
        volumeSlider?.addEventListener('input', (e) => {
            const vol = parseFloat(e.target.value);
            this.voice.setVolume(vol);
            if (volumeValue) volumeValue.textContent = `${Math.round(vol * 100)}%`;
            this._saveSetting('volume', vol);
        });

        const applyConfirmSetting = async (key, checked) => {
            try {
                await authFetch('/api/settings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ [key]: checked }),
                });
                this.showToast('Safety policy updated', 'success');
            } catch (e) { /* ignore */ }
        };
        document.getElementById('setting-confirm-high')?.addEventListener('change', (e) => applyConfirmSetting('confirm_high', e.target.checked));
        document.getElementById('setting-confirm-medium')?.addEventListener('change', (e) => applyConfirmSetting('confirm_medium', e.target.checked));

        document.getElementById('setting-auto-speak')?.addEventListener('change', (e) => {
            this.voice.setAutoSpeak(e.target.checked);
            this._saveSetting('autoSpeak', e.target.checked);
        });

        // Load & persist selectable neural voices (Hindi/English Male & Female)
        // Synced between BOTH Settings (#setting-tts-voice) and Profile (#prof-tts-voice)!
        const voiceSelect = document.getElementById('setting-tts-voice');
        const profVoiceSelect = document.getElementById('prof-tts-voice');
        const voiceFeedback = document.getElementById('voice-change-feedback');
        const profVoiceFeedback = document.getElementById('prof-voice-feedback');

        const applyVoiceSelection = async (chosen) => {
            this.voice.ttsVoice = chosen;
            this.voice.setVoiceGender(!/prabhat|madhur|guy|christopher|ryan|male/i.test(chosen));
            try { localStorage.setItem('zara-tts-voice', chosen); } catch (_) {}
            if (voiceSelect && voiceSelect.value !== chosen) voiceSelect.value = chosen;
            if (profVoiceSelect && profVoiceSelect.value !== chosen) profVoiceSelect.value = chosen;
            const info = document.getElementById('voice-provider-info');
            if (info) info.textContent = `Edge Neural · ${chosen}`;
            if (voiceFeedback) voiceFeedback.textContent = 'Saving voice...';
            if (profVoiceFeedback) profVoiceFeedback.textContent = 'Saving voice...';
            try {
                const resp = await authFetch('/api/voice/select', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ voice: chosen }),
                });
                const okMsg = resp.ok ? `Active: ${chosen}` : 'Saved locally (backend sync failed)';
                if (voiceFeedback) voiceFeedback.textContent = `${okMsg} — tap Test Neural Voice to preview!`;
                if (profVoiceFeedback) profVoiceFeedback.textContent = `${okMsg} — tap Preview to hear!`;
                if (resp.ok) this.showToast(`Voice changed to ${chosen}`, 'success');
            } catch {
                if (voiceFeedback) voiceFeedback.textContent = 'Saved locally';
                if (profVoiceFeedback) profVoiceFeedback.textContent = 'Saved locally';
            }
        };

        const previewVoiceById = async (btn, voiceId) => {
            if (!btn) return;
            const original = btn.textContent;
            btn.textContent = 'Playing...';
            btn.disabled = true;
            try {
                const resp = await authFetch('/api/voice/test', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ voice: voiceId || this.voice.ttsVoice || undefined }),
                });
                if (!resp.ok) throw new Error('Voice preview failed');
                const blob = await resp.blob();
                const url = URL.createObjectURL(blob);
                const audio = new Audio(url);
                audio.volume = this.voice.volume;
                await new Promise((resolve, reject) => {
                    audio.onended = resolve;
                    audio.onerror = reject;
                    audio.play().catch(reject);
                });
                URL.revokeObjectURL(url);
                this.showToast('Voice preview played!', 'success');
            } catch {
                this.showToast('Could not play preview — check internet/server.', 'error');
            } finally {
                btn.textContent = original;
                btn.disabled = false;
            }
        };

        if (voiceSelect || profVoiceSelect) {
            authFetch('/api/voices').then(async (r) => {
                if (!r.ok) return;
                const d = await r.json();
                const list = Array.isArray(d.voices) ? d.voices : [];
                if (list.length > 0) {
                    const optsHtml = list.map((v) => {
                        const label = v.label || `${v.name} (${v.locale || ''})`;
                        const tag = v.gender ? ` (${v.gender})` : '';
                        return `<option value="${this._escapeHtml(v.name)}">${this._escapeHtml(label)}${label.includes('Male') || label.includes('Female') ? '' : tag}</option>`;
                    }).join('');
                    if (voiceSelect) voiceSelect.innerHTML = optsHtml;
                    if (profVoiceSelect) profVoiceSelect.innerHTML = optsHtml;
                }
                const savedLocal = localStorage.getItem('zara-tts-voice');
                const active = savedLocal || d.current_voice || this.voice.ttsVoice || 'en-IN-NeerjaNeural';
                if (voiceSelect) voiceSelect.value = active;
                if (profVoiceSelect) profVoiceSelect.value = active;
                this.voice.ttsVoice = active;
            }).catch(() => {});

            voiceSelect?.addEventListener('change', (e) => applyVoiceSelection(e.target.value));
            profVoiceSelect?.addEventListener('change', (e) => applyVoiceSelection(e.target.value));
            document.getElementById('btn-prof-preview-voice')?.addEventListener('click', (e) => {
                previewVoiceById(e.currentTarget, profVoiceSelect?.value);
            });
        }

        const testVoiceBtn = document.getElementById('btn-test-voice');
        const testResult = document.getElementById('voice-test-result');
        testVoiceBtn?.addEventListener('click', async () => {
            const original = testVoiceBtn.textContent;
            testVoiceBtn.textContent = 'Generating...';
            testVoiceBtn.disabled = true;
            if (testResult) { testResult.textContent = ''; testResult.className = 'voice-test-result'; }
            try {
                const chosenVoice = voiceSelect?.value || this.voice.ttsVoice || undefined;
                const resp = await authFetch('/api/voice/test', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ voice: chosenVoice }),
                });
                if (!resp.ok) throw new Error('Voice synthesis failed');
                testVoiceBtn.textContent = 'Playing...';
                const blob = await resp.blob();
                const url = URL.createObjectURL(blob);
                const audio = new Audio(url);
                audio.volume = this.voice.volume;
                await new Promise((resolve, reject) => {
                    audio.onended = resolve;
                    audio.onerror = reject;
                    audio.play().catch(reject);
                });
                URL.revokeObjectURL(url);
                if (testResult) {
                    testResult.textContent = 'Voice test successful!';
                    testResult.className = 'voice-test-result success';
                }
            } catch (e) {
                if (testResult) {
                    testResult.textContent = 'Voice test failed — check internet/connection';
                    testResult.className = 'voice-test-result error';
                }
            } finally {
                setTimeout(() => {
                    testVoiceBtn.textContent = original;
                    testVoiceBtn.disabled = false;
                }, 700);
            }
        });
    }

    // ==================== State Management ====================

    setState(state) {
        this.currentState = state;
        if (this.elements.stateLabel) {
            this.elements.stateLabel.textContent = state.replace(/_/g, ' ').toUpperCase();
            this.elements.stateLabel.setAttribute('data-state', state);
        }
        document.getElementById('app')?.setAttribute('data-state', state);

        const showStop = ['thinking', 'executing', 'speaking', 'planning'].includes(state);
        if (this.elements.btnStop) {
            this.elements.btnStop.style.display = showStop ? 'grid' : 'none';
        }

        const bgGlow = document.querySelector('.bg-glow');
        if (bgGlow) {
            const colors = {
                idle: 'rgba(34, 211, 238, 0.11)',
                listening: 'rgba(16, 185, 129, 0.16)',
                thinking: 'rgba(99, 102, 241, 0.18)',
                planning: 'rgba(99, 102, 241, 0.18)',
                executing: 'rgba(245, 158, 11, 0.15)',
                speaking: 'rgba(34, 211, 238, 0.18)',
                waiting_for_confirmation: 'rgba(245, 158, 11, 0.18)',
                waiting_for_answer: 'rgba(129, 140, 248, 0.2)',
                error: 'rgba(239, 68, 68, 0.14)',
                failed: 'rgba(239, 68, 68, 0.14)',
            };
            bgGlow.style.background = `radial-gradient(circle, ${colors[state] || colors.idle} 0%, transparent 70%)`;
        }
    }

    _pulseSuccess() {
        const orb = this.elements.orbContainer;
        if (!orb) return;
        orb.classList.remove('pulse-success');
        void orb.offsetWidth;
        orb.classList.add('pulse-success');
        setTimeout(() => orb.classList.remove('pulse-success'), 800);
    }

    // ==================== Messaging & Interactive Q&A ====================

    _sendMessage(text) {
        const requestId = ++this._requestSeq;
        this._latestRequestId = requestId;
        this._addMessage('user', text);

        // Never spin forever when the backend server is offline!
        if (!this.ws.connected) {
            this.setState('failed');
            this._removeTypingIndicator();
            this._addMessage(
                'assistant',
                'Boss, ZARA server abhi offline hai — isliye reply nahi aa raha. '
                + 'Please `scripts\\start_forever.bat` double-click karke server start karein, yeh automatically reconnect ho jayega.'
            );
            this.showToast('Server offline — start scripts\\start_forever.bat', 'error');
            return;
        }

        this.ws.sendChat(text, requestId);
        this.setState('thinking');
        this._showTypingIndicator();

        // Client-side watchdog so UI can never stay stuck thinking for minutes
        if (this._replyWatchdog) clearTimeout(this._replyWatchdog);
        this._replyWatchdog = setTimeout(() => {
            if (String(this._latestRequestId) === String(requestId) && this.currentState === 'thinking') {
                this._removeTypingIndicator();
                this.setState('failed');
                this._addMessage('assistant', 'Boss, response aane mein zyada time lag gaya. Ek baar phir try karein.');
            }
        }, 35000);
    }

    _handleResponse(data) {
        const text = data.text || '';
        const isStale = data.request_id !== undefined && data.request_id !== null
            && String(data.request_id) !== String(this._latestRequestId);

        if (data.interim) {
            if (isStale) return;
            this._addMessage('assistant', text);
            return;
        }

        this._removeTypingIndicator();
        if (this._replyWatchdog) {
            clearTimeout(this._replyWatchdog);
            this._replyWatchdog = null;
        }

        if (typeof data.guest_mode === 'boolean') {
            this._setGuestModeUI(data.guest_mode);
        }
        if (data.auto_listen && !this.isActivated) {
            this._activate();
        }

        if (data.needs_confirmation) {
            this._addConfirmationMessage(text);
            this.setState('waiting_for_confirmation');
        } else if (data.needs_question && data.question_data) {
            this._addQuestionCard(data.question_data);
            this.setState('waiting_for_answer');
        } else {
            this._addMessage('assistant', text, data.client_action || null, data.agent || null);
            this.setState(data.state || 'idle');
            if (!data.state || data.state === 'idle') {
                this._pulseSuccess();
            }
        }

        const isRepeatFailure = data.state === 'failed' && text === this._lastSpokenFailureText;
        if (this.voiceEnabled && this.voice.autoSpeak && text && !isRepeatFailure && !isStale) {
            const plainText = text.replace(/\*\*/g, '').replace(/[#*_`]/g, '').replace(/\n+/g, '. ');
            this.voice.speak(plainText, data.emotion || null);
        }
        this._lastSpokenFailureText = data.state === 'failed' ? text : null;

        this.ws.requestStatus();
    }

    _addQuestionCard(qData) {
        const container = this.elements.chatMessages;
        const msg = document.createElement('div');
        msg.className = 'message message-assistant';
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const options = Array.isArray(qData.options) ? qData.options : [];
        const optionsHtml = options.length
            ? `<div class="question-options">${options.map((opt) =>
                `<button class="question-option-btn" type="button" data-answer="${this._escapeHtml(opt)}">${this._escapeHtml(opt)}</button>`
            ).join('')}</div>`
            : '';
        const ctxHtml = qData.context
            ? `<div class="question-context">${this._escapeHtml(qData.context)}</div>`
            : '';

        msg.innerHTML = `
            <div class="message-avatar">Z</div>
            <div class="message-content question-card">
                <div class="question-badge">? ZARA IS ASKING</div>
                <p><strong>${this._escapeHtml(qData.question || '')}</strong></p>
                ${ctxHtml}
                ${optionsHtml}
                <div class="question-reply-row">
                    <input type="text" class="question-reply-input" placeholder="Or type / speak your reply...">
                    <button class="btn-primary-sm question-reply-send" type="button">Reply</button>
                </div>
                <span class="message-time">${time}</span>
            </div>
        `;

        const card = msg.querySelector('.question-card');
        const finalize = (answer) => {
            if (!answer) return;
            card.querySelectorAll('.question-options, .question-reply-row').forEach((el) => el.remove());
            const tag = document.createElement('div');
            tag.className = 'question-answered-tag';
            tag.textContent = `Replied: ${answer}`;
            card.insertBefore(tag, card.querySelector('.message-time'));
            this._sendMessage(answer);
        };

        card.querySelectorAll('.question-option-btn').forEach((btn) => {
            btn.addEventListener('click', () => finalize(btn.dataset.answer));
        });
        const input = card.querySelector('.question-reply-input');
        const sendBtn = card.querySelector('.question-reply-send');
        sendBtn?.addEventListener('click', () => finalize(input.value.trim()));
        input?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') finalize(input.value.trim());
        });

        container.appendChild(msg);
        container.scrollTop = container.scrollHeight;
        input?.focus();
    }

    _handleToolActivity(tools) {
        if (!Array.isArray(tools)) return;
        const container = this.elements.toolActivity;
        if (container) {
            container.innerHTML = '';
            tools.forEach((tool) => {
                if (tool.needs_confirmation || tool.tool === 'ask_user') return;
                const item = document.createElement('div');
                item.className = `tool-activity-item ${tool.success ? 'success' : 'failed'}`;
                item.innerHTML = `<span>${tool.success ? '✓' : '✗'}</span><span>${this._escapeHtml(tool.tool)}: ${this._escapeHtml(tool.message || '')}</span>`;
                container.appendChild(item);
            });
        }
        tools.forEach((tool) => {
            if (!tool.needs_confirmation && tool.tool !== 'ask_user') {
                this._addToolMessage(tool);
            }
        });
    }

    _handleReminderDue(data) {
        const text = data.text || 'Boss, ek reminder due hai.';
        this._addMessage('assistant', text);
        this.showToast(text, 'info');
        if (this.voiceEnabled && this.voice.autoSpeak) {
            this.voice.speak(text, data.emotion || null);
        }
        const badge = document.getElementById('notif-badge');
        if (badge) {
            badge.textContent = (parseInt(badge.textContent, 10) || 0) + 1;
            badge.style.display = 'flex';
        }
        this._refreshReminders();
    }

    _handleStatusUpdate(data) {
        if (data.brain) {
            if (data.brain.brain_health) {
                this._updateBrainStatus(data.brain.brain_health, data.brain.retry_in_seconds || 0, data.brain.active_provider);
            }
            const provSelect = document.getElementById('setting-provider');
            if (provSelect && data.brain.active_provider) {
                provSelect.value = data.brain.active_provider;
            }
            const provList = document.getElementById('providers-health-list');
            if (provList && Array.isArray(data.brain.available_providers)) {
                provList.innerHTML = data.brain.available_providers.map((p) => {
                    const cls = p.available && p.health === 'connected' ? 'ok' : (p.available ? 'warn' : '');
                    return `<span class="provider-pill ${cls}">${this._escapeHtml(p.name)}: ${p.available ? this._escapeHtml(p.health) : 'no key'}</span>`;
                }).join('');
            }
        }
        if (data.tts_provider) {
            const localVoice = (() => { try { return localStorage.getItem('zara-tts-voice'); } catch { return null; } })();
            const activeVoice = localVoice || data.tts_voice || 'en-IN-NeerjaNeural';
            this.voice.setTtsProvider(data.tts_provider, activeVoice);
            const vs = document.getElementById('setting-tts-voice');
            if (vs && activeVoice) vs.value = activeVoice;
            const pvs = document.getElementById('prof-tts-voice');
            if (pvs && activeVoice) pvs.value = activeVoice;
            this._updateStatusItem('status-voice', 'active', data.tts_provider === 'edge' ? 'Neural' : 'Browser');
            const providerInfo = document.getElementById('voice-provider-info');
            if (providerInfo) {
                providerInfo.textContent = data.tts_provider === 'edge'
                    ? `Edge Neural · ${activeVoice}`
                    : 'Browser speechSynthesis';
            }
        }
        if (data.state) this.setState(data.state);
        if (data.message && this.elements.chatMessages?.children.length <= 1) {
            const firstMsg = this.elements.chatMessages.querySelector('.message-content p');
            if (firstMsg) firstMsg.innerHTML = this._escapeHtml(data.message);
            if (data.speak) this._pendingGreeting = data.message;
        }
        if (data.memory && data.memory.long_term) {
            const total = data.memory.long_term.total ?? 0;
            document.querySelectorAll('.memory-count').forEach((el) => { el.textContent = total; });
            const vc = document.getElementById('memory-vault-count');
            if (vc) vc.textContent = total;
        }
        if (data.task) this._renderTaskPanel(data.task);
        if (data.health && data.health.components) {
            const c = data.health.components;
            this._updateStatusItem('status-memory', c.memory ? 'active' : 'error', c.memory ? 'Ready' : 'Off');
            this._updateStatusItem('status-tools', c.tools ? 'active' : 'error', c.tools ? 'Ready' : 'Off');
            const pct = data.health.percent ?? 0;
            const hp = document.getElementById('health-percent');
            const hf = document.getElementById('health-bar-fill');
            if (hp) hp.textContent = `${pct}%`;
            if (hf) hf.style.width = `${pct}%`;
        }
    }

    _renderTaskPanel(task) {
        const currentEl = document.getElementById('task-current');
        const historyEl = document.getElementById('task-history');

        if (this._taskTimer) {
            clearInterval(this._taskTimer);
            this._taskTimer = null;
        }

        if (currentEl) {
            if (task.current_task) {
                const startedAt = task.current_task.created_at ? new Date(task.current_task.created_at) : null;
                currentEl.innerHTML = `
                    <div class="task-item">
                        <span class="task-desc">${this._escapeHtml(task.current_task.description)}</span>
                        <span class="task-state task-state-${task.current_task.state}">${task.current_task.state.replace(/_/g, ' ')}</span>
                    </div>
                    <div class="task-elapsed" id="task-elapsed">${startedAt ? this._formatElapsed(startedAt) : ''}</div>`;
                if (startedAt) {
                    this._taskTimer = setInterval(() => {
                        const el = document.getElementById('task-elapsed');
                        if (el) el.textContent = this._formatElapsed(startedAt);
                    }, 1000);
                }
            } else {
                currentEl.innerHTML = '<div class="empty-state">No active task right now</div>';
            }
        }

        if (historyEl) {
            const history = task.recent_history || [];
            if (history.length === 0) {
                historyEl.innerHTML = '<div class="empty-state">No tasks yet</div>';
            } else {
                historyEl.innerHTML = history.map((t) => `
                    <div class="task-item">
                        <span class="task-desc">${this._escapeHtml(t.description)}</span>
                        <span class="task-state task-state-${t.state}">${t.state.replace(/_/g, ' ')}</span>
                    </div>`).join('');
            }
        }
    }

    // ==================== Chat Helpers ====================

    _addMessage(role, text, clientAction = null, agent = null) {
        const container = this.elements.chatMessages;
        const msg = document.createElement('div');
        msg.className = `message message-${role === 'user' ? 'user' : 'assistant'}`;
        const avatar = role === 'user' ? 'U' : (agent?.icon || 'Z');
        const avatarStyle = (role !== 'user' && agent?.color)
            ? `style="border-color:${this._escapeHtml(agent.color)};color:${this._escapeHtml(agent.color)}"`
            : '';
        const agentBadgeHtml = (role !== 'user' && agent?.name)
            ? `<div class="agent-badge" style="color:${this._escapeHtml(agent.color || '#22d3ee')};border-color:${this._escapeHtml(agent.color || '#22d3ee')}44"><span class="agent-badge-dot"></span>${this._escapeHtml(agent.name)} · ${this._escapeHtml(agent.department || agent.role || 'Agent')}</div>`
            : '';
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        let actionHtml = '';
        if (clientAction && clientAction.url) {
            const isTel = clientAction.type === 'tel';
            const target = isTel ? '_self' : '_blank';
            const icon = isTel ? '📞' : '↗';
            const safeUrl = this._escapeHtml(clientAction.url);
            const safeLabel = this._escapeHtml(clientAction.label || (isTel ? 'Call Now' : 'Open'));
            actionHtml = `<div class="client-action-wrap"><a class="client-action-btn ${isTel ? 'tel' : ''}" href="${safeUrl}" target="${target}" rel="noopener">${icon} ${safeLabel}</a></div>`;
        }
        msg.innerHTML = `
            <div class="message-avatar" ${avatarStyle}>${this._escapeHtml(avatar)}</div>
            <div class="message-content">
                ${agentBadgeHtml}
                ${this._formatMessageText(text)}
                ${actionHtml}
                <span class="message-time">${time}</span>
            </div>`;
        container.appendChild(msg);
        container.scrollTop = container.scrollHeight;
    }

    _addToolMessage(tool) {
        const container = this.elements.chatMessages;
        const msg = document.createElement('div');
        msg.className = 'message message-tool';
        const badge = tool.success ? 'success' : 'failure';
        const icon = tool.success ? '✓' : '✗';
        msg.innerHTML = `
            <div class="message-content">
                <span class="tool-badge ${badge}">${icon} ${this._escapeHtml(tool.tool)}</span>
                ${tool.message ? ` — ${this._escapeHtml(tool.message)}` : ''}
            </div>`;
        container.appendChild(msg);
        container.scrollTop = container.scrollHeight;
    }

    _addConfirmationMessage(text) {
        const container = this.elements.chatMessages;
        const msg = document.createElement('div');
        msg.className = 'message message-assistant';
        msg.innerHTML = `
            <div class="message-avatar">Z</div>
            <div class="message-content">
                ${this._formatMessageText(text)}
                <div class="confirmation-buttons">
                    <button class="btn-confirm" onclick="window.zara._confirmAction('yes')">Approve</button>
                    <button class="btn-deny" onclick="window.zara._confirmAction('no')">Cancel</button>
                </div>
            </div>`;
        container.appendChild(msg);
        container.scrollTop = container.scrollHeight;
    }

    _confirmAction(response) {
        this._sendMessage(response);
        document.querySelectorAll('.confirmation-buttons').forEach((el) => el.remove());
    }

    _showTypingIndicator() {
        this._removeTypingIndicator();
        const container = this.elements.chatMessages;
        const indicator = document.createElement('div');
        indicator.className = 'message message-assistant';
        indicator.id = 'typing-indicator';
        indicator.innerHTML = `
            <div class="message-avatar">Z</div>
            <div class="typing-indicator">
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
            </div>`;
        container.appendChild(indicator);
        container.scrollTop = container.scrollHeight;
    }

    _removeTypingIndicator() {
        document.getElementById('typing-indicator')?.remove();
    }

    _formatMessageText(text) {
        let html = this._escapeHtml(text || '')
            .replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>')
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/\*(.+?)\*/g, '<em>$1</em>')
            .replace(/\n/g, '<br>');
        if (!html.includes('<pre>') && !html.includes('<br>')) html = `<p>${html}</p>`;
        return html;
    }

    _escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text || '';
        return div.innerHTML;
    }

    _formatElapsed(startedAt) {
        const seconds = Math.max(0, Math.floor((Date.now() - startedAt.getTime()) / 1000));
        const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
        const ss = String(seconds % 60).padStart(2, '0');
        return `Elapsed 00:${mm}:${ss}`;
    }

    _updateConnectionStatus(connected) {
        const el = this.elements.connectionStatus;
        if (el) {
            el.innerHTML = connected
                ? '<span class="status-dot active"></span><span>Connected</span>'
                : '<span class="status-dot status-dot-disconnected"></span><span>Reconnecting...</span>';
        }
    }

    _updateBrainStatus(health, retrySeconds, activeProvider) {
        if (this._brainCountdownTimer) {
            clearInterval(this._brainCountdownTimer);
            this._brainCountdownTimer = null;
        }
        const LABELS = {
            connected: ['active', 'Ready'],
            degraded: ['warning', 'Degraded'],
            rate_limited: ['warning', 'Rate Limited'],
            auth_error: ['error', 'Auth Error'],
            model_error: ['error', 'Model Err'],
            offline: ['error', 'No Key'],
        };
        const [dotClass, label] = LABELS[health] || ['warning', health];
        const suffix = activeProvider ? ` · ${activeProvider}` : '';
        if (health === 'rate_limited' && retrySeconds > 0) {
            let remaining = retrySeconds;
            const render = () => this._updateStatusItem('status-brain', dotClass, `${remaining}s${suffix}`);
            render();
            this._brainCountdownTimer = setInterval(() => {
                remaining -= 1;
                if (remaining <= 0) {
                    clearInterval(this._brainCountdownTimer);
                    this._brainCountdownTimer = null;
                    this._updateStatusItem('status-brain', dotClass, `${label}${suffix}`);
                    return;
                }
                render();
            }, 1000);
        } else {
            this._updateStatusItem('status-brain', dotClass, `${label}${suffix}`);
        }
    }

    _updateStatusItem(id, dotClass, value) {
        const el = document.getElementById(id);
        if (!el) return;
        const dot = el.querySelector('.status-dot');
        const val = el.querySelector('.status-value');
        if (dot) {
            dot.className = 'status-dot';
            if (dotClass) dot.classList.add(dotClass);
        }
        if (val) val.textContent = value;
    }

    _createParticles() {
        const container = this.elements.orbParticles;
        if (!container) return;
        for (let i = 0; i < 8; i++) {
            const p = document.createElement('div');
            p.className = 'particle';
            const angle = (i / 8) * Math.PI * 2;
            p.style.cssText = `
                left: 50%; top: 50%;
                --tx: ${Math.cos(angle) * 26}px;
                --ty: ${Math.sin(angle) * 26}px;
                --duration: ${2.2 + Math.random() * 2}s;
                --delay: ${Math.random() * 2}s;
            `;
            container.appendChild(p);
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.zara = new ZaraApp();
});
