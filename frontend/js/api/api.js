import { API_BASE, fetchWithAuth } from './fetch.js';

/** Calls the API and resolves with the JSON answer; a failure rejects with the server's message. */
export async function apiJson(path, { method = 'GET', body } = {}) {
    const res = await fetchWithAuth(`${API_BASE || ''}${path}`, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const error = new Error(
            res.status === 401 ? 'Session expirée' : data.message || `HTTP ${res.status}`,
        );
        error.status = res.status;
        throw error;
    }
    return data;
}
