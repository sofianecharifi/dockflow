const db = require('../../config/database');

// The journal answers "who did what lately", not an audit archive.
const MAX_ENTRIES = 1000;

const insert = db.prepare(
    `INSERT INTO activity (created_at, user_id, username, action, target)
     VALUES (?, ?, COALESCE((SELECT username FROM users WHERE id = ?), 'inconnu'), ?, ?)`,
);
const prune = db.prepare('DELETE FROM activity WHERE id <= (SELECT MAX(id) FROM activity) - ?');

/** Records that `userId` did `action` (a short code such as "container.stop") on `target`. */
function record(userId, action, target = '') {
    insert.run(Date.now(), userId, userId, action, target);
    prune.run(MAX_ENTRIES);
}

/** The newest entries first. `before` is an entry id, for the next page. */
function list({ before, limit = 50 } = {}) {
    return db
        .prepare(
            `SELECT id, created_at AS createdAt, username, action, target FROM activity
             WHERE id < ? ORDER BY id DESC LIMIT ?`,
        )
        .all(before ?? Number.MAX_SAFE_INTEGER, limit);
}

module.exports = { record, list };
