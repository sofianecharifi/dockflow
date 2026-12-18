const db = require('../../config/database');

// The journal answers "who did what this month", not an audit archive.
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 50;

const insert = db.prepare(
    `INSERT INTO activity (created_at, user_id, username, action, target)
     VALUES (?, ?, COALESCE((SELECT username FROM users WHERE id = ?), 'inconnu'), ?, ?)`,
);
const prune = db.prepare('DELETE FROM activity WHERE created_at < ?');

/** Records that `userId` did `action` (a short code such as "container.stop") on `target`. */
function record(userId, action, target = '') {
    const now = Date.now();
    insert.run(now, userId, userId, action, target);
    prune.run(now - KEEP_MS);
}

/** The newest entries first. `before` is an entry id, for the next page. */
function list({ before } = {}) {
    return db
        .prepare(
            `SELECT id, created_at AS createdAt, username, action, target FROM activity
             WHERE id < ? ORDER BY id DESC LIMIT ?`,
        )
        .all(before ?? Number.MAX_SAFE_INTEGER, PAGE_SIZE);
}

module.exports = { record, list };
