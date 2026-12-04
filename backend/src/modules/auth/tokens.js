const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const db = require('../../config/database');

const ACCESS_TOKEN_TTL = '15m';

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

function signAccessToken(user) {
    return jwt.sign({ id: user.id, role: user.role }, secret, { expiresIn: ACCESS_TOKEN_TTL });
}

/** Returns the token payload, or null when the token is invalid or expired. */
function verifyAccessToken(token) {
    try {
        return jwt.verify(token, secret, { algorithms: ['HS256'] });
    } catch {
        return null;
    }
}

module.exports = { signAccessToken, verifyAccessToken };
