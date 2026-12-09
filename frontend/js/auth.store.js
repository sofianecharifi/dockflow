import { apiJson } from './api/api.js';

/**
 * The access token lives in sessionStorage: it survives navigating between pages, ends with the
 * tab or app window, and is not shared with other tabs. The refresh token is an httpOnly cookie.
 */

const SESSION_KEY = 'df_session';

/**
 * Save token after login. Uses sessionStorage as a bridge for cross-page navigation.
 * @param {string} token - JWT token
 */
export function saveToken(token) {
    sessionStorage.setItem(SESSION_KEY, token);
}

/**
 * Get the current token. Returns null if not authenticated.
 * @returns {string|null}
 */
export function getToken() {
    return sessionStorage.getItem(SESSION_KEY);
}

/**
 * Clear the token on logout.
 */
export function clearToken() {
    sessionStorage.removeItem(SESSION_KEY);
}

/**
 * Gets initials from a string (e.g. "Admin Dock" -> "AD").
 */
export function getInitials(name) {
    if (!name) return '?';
    return name
        .split(' ')
        .filter((word) => word.trim().length > 0)
        .map((word) => word[0].toUpperCase())
        .join('')
        .substring(0, 2); // max 2 initials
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
