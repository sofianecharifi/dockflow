const bcrypt = require('bcrypt');
const db = require('../../config/database');
const { HttpError } = require('../../lib/http-error');
const { revokeLiveSessions } = require('../../lib/session-events');

const BCRYPT_ROUNDS = 10;
// Emails are stored in lower case: sign-in ignores case, and "Bob@x.fr" cannot be added twice.
const PUBLIC_COLUMNS = 'id, email, username, role, created_at, updated_at';

function hashPassword(password) {
    return bcrypt.hash(password, BCRYPT_ROUNDS);
}

function toConflictOnDuplicateEmail(err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return new HttpError(409, 'Cet email est déjà utilisé.');
    }
    return err;
}

function list() {
    return db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users`).all();
}

function findById(id) {
    return db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = ?`).get(id);
}

function count() {
    return db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
}

function countAdmins() {
    return db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count;
}

/** Synchronous insert, for callers that must check and write without yielding in between. */
function insert({ email, username, passwordHash, role }) {
    try {
        db.prepare('INSERT INTO users (email, username, password, role) VALUES (?, ?, ?, ?)').run(
            email.toLowerCase(),
            username,
            passwordHash,
            role,
        );
    } catch (err) {
        throw toConflictOnDuplicateEmail(err);
    }
}

async function create({ email, username, password, role }) {
    insert({ email, username, passwordHash: await hashPassword(password), role });
}

/** Invalidates every access token of the user and cuts their live connections. */
function revokeAccessTokens(id) {
    db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(id);
    revokeLiveSessions(id);
}

function revokeSessions(id) {
    db.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').run(id);
}

/** Returns false when no user has this id. An empty password leaves it unchanged. */
async function update(id, { email, username, role, password }) {
    const fields = ['email = ?', 'username = ?', 'role = ?', 'updated_at = CURRENT_TIMESTAMP'];
    const params = [email.toLowerCase(), username, role];
    if (password) {
        fields.push('password = ?');
        params.push(await hashPassword(password));
    }
    const previousRole = findById(id)?.role;
    let changed;
    try {
        const sql = `UPDATE users SET ${fields.join(', ')} WHERE id = ?`;
        changed = db.prepare(sql).run(...params, id).changes > 0;
    } catch (err) {
        throw toConflictOnDuplicateEmail(err);
    }
    if (changed && password) {
        revokeSessions(id);
    }
    // A new password signs the user out everywhere; a new role applies at once.
    if (changed && (password || role !== previousRole)) {
        revokeAccessTokens(id);
    }
    return changed;
}

function updateProfile(id, { username, email }) {
    try {
        db.prepare(
            'UPDATE users SET username = ?, email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        ).run(username, email.toLowerCase(), id);
    } catch (err) {
        throw toConflictOnDuplicateEmail(err);
    }
}

async function setPassword(id, password) {
    const hash = await hashPassword(password);
    db.prepare('UPDATE users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
        hash,
        id,
    );
}

function remove(id) {
    const removed = db.prepare('DELETE FROM users WHERE id = ?').run(id).changes > 0;
    if (removed) {
        revokeLiveSessions(id);
    }
    return removed;
}

module.exports = {
    hashPassword,
    list,
    findById,
    count,
    countAdmins,
    insert,
    create,
    update,
    updateProfile,
    setPassword,
    revokeSessions,
    revokeAccessTokens,
    remove,
};
