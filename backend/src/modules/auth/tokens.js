const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const db = require('../../config/database');

const ACCESS_TOKEN_TTL = '15m';
// How long a password confirmation unlocks sensitive actions (the terminal).
const ELEVATION_TTL_SECONDS = 10 * 60;

// Generated on first start and kept in the database so tokens survive restarts.
function loadSecret() {
    const row = db.prepare("SELECT value FROM server_config WHERE key = 'jwt_secret'").get();
    if (row) {
        return row.value;
    }
    const secret = crypto.randomBytes(64).toString('hex');
    db.prepare("INSERT INTO server_config (key, value) VALUES ('jwt_secret', ?)").run(secret);
    return secret;
}

const secret = loadSecret();
const selectAuthState = db.prepare('SELECT id, role, token_version FROM users WHERE id = ?');
const selectSession = db.prepare('SELECT 1 FROM refresh_tokens WHERE id = ? AND user_id = ?');

function verify(token) {
    try {
        return jwt.verify(token, secret, { algorithms: ['HS256'] });
    } catch {
        return null;
    }
}

/** `user` needs id, role and token_version; `sid` is the session (refresh token row). */
function signAccessToken(user, sid) {
    return jwt.sign({ id: user.id, ver: user.token_version ?? 0, sid }, secret, {
        expiresIn: ACCESS_TOKEN_TTL,
    });
}

/**
 * The user behind an access token, as the database knows them now: { id, role }. Null when the
 * token is invalid or expired, the user was deleted, or their tokens were revoked since (new
 * password, role change). The role comes from the database, never from the token, so a
 * demoted admin loses their rights on their next request.
 */
function verifyAccessToken(token) {
    const payload = verify(token);
    if (!payload || payload.scope) {
        return null;
    }
    const user = selectAuthState.get(payload.id);
    if (!user || user.token_version !== (payload.ver ?? 0)) {
        return null;
    }
    // A session signed out from another device stops working now, not when its token expires.
    if (payload.sid && !selectSession.get(payload.sid, user.id)) {
        return null;
    }
    return { id: user.id, role: user.role, sid: payload.sid };
}

/** A short-lived proof that the user just typed their password again. */
function signElevationToken(user) {
    return jwt.sign({ id: user.id, ver: user.token_version, scope: 'elevated' }, secret, {
        expiresIn: ELEVATION_TTL_SECONDS,
    });
}

/** Whether `token` is a valid, current elevation of `userId`. */
function verifyElevationToken(token, userId) {
    const payload = typeof token === 'string' ? verify(token) : null;
    if (payload?.scope !== 'elevated' || payload.id !== userId) {
        return false;
    }
    return selectAuthState.get(userId)?.token_version === payload.ver;
}

module.exports = {
    ELEVATION_TTL_SECONDS,
    signAccessToken,
    verifyAccessToken,
    signElevationToken,
    verifyElevationToken,
};
