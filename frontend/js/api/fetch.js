import { clearToken, getToken, saveToken } from '../auth.store.js';

// The web UI is served by DockFlow itself; the desktop and mobile apps talk to the server
// address typed on server.html.
export const isApp = Boolean(window.Capacitor || window.__TAURI__);
export const API_BASE = isApp ? (localStorage.getItem('dockflow_api_url') ?? '') : '';
if (isApp && !API_BASE && !window.location.href.includes('server.html')) {
    window.location.href = 'server.html';
}

// One refresh at a time: every request that hits a 401 meanwhile waits for the same one.
let refreshing = null;

/** Gets a new access token from the refresh cookie; resolves with it, or null if the session is gone. */
async function refreshToken() {
    try {
        const res = await fetch(`${API_BASE}/api/auth/refresh`, {
            method: 'POST',
            credentials: 'include',
        });
        const data = res.ok ? await res.json() : {};
        if (!data.token) throw new Error(`Refresh failed (${res.status})`);
        saveToken(data.token);
        return data.token;
    } catch (err) {
        console.error('Token refresh failed', err);
        clearToken();
        return null;
    }
}

// Each refresh replaces the session cookie: two tabs refreshing at once would present the same
// one, and the server would sign the second out. The lock makes the second wait for the new one.
export function refreshOnce() {
    refreshing ??= (
        navigator.locks ? navigator.locks.request('dockflow-refresh', refreshToken) : refreshToken()
    ).finally(() => {
        refreshing = null;
    });
    return refreshing;
}

/**
 * Fetch wrapper that adds the Authorization header and, on a 401, refreshes the token once and
 * retries the request, or goes to the login page. A new tab has no token yet: its first request
 * gets one here, from the session cookie.
 */
export async function fetchWithAuth(url, options = {}) {
    const token = getToken();
    options.headers = options.headers || {};
    if (token) {
        options.headers.Authorization = `Bearer ${token}`;
    }
    // The refresh token travels in a cookie.
    options.credentials = 'include';

    const response = await fetch(url, options);
    if (response.status !== 401) {
        return response;
    }
    const newToken = await refreshOnce();
    if (!newToken) {
        window.location.href = 'login.html';
        return response;
    }
    options.headers.Authorization = `Bearer ${newToken}`;
    return fetch(url, options);
}
