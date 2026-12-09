const { HttpError } = require('../../lib/http-error');
const { build, cookieSecure, terminalEnabled } = require('../../config/env');
const { requireStrings, assertEmail, assertPassword } = require('../../lib/validate');
const users = require('../users/users.service');
const auth = require('./auth.service');

const REFRESH_COOKIE = 'dockflow_refresh_token';
const { ELEVATION_TTL_SECONDS } = require('./tokens');

// Secure whenever the request came over HTTPS (directly, or through a proxy trusted with
// TRUST_PROXY), so the session cookie never travels in clear once HTTPS is in place.
function cookieOptions(req) {
    return { httpOnly: true, secure: cookieSecure || req.secure, sameSite: 'lax', path: '/' };
}

function setRefreshCookie(req, res, token) {
    res.cookie(REFRESH_COOKIE, token, {
        ...cookieOptions(req),
        maxAge: auth.REFRESH_TOKEN_TTL_MS,
    });
}

function clearRefreshCookie(req, res) {
    res.clearCookie(REFRESH_COOKIE, cookieOptions(req));
}

/** Where a session was last used from: { ip, userAgent }. */
function clientOf(req) {
    return { ip: req.ip ?? null, userAgent: (req.get('user-agent') ?? '').slice(0, 300) };
}

// The cookie is not sent by cross-origin clients (Tauri, API callers), so the session comes
// from the access token; tokens minted before it carried a sid fall back to the cookie.
function currentSid(req) {
    return req.user.sid ?? auth.sessionOf(req.cookies[REFRESH_COOKIE]);
}

function setupStatus(req, res) {
    res.json({ setupRequired: auth.isSetupRequired() });
}

async function setup(req, res) {
    const { email, password, code } = requireStrings(
        req.body,
        ['email', 'password', 'code'],
        'Email, mot de passe et code d’installation requis.',
    );
    assertEmail(email);
    assertPassword(password);

    await auth.setupAdmin(email, password, code);
    res.status(201).json({ message: 'Compte administrateur créé.' });
}

async function login(req, res) {
    const { email, password } = requireStrings(
        req.body,
        ['email', 'password'],
        'Email et mot de passe requis.',
    );

    const tokens = await auth.login(email, password, clientOf(req));
    if (!tokens) {
        throw new HttpError(401, 'Identifiants incorrects.');
    }
    setRefreshCookie(req, res, tokens.refreshToken);
    res.json({ message: 'Connecté.', token: tokens.accessToken });
}

function refresh(req, res) {
    const current = req.cookies[REFRESH_COOKIE];
    const tokens = current ? auth.refresh(current, clientOf(req)) : null;
    if (!tokens) {
        clearRefreshCookie(req, res);
        throw new HttpError(401, 'Session invalide ou expirée.');
    }
    setRefreshCookie(req, res, tokens.refreshToken);
    res.json({ token: tokens.accessToken });
}

function logout(req, res) {
    const current = req.cookies[REFRESH_COOKIE];
    if (current) {
        auth.revoke(current);
    }
    clearRefreshCookie(req, res);
    res.json({ message: 'Déconnecté.' });
}

function getMe(req, res) {
    const user = users.findById(req.user.id);
    if (!user) {
        throw new HttpError(404, 'Utilisateur introuvable.');
    }
    res.json({ ...user, terminalEnabled, build });
}

function updateMe(req, res) {
    const { username, email } = requireStrings(
        req.body,
        ['username', 'email'],
        'Nom d’utilisateur et email requis.',
    );
    assertEmail(email);

    users.updateProfile(req.user.id, { username, email });
    res.json({ message: 'Profil mis à jour.', username, email: email.toLowerCase() });
}

async function changePassword(req, res) {
    const { currentPassword, newPassword } = requireStrings(
        req.body,
        ['currentPassword', 'newPassword'],
        'L’ancien et le nouveau mot de passe sont requis.',
    );
    assertPassword(newPassword);

    const token = await auth.changePassword(
        req.user.id,
        currentPassword,
        newPassword,
        currentSid(req),
    );
    // The other sessions are signed out; this one continues with a fresh access token.
    res.json({ message: 'Mot de passe mis à jour.', token });
}

/** Confirms the password before a sensitive action, such as opening a terminal. */
async function elevate(req, res) {
    const { password } = requireStrings(req.body, ['password'], 'Le mot de passe est requis.');
    const token = await auth.elevate(req.user.id, password);
    res.json({ token, expiresIn: ELEVATION_TTL_SECONDS });
}

function listSessions(req, res) {
    res.set('Cache-Control', 'no-store');
    res.json(auth.listSessions(req.user.id, currentSid(req)));
}

/** Signs out one session (`:id`) or, without an id, every session but this one. */
function revokeSession(req, res) {
    const sid = req.params.id === undefined ? null : Number.parseInt(req.params.id, 10);
    if (sid !== null && !Number.isSafeInteger(sid)) {
        throw new HttpError(400, 'Session invalide.');
    }
    const count = auth.revokeSession(req.user.id, sid, currentSid(req));
    if (sid !== null && !count) {
        throw new HttpError(404, 'Session introuvable.');
    }
    res.json({ message: count > 1 ? `${count} sessions déconnectées.` : 'Session déconnectée.' });
}

async function deleteMe(req, res) {
    const { password } = requireStrings(
        req.body,
        ['password'],
        'Le mot de passe est requis pour supprimer le compte.',
    );

    await auth.deleteAccount(req.user.id, password);
    clearRefreshCookie(req, res);
    res.json({ message: 'Compte supprimé.' });
}

module.exports = {
    setupStatus,
    setup,
    login,
    refresh,
    logout,
    getMe,
    updateMe,
    changePassword,
    elevate,
    listSessions,
    revokeSession,
    deleteMe,
};
