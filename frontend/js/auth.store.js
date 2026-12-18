import { apiJson } from './api/api.js';

/**
 * The access token lives in sessionStorage: it survives navigating between pages, ends with the
 * tab or app window, and is not shared with other tabs. The refresh token is an httpOnly cookie.
 */

const SESSION_KEY = 'df_session';

export function saveToken(token) {
    sessionStorage.setItem(SESSION_KEY, token);
}

export function getToken() {
    return sessionStorage.getItem(SESSION_KEY);
}

export function clearToken() {
    sessionStorage.removeItem(SESSION_KEY);
}

/** "Admin Dock" → "AD". */
export function getInitials(name) {
    if (!name) return '?';
    return name
        .split(' ')
        .filter((word) => word.trim().length > 0)
        .map((word) => word[0].toUpperCase())
        .join('')
        .slice(0, 2);
}

export function fetchUserProfile() {
    return apiJson('/api/auth/me');
}

export function updateUserProfile(username, email) {
    return apiJson('/api/auth/profile', { method: 'PUT', body: { username, email } });
}

/** The other sessions are signed out; this one continues with the new token. */
export async function updatePassword(currentPassword, newPassword) {
    const data = await apiJson('/api/auth/password', {
        method: 'PUT',
        body: { currentPassword, newPassword },
    });
    if (data.token) saveToken(data.token);
    return data;
}

export function deleteAccount(password) {
    return apiJson('/api/auth/me', { method: 'DELETE', body: { password } });
}
