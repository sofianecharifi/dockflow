const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const db = require('../../config/database');
const { HttpError } = require('../../lib/http-error');
const users = require('../users/users.service');
const { signAccessToken } = require('./tokens');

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
    if (!isSetupRequired()) {
        throw new HttpError(403, 'Le système est déjà initialisé.');
    }
    await users.create({ email, username: 'Admin', password, role: 'admin' });
}

/** Returns new tokens, or null when the credentials are wrong. */
async function login(email, password) {
    const user = db.prepare('SELECT id, role, password FROM users WHERE email = ?').get(email);
    if (!user || !(await bcrypt.compare(password, user.password))) {
        return null;
    }
    return issueTokens(user);
}

/** Single-use refresh: the presented token is deleted and a new pair is issued. */
function refresh(refreshToken) {
    db.prepare('DELETE FROM refresh_tokens WHERE expires_at < CURRENT_TIMESTAMP').run();

    const record = db
        .prepare(
            'SELECT id, user_id FROM refresh_tokens WHERE token_hash = ? AND expires_at >= CURRENT_TIMESTAMP',
        )
        .get(hashToken(refreshToken));
    if (!record) {
        return null;
    }
    db.prepare('DELETE FROM refresh_tokens WHERE id = ?').run(record.id);

    const user = users.findById(record.user_id);
    return user ? issueTokens(user) : null;
}

function revoke(refreshToken) {
    db.prepare('DELETE FROM refresh_tokens WHERE token_hash = ?').run(hashToken(refreshToken));
}

async function verifyPassword(userId, password) {
    const row = db.prepare('SELECT password FROM users WHERE id = ?').get(userId);
    if (!row) {
        throw new HttpError(404, 'Utilisateur introuvable.');
    }
    if (!(await bcrypt.compare(password, row.password))) {
        throw new HttpError(401, 'Mot de passe incorrect.');
    }
}

async function changePassword(userId, currentPassword, newPassword) {
    await verifyPassword(userId, currentPassword);
    await users.setPassword(userId, newPassword);
}

async function deleteAccount(userId, password) {
    await verifyPassword(userId, password);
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
    deleteAccount,
};
