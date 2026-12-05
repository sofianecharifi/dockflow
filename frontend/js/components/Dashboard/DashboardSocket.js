import { fetchUserProfile, getToken } from '../../auth.store.js';
import { setReachable } from '../offline.js';

// A blip (server restart, network switch) recovers on its own; only a longer gap is shown.
const OFFLINE_DELAY_MS = 4000;

/** The dashboard's live connection: host stats, container states and logs. */
export class DashboardSocket {
    constructor({ grid, hostPanel, logsView, isBusy, onUser }) {
        this.grid = grid;
        this.hostPanel = hostPanel;
        this.logsView = logsView;
        // Whether a dialog needs the connection even while the tab is hidden.
        this.isBusy = isBusy;
        // Called with the user as the server knows them after a reconnection (role changes).
        this.onUser = onUser;
        this.socket = null;
        this.reconnecting = false;
        // Consecutive failed re-authentications; reset by a successful connection.
        this.failures = 0;
    }

    connect() {
        if (this.socket || typeof io === 'undefined') return;

        const API_BASE = localStorage.getItem('dockflow_api_url') || '';
        this.socket = io(API_BASE || window.location.origin, { auth: { token: getToken() } });

        this.socket.on('connect_error', (err) => {
            // The access token expired or was revoked: get a fresh one and try again.
            if (err.message === 'Authentication error') this.reauthenticate();
            else {
                console.error('WebSocket:', err.message);
                this.waitOffline();
            }
        });
        // The server cuts a user's connections when their account changes (role, password,
        // deletion). A session that is still valid reconnects with a fresh token.
        this.socket.on('disconnect', (reason) => {
            if (reason === 'io server disconnect') this.reauthenticate();
            // Lost, not closed on purpose (hidden tab): Socket.IO retries on its own.
            else if (reason !== 'io client disconnect') this.waitOffline();
        });
        this.socket.on('connect', () => {
            this.failures = 0;
            clearTimeout(this.offlineTimer);
            this.offlineTimer = null;
            setReachable(true);
        });
        this.socket.on('system-recent', (samples) => this.hostPanel.seed(samples));
        this.socket.on('system-stats', (stats) => this.hostPanel.update(stats));
        this.socket.on('containers-stats', (containers) => this.grid.updateInPlace(containers));
        this.socket.on('container-logs', (data) => this.logsView.append(data));

        this.watchVisibility();
    }

    /**
     * Refreshes the access token through an authenticated request (fetchWithAuth renews it, or
     * sends the browser to the login page when the session is gone), then reconnects.
     */
    async reauthenticate() {
        // A server that keeps refusing must not be hammered in a loop.
        if (this.reconnecting || this.failures >= 3) return;
        this.reconnecting = true;
        this.failures++;
        try {
            const user = await fetchUserProfile();
            this.onUser?.(user);
            this.socket.auth.token = getToken();
            this.socket.connect();
        } catch (error) {
            console.error('WebSocket re-authentication failed:', error);
        } finally {
            this.reconnecting = false;
            // Consecutive failed re-authentications; reset by a successful connection.
            this.failures = 0;
        }
    }

    waitOffline() {
        this.offlineTimer ??= setTimeout(() => setReachable(false), OFFLINE_DELAY_MS);
    }

    watchVisibility() {
        // A hidden tab needs no stats: disconnecting lets the server stop polling Docker
        // (and saves a phone's battery). The server pushes fresh stats on reconnect.
        document.addEventListener('visibilitychange', () => {
            if (document.hidden && !this.isBusy()) {
                this.socket.disconnect();
            } else if (!document.hidden && this.socket.disconnected) {
                this.socket.connect();
            }
        });
    }
}
