import { API_BASE } from './fetch.js';

/** Plain requests: the session does not exist yet, so a 401 must not trigger a token refresh. */
async function request(path, fallback, body) {
    const response = await fetch(`${API_BASE}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        credentials: 'include',
        body: body && JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || fallback);
    return data;
}

export function loginRequest(email, password) {
    return request('/api/auth/login', 'Erreur de connexion', { email, password });
}

export function checkSetupStatusRequest() {
    return request('/api/auth/setup/status', 'Erreur de vérification du statut');
}

export function setupAdminRequest(email, password, code) {
    return request('/api/auth/setup', 'Erreur lors de la création du compte admin', {
        email,
        password,
        code,
    });
}
