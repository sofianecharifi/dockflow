const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { dbPath } = require('./env');

if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}

const db = new Database(dbPath);

// Refresh tokens rely on ON DELETE CASCADE when a user is removed.
db.pragma('foreign_keys = ON');

db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        username TEXT NOT NULL,
        password TEXT NOT NULL,
        role TEXT DEFAULT 'user',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL,
        expires_at DATETIME NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS server_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );

    -- The username is copied: the entry outlives a deleted account.
    CREATE TABLE IF NOT EXISTS activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at INTEGER NOT NULL,
        user_id INTEGER,
        username TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL DEFAULT ''
    );

    -- One host sample a minute, kept 24 hours. ts is a Unix time in seconds.
    CREATE TABLE IF NOT EXISTS host_metrics (
        ts INTEGER PRIMARY KEY,
        cpu INTEGER,
        ram INTEGER,
        disk INTEGER
    );

    -- One sample a minute per running container, kept 7 days. Keyed by name, not id: a
    -- container recreated by Compose or an image update keeps its history.
    CREATE TABLE IF NOT EXISTS container_metrics (
        name TEXT NOT NULL,
        ts INTEGER NOT NULL,
        cpu REAL,
        ram INTEGER,
        disk INTEGER,
        PRIMARY KEY (name, ts)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS container_metrics_ts ON container_metrics (ts);
`);

// Added after the first release: bumped to invalidate a user's access tokens at once.
const userColumns = db.prepare('PRAGMA table_info(users)').all();
if (!userColumns.some((column) => column.name === 'token_version')) {
    db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');
}

// Added later: what a person sees in their list of active sessions. A session keeps its row
// (and id) across refreshes; only its token is rotated.
const tokenColumns = db.prepare('PRAGMA table_info(refresh_tokens)').all();
for (const column of ['user_agent', 'ip', 'last_used_at']) {
    if (!tokenColumns.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE refresh_tokens ADD COLUMN ${column} TEXT`);
    }
}

module.exports = db;
