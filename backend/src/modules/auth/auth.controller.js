const { HttpError } = require('../../lib/http-error');
const { cookieSecure } = require('../../config/env');
const { requireStrings, assertEmail, assertPassword } = require('../../lib/validate');
const users = require('../users/users.service');
const auth = require('./auth.service');

const REFRESH_COOKIE = 'dockflow_refresh_token';
const REFRESH_COOKIE_OPTIONS = { httpOnly: true, secure: cookieSecure, sameSite: 'lax', path: '/' };

function setRefreshCookie(res, token) {
    res.cookie(REFRESH_COOKIE, token, {
        ...REFRESH_COOKIE_OPTIONS,
        maxAge: auth.REFRESH_TOKEN_TTL_MS,
    });
}

function clearRefreshCookie(res) {
    res.clearCookie(REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS);
}

function setupStatus(req, res) {
    res.json({ setupRequired: auth.isSetupRequired() });
}

async function setup(req, res) {
    const { email, password } = requireStrings(
        req.body,
        ['email', 'password'],
        'Email et mot de passe requis.',
    );
    assertEmail(email);
    assertPassword(password);

    await auth.setupAdmin(email, password);
    res.status(201).json({ message: 'Compte administrateur créé.' });
}

async function login(req, res) {
    const { email, password } = requireStrings(
        req.body,
        ['email', 'password'],
        'Email et mot de passe requis.',
    );

    const tokens = await auth.login(email, password);
    if (!tokens) {
        throw new HttpError(401, 'Identifiants incorrects.');
    }
    setRefreshCookie(res, tokens.refreshToken);
    res.json({ message: 'Connecté.', token: tokens.accessToken });
}

function refresh(req, res) {
    const current = req.cookies[REFRESH_COOKIE];
    const tokens = current ? auth.refresh(current) : null;
    if (!tokens) {
        clearRefreshCookie(res);
        throw new HttpError(401, 'Session invalide ou expirée.');
    }
    setRefreshCookie(res, tokens.refreshToken);
    res.json({ token: tokens.accessToken });
}

function logout(req, res) {
    const current = req.cookies[REFRESH_COOKIE];
    if (current) {
        auth.revoke(current);
    }
    clearRefreshCookie(res);
    res.json({ message: 'Déconnecté.' });
}

function getMe(req, res) {
    const user = users.findById(req.user.id);
    if (!user) {
        throw new HttpError(404, 'Utilisateur introuvable.');
    }
    res.json(user);
}

function updateMe(req, res) {
    const { username, email } = requireStrings(
        req.body,
        ['username', 'email'],
        'Nom d’utilisateur et email requis.',
    );
    assertEmail(email);

    users.updateProfile(req.user.id, { username, email });
    res.json({ message: 'Profil mis à jour.', username, email });
}

async function changePassword(req, res) {
    const { currentPassword, newPassword } = requireStrings(
        req.body,
        ['currentPassword', 'newPassword'],
        'L’ancien et le nouveau mot de passe sont requis.',
    );
    assertPassword(newPassword);

    await auth.changePassword(
        req.user.id,
        currentPassword,
        newPassword,
        req.cookies[REFRESH_COOKIE],
    );
    res.json({ message: 'Mot de passe mis à jour.' });
}

async function deleteMe(req, res) {
    const { password } = requireStrings(
        req.body,
        ['password'],
        'Le mot de passe est requis pour supprimer le compte.',
    );

    await auth.deleteAccount(req.user.id, password);
    clearRefreshCookie(res);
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
    deleteMe,
};
