const bcrypt = require('bcrypt');
const db = require('../../config/database');
const { HttpError } = require('../../lib/http-error');

const BCRYPT_ROUNDS = 10;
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

async function create({ email, username, password, role }) {
    const hash = await hashPassword(password);
    try {
        db.prepare('INSERT INTO users (email, username, password, role) VALUES (?, ?, ?, ?)').run(
            email,
            username,
            hash,
            role,
        );
    } catch (err) {
        throw toConflictOnDuplicateEmail(err);
    }
}

/** Returns false when no user has this id. An empty password leaves it unchanged. */
async function update(id, { email, username, role, password }) {
    const fields = ['email = ?', 'username = ?', 'role = ?', 'updated_at = CURRENT_TIMESTAMP'];
    const params = [email, username, role];
    if (password) {
        fields.push('password = ?');
        params.push(await hashPassword(password));
    }
    try {
        const sql = `UPDATE users SET ${fields.join(', ')} WHERE id = ?`;
        return db.prepare(sql).run(...params, id).changes > 0;
    } catch (err) {
        throw toConflictOnDuplicateEmail(err);
    }
}

function updateProfile(id, { username, email }) {
    try {
        db.prepare('UPDATE users SET username = ?, email = ? WHERE id = ?').run(
            username,
            email,
            id,
        );
    } catch (err) {
        throw toConflictOnDuplicateEmail(err);
    }
}

async function setPassword(id, password) {
    const hash = await hashPassword(password);
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, id);
}

function remove(id) {
    return db.prepare('DELETE FROM users WHERE id = ?').run(id).changes > 0;
}

module.exports = { list, findById, count, create, update, updateProfile, setPassword, remove };
