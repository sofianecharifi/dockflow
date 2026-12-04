const { HttpError } = require('../lib/http-error');
const { verifyAccessToken } = require('../modules/auth/tokens');

function readBearerToken(req) {
    const header = req.headers.authorization;
    return header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
}

function requireAuth(req, res, next) {
    const token = readBearerToken(req);
    const user = token && verifyAccessToken(token);
    if (!user) {
        throw new HttpError(401, 'Non authentifié.');
    }
    req.user = user;
    next();
}

function requireAdminRole(req, res, next) {
    if (req.user.role !== 'admin') {
        throw new HttpError(403, 'Accès réservé aux administrateurs.');
    }
    next();
}

const requireAdmin = [requireAuth, requireAdminRole];

module.exports = { requireAuth, requireAdmin };
