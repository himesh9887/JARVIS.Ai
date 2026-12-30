/**
 * ZARA Device Pairing — client side.
 *
 * The desktop (127.0.0.1) never needs a token. A phone opening ZARA over
 * LAN gets a one-time `?token=...` pairing link (printed on server
 * startup); this saves that token into localStorage so it only has to be
 * used once, then attaches it to every API/WebSocket request after that.
 */

import { apiUrl } from './config.js?v=14';

const STORAGE_KEY = 'zara-pairing-token';

export function saveTokenFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    if (token) {
        localStorage.setItem(STORAGE_KEY, token);
        params.delete('token');
        const cleanUrl = window.location.pathname + (params.toString() ? `?${params}` : '') + window.location.hash;
        window.history.replaceState({}, '', cleanUrl);
    }
}

export function getToken() {
    try {
        return localStorage.getItem(STORAGE_KEY) || null;
    } catch (e) {
        return null;
    }
}

/** Drop-in replacement for fetch() that attaches the pairing token when one
 * is stored — a no-op extra header for desktop use (127.0.0.1 never checks
 * it), required for phone/LAN use. Still returns the response as normal
 * (callers keep checking resp.ok themselves) — a 401 just also surfaces a
 * one-time visible banner instead of failing silently. */
export async function authFetch(url, options = {}) {
    const resolvedUrl = apiUrl(url);
    const token = getToken();
    let response;
    if (!token) {
        response = await fetch(resolvedUrl, options);
    } else {
        const headers = new Headers(options.headers || {});
        headers.set('X-Zara-Token', token);
        response = await fetch(resolvedUrl, { ...options, headers });
    }
    if (response.status === 401) {
        showPairingRequiredBanner();
    }
    return response;
}

function showPairingRequiredBanner() {
    if (document.getElementById('zara-pairing-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'zara-pairing-banner';
    banner.textContent = 'Pairing required — open the pairing link ZARA printed on startup from this device.';
    banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;background:#ef4444;color:#fff;' +
        'padding:10px 16px;font:600 13px system-ui,sans-serif;text-align:center;';
    document.body.appendChild(banner);
}

/** Append the pairing token to a ws:// URL as a query param — browsers'
 * WebSocket API has no way to set custom headers. */
export function authWebSocketUrl(url) {
    const token = getToken();
    if (!token) return url;
    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}token=${encodeURIComponent(token)}`;
}
