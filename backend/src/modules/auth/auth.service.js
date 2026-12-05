const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const db = require('../../config/database');
const { HttpError } = require('../../lib/http-error');
const users = require('../users/users.service');
const { signAccessToken, signElevationToken } = require('./tokens');

const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Only a hash is stored, so a leaked database does not leak usable sessions.
function hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function issueTokens(user) {
    const refreshToken = crypto.randomBytes(40).toString('hex');
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS).toISOString();
    db.prepare('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)').run(
        user.id,
        hashToken(refreshToken),
        expiresAt,
    );
    return { accessToken: signAccessToken(user), refreshToken };
}

function isSetupRequired() {
    return users.count() === 0;
}

async function setupAdmin(email, password) {
    const alreadySetUp = () => new HttpError(403, 'Le système est déjà initialisé.');
    if (!isSetupRequired()) {
        throw alreadySetUp();
    }
    const passwordHash = await users.hashPassword(password);
    // Checked again after the await: a concurrent request may have created the admin meanwhile.
    if (!isSetupRequired()) {
        throw alreadySetUp();
    }
    users.insert({ email, username: 'Admin', passwordHash, role: 'admin' });
}

/** Returns new tokens, or null when the credentials are wrong. */
async function login(email, password) {
    const user = db
        .prepare('SELECT id, role, password, token_version FROM users WHERE email = ?')
        .get(email);
    if (!user || !(await bcrypt.compare(password, user.password))) {
        return null;
    }
    return issueTokens(user);
}

/** Single-use refresh: the presented token is deleted and a new pair is issued. */
function refresh(refreshToken) {
    // expires_at is an ISO string, so compare with one: CURRENT_TIMESTAMP has another format.
    const now = new Date().toISOString();
    db.prepare('DELETE FROM refresh_tokens WHERE expires_at <= ?').run(now);

    const record = db
        .prepare('SELECT id, user_id FROM refresh_tokens WHERE token_hash = ? AND expires_at > ?')
        .get(hashToken(refreshToken), now);
    if (!record) {
        return null;
    }
    db.prepare('DELETE FROM refresh_tokens WHERE id = ?').run(record.id);

    const user = authState(record.user_id);
    return user ? issueTokens(user) : null;
}

function authState(userId) {
    return db.prepare('SELECT id, role, token_version FROM users WHERE id = ?').get(userId);
}

function revoke(refreshToken) {
    db.prepare('DELETE FROM refresh_tokens WHERE token_hash = ?').run(hashToken(refreshToken));
}

async function verifyPassword(userId, password) {
    const row = db.prepare('SELECT password FROM users WHERE id = ?').get(userId);
    if (!row) {
        throw new HttpError(404, 'Utilisateur introuvable.');
    }
    // 403, not 401: the client treats 401 as an expired session and would refresh and retry.
    if (!(await bcrypt.compare(password, row.password))) {
        throw new HttpError(403, 'Mot de passe incorrect.');
    }
}

/**
 * Signs out every other session at once (their access tokens stop working too); the one
 * identified by currentRefreshToken stays valid and gets the returned new access token.
 */
async function changePassword(userId, currentPassword, newPassword, currentRefreshToken) {
    await verifyPassword(userId, currentPassword);
    await users.setPassword(userId, newPassword);
    users.revokeSessions(userId, currentRefreshToken ? hashToken(currentRefreshToken) : null);
    users.revokeAccessTokens(userId);
    return signAccessToken(authState(userId));
}

/** Checks the password again and returns a short-lived elevation token (see tokens.js). */
async function elevate(userId, password) {
    await verifyPassword(userId, password);
    return signElevationToken(authState(userId));
}

async function deleteAccount(userId, password) {
    await verifyPassword(userId, password);
    const user = users.findById(userId);
    if (user.role === 'admin' && users.countAdmins() === 1) {
        throw new HttpError(409, 'Impossible de supprimer le dernier compte administrateur.');
    }
    users.remove(userId);
}

module.exports = {
    REFRESH_TOKEN_TTL_MS,
    isSetupRequired,
    setupAdmin,
    login,
    refresh,
    revoke,
    changePassword,
    elevate,
    deleteAccount,
};
