/**
 * ZARA Runtime Backend Config.
 *
 * When running locally (127.0.0.1 / LAN), requests use the same origin.
 * When deployed on Vercel (frontend) talking to Render (backend), set your
 * Render URL in Mobile & Live -> Backend Server URL (or via ?api=https://...onrender.com).
 */

const BACKEND_STORAGE_KEY = 'zara-backend-url';

export function saveBackendFromUrl() {
    try {
        const params = new URLSearchParams(window.location.search);
        const api = params.get('api');
        if (api) {
            setBackendUrl(api);
            params.delete('api');
            const clean = window.location.pathname + (params.toString() ? `?${params}` : '') + window.location.hash;
            window.history.replaceState({}, '', clean);
        }
    } catch (e) { /* ignore */ }
}

export function getBackendUrl() {
    try {
        const stored = (localStorage.getItem(BACKEND_STORAGE_KEY) || '').trim().replace(/\/+$/, '');
        if (stored) return stored;
    } catch (e) { /* ignore */ }
    if (typeof window !== 'undefined' && window.ZARA_BACKEND_URL) {
        return String(window.ZARA_BACKEND_URL).trim().replace(/\/+$/, '');
    }
    return '';
}

export function setBackendUrl(url) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    try {
        if (clean) localStorage.setItem(BACKEND_STORAGE_KEY, clean);
        else localStorage.removeItem(BACKEND_STORAGE_KEY);
    } catch (e) { /* ignore */ }
    return clean;
}

export function apiUrl(path) {
    const base = getBackendUrl();
    if (!base) return path;
    if (/^https?:\/\//i.test(path)) return path;
    return `${base}${path.startsWith('/') ? path : '/' + path}`;
}

export function wsUrl() {
    const base = getBackendUrl();
    if (base) {
        const wsBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
        return `${wsBase}/ws`;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
}
