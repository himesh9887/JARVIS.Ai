/**
 * ZARA WebSocket Client.
 * Handles real-time communication with the backend.
 */

import { authWebSocketUrl } from './auth.js?v=14';
import { wsUrl } from './config.js?v=14';

export class ZaraWebSocket {
    constructor(url) {
        this.url = url || wsUrl();
        this.ws = null;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = Infinity; // Always-on: never give up reconnecting
        this.reconnectDelay = 1500;
        this._pingTimer = null;
        this.listeners = {};
        this.connected = false;
    }

    connect() {
        try {
            this.ws = new WebSocket(authWebSocketUrl(this.url));

            this.ws.onopen = () => {
                console.log('[ZARA] WebSocket connected');
                this.connected = true;
                this.reconnectAttempts = 0;
                this._startHeartbeat();
                this.emit('connected');
            };

            this.ws.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    this.emit('message', data);
                    // Also emit specific message types
                    if (data.type) {
                        this.emit(data.type, data.data);
                    }
                } catch (e) {
                    console.error('[ZARA] Failed to parse message:', e);
                }
            };

            this.ws.onclose = (event) => {
                console.log('[ZARA] WebSocket closed:', event.code);
                this.connected = false;
                this._stopHeartbeat();
                this.emit('disconnected');
                this._attemptReconnect();
            };

            this.ws.onerror = (error) => {
                console.error('[ZARA] WebSocket error:', error);
                this.emit('error', error);
            };

        } catch (e) {
            console.error('[ZARA] Failed to create WebSocket:', e);
            this._attemptReconnect();
        }
    }

    _attemptReconnect() {
        if (this.reconnectAttempts < this.maxReconnectAttempts) {
            this.reconnectAttempts++;
            const delay = Math.min(5000, this.reconnectDelay * Math.min(this.reconnectAttempts, 4));
            console.log(`[ZARA] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})...`);
            setTimeout(() => this.connect(), delay);
        } else {
            console.error('[ZARA] Max reconnection attempts reached');
            this.emit('reconnect_failed');
        }
    }

    send(type, data = {}) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ type, ...data }));
        } else {
            console.warn('[ZARA] Cannot send — WebSocket not connected');
        }
    }

    sendChat(text, requestId) {
        this.send('chat', { text, request_id: requestId });
    }

    _startHeartbeat() {
        this._stopHeartbeat();
        this._pingTimer = setInterval(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify({ type: 'ping' }));
            }
        }, 20000);
    }

    _stopHeartbeat() {
        if (this._pingTimer) {
            clearInterval(this._pingTimer);
            this._pingTimer = null;
        }
    }

    sendGuestMode(enabled) {
        this.send('guest_mode', { enabled: Boolean(enabled) });
    }

    sendCancel() {
        this.send('cancel');
    }

    requestStatus() {
        this.send('status');
    }

    on(event, callback) {
        if (!this.listeners[event]) {
            this.listeners[event] = [];
        }
        this.listeners[event].push(callback);
    }

    off(event, callback) {
        if (this.listeners[event]) {
            this.listeners[event] = this.listeners[event].filter(cb => cb !== callback);
        }
    }

    emit(event, data) {
        if (this.listeners[event]) {
            this.listeners[event].forEach(cb => cb(data));
        }
    }

    disconnect() {
        if (this.ws) {
            this.maxReconnectAttempts = 0; // Prevent reconnect
            this.ws.close();
        }
    }
}
