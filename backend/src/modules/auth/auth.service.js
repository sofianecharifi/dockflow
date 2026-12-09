const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const db = require('../../config/database');
const { HttpError } = require('../../lib/http-error');
const { revokeLiveSessions } = require('../../lib/session-events');
const activity = require('../activity/activity.service');
const users = require('../users/users.service');
const { signAccessToken, signElevationToken } = require('./tokens');

const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Only a hash is stored, so a leaked database does not leak usable sessions.
function hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

/** Starts a session (`sid` null) or rotates the token of session `sid`. */
function issueTokens(user, client, existingSid = null) {
    const refreshToken = crypto.randomBytes(40).toString('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS).toISOString();
    const values = [
        hashToken(refreshToken),
        expiresAt,
        client.userAgent,
        client.ip,
        now.toISOString(),
    ];
    let sid = existingSid;
    if (sid) {
        db.prepare(
            'UPDATE refresh_tokens SET token_hash = ?, expires_at = ?, user_agent = ?, ip = ?, last_used_at = ? WHERE id = ?',
        ).run(...values, sid);
    } else {
        sid = db
            .prepare(
                'INSERT INTO refresh_tokens (token_hash, expires_at, user_agent, ip, last_used_at, user_id) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .run(...values, user.id).lastInsertRowid;
    }
    return { accessToken: signAccessToken(user, Number(sid)), refreshToken };
}

function isSetupRequired() {
    return users.count() === 0;
}

// Whoever creates the administrator must be able to read the server's logs, so a stranger who
// reaches a fresh install first cannot claim it. A new code on every start, until it is used.
let setupCode = null;
const SETUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** The code to type on the setup page, or null once an account exists. */
function currentSetupCode() {
    if (!isSetupRequired()) return null;
    if (!setupCode) {
        const chars = Array.from(
            crypto.randomBytes(8),
            (byte) => SETUP_CODE_ALPHABET[byte % SETUP_CODE_ALPHABET.length],
        );
        setupCode = `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
    }
    return setupCode;
}

function isSetupCode(input) {
    const normalize = (value) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const expected = Buffer.from(normalize(currentSetupCode() ?? ''));
    const given = Buffer.from(normalize(input));
    return (
        expected.length > 0 &&
        given.length === expected.length &&
        crypto.timingSafeEqual(given, expected)
    );
}

async function setupAdmin(email, password, code) {
    const alreadySetUp = () => new HttpError(403, 'Le système est déjà initialisé.');
    if (!isSetupRequired()) {
        throw alreadySetUp();
    }
    if (!isSetupCode(code)) {
        throw new HttpError(
            403,
            'Code d’installation incorrect. Il est affiché dans les journaux du serveur.',
        );
    }
    const passwordHash = await users.hashPassword(password);
    // Checked again after the await: a concurrent request may have created the admin meanwhile.
    if (!isSetupRequired()) {
        throw alreadySetUp();
    }
    users.insert({ email, username: 'Admin', passwordHash, role: 'admin' });
    setupCode = null;
}

// Failed sign-ins per email address, on top of the per-IP limit: an attacker spreading guesses
// over many addresses still cannot try more than a few passwords on one account.
// shortcut: kept in memory, so a restart clears it; move it to SQLite if DockFlow ever runs
// several instances.
const MAX_FAILURES = 5;
const UNKNOWN_USER_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);
const LOCK_MS = 15 * 60 * 1000;
const failures = new Map();

function lockRemainingMs(key, now) {
    const entry = failures.get(key);
    if (!entry || entry.until <= now) return 0;
    return entry.locked ? entry.until - now : 0;
}

function noteFailure(key, user, client, now) {
    let entry = failures.get(key);
    if (!entry || entry.until <= now) entry = { count: 0, until: now + LOCK_MS, locked: false };
    entry.count += 1;
    if (entry.count >= MAX_FAILURES) {
        entry.locked = true;
        entry.until = now + LOCK_MS;
    }
    failures.set(key, entry);
    if (user)
        activity.record(
            user.id,
            entry.locked ? 'auth.locked' : 'auth.login-failed',
            client.ip ?? '',
        );
    for (const [other, value] of failures) if (value.until <= now) failures.delete(other);
}

/** Returns new tokens, or null when the credentials are wrong. */
async function login(email, password, client) {
    const key = email.trim().toLowerCase();
    const now = Date.now();
    const locked = lockRemainingMs(key, now);
    if (locked) {
        throw new HttpError(
            429,
            `Trop d’échecs sur ce compte : réessayez dans ${Math.ceil(locked / 60_000)} min.`,
        );
    }
    const user = db
        // NOCASE also finds accounts saved before emails were stored in lower case.
        .prepare(
            'SELECT id, role, password, token_version FROM users WHERE email = ? COLLATE NOCASE',
        )
        .get(email.trim());
    // An unknown email costs a bcrypt check too: the response time does not tell it apart.
    const matches = await bcrypt.compare(password, user?.password ?? UNKNOWN_USER_HASH);
    if (!user || !matches) {
        noteFailure(key, user, client, now);
        return null;
    }
    failures.delete(key);
    activity.record(user.id, 'auth.login', client.ip ?? '');
    return issueTokens(user, client);
}

/** Single-use refresh: the presented token is replaced by a new one, in the same session. */
function refresh(refreshToken, client) {
    // expires_at is an ISO string, so compare with one: CURRENT_TIMESTAMP has another format.
    const now = new Date().toISOString();
    db.prepare('DELETE FROM refresh_tokens WHERE expires_at <= ?').run(now);

    const record = db
        .prepare('SELECT id, user_id FROM refresh_tokens WHERE token_hash = ? AND expires_at > ?')
        .get(hashToken(refreshToken), now);
    if (!record) {
        return null;
    }
    const user = authState(record.user_id);
    return user ? issueTokens(user, client, record.id) : null;
}

function authState(userId) {
    return db.prepare('SELECT id, role, token_version FROM users WHERE id = ?').get(userId);
}

function revoke(refreshToken) {
    db.prepare('DELETE FROM refresh_tokens WHERE token_hash = ?').run(hashToken(refreshToken));
}

/** The session a refresh token belongs to, or null. */
function sessionOf(refreshToken) {
    if (!refreshToken) return null;
    return (
        db
            .prepare('SELECT id FROM refresh_tokens WHERE token_hash = ?')
            .get(hashToken(refreshToken))?.id ?? null
    );
}

/** The user's signed-in devices, the most recently used first; `current` marks session `currentSid`. */
function listSessions(userId, currentSid) {
    return db
        .prepare(
            `SELECT id, user_agent AS userAgent, ip, created_at AS createdAt,
                    last_used_at AS lastUsedAt, id = ? AS current
             FROM refresh_tokens WHERE user_id = ? AND expires_at > ?
             ORDER BY COALESCE(last_used_at, created_at) DESC`,
        )
        .all(currentSid, userId, new Date().toISOString())
        .map((s) => ({ ...s, current: s.current === 1 }));
}

/**
 * Signs out session `sid` of the user, or every other session when `sid` is null. Their access
 * tokens stop at once (see tokens.js) and live connections are cut; the devices that stay
 * signed in reconnect on their own.
 */
function revokeSession(userId, sid, currentSid) {
    if (sid === null) {
        // Without a current session, "every other one" would include the caller's own.
        if (!currentSid) throw new HttpError(400, 'Session courante inconnue : reconnectez-vous.');
        const { changes } = db
            .prepare('DELETE FROM refresh_tokens WHERE user_id = ? AND id != ?')
            .run(userId, currentSid);
        if (changes) revokeLiveSessions(userId, null, currentSid);
        return changes;
    }
    const { changes } = db
        .prepare('DELETE FROM refresh_tokens WHERE id = ? AND user_id = ?')
        .run(sid, userId);
    if (changes) revokeLiveSessions(userId, sid);
    return changes;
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
 * `currentSid` stays valid and gets the returned new access token.
 */
async function changePassword(userId, currentPassword, newPassword, currentSid) {
    await verifyPassword(userId, currentPassword);
    if (!currentSid) throw new HttpError(400, 'Session courante inconnue : reconnectez-vous.');
    await users.setPassword(userId, newPassword);
    db.prepare('DELETE FROM refresh_tokens WHERE user_id = ? AND id != ?').run(userId, currentSid);
    users.revokeAccessTokens(userId);
    return signAccessToken(authState(userId), currentSid);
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
    sessionOf,
    currentSetupCode,
    listSessions,
    revokeSession,
    isSetupRequired,
    setupAdmin,
    login,
    refresh,
    revoke,
    changePassword,
    elevate,
    deleteAccount,
};
