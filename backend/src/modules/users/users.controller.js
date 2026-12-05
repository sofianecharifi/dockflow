const { HttpError } = require('../../lib/http-error');
const { requireStrings, assertEmail, assertPassword, assertRole } = require('../../lib/validate');
const activity = require('../activity/activity.service');
const users = require('./users.service');

function list(req, res) {
    res.json(users.list());
}

async function create(req, res) {
    const { email, username, password, role } = requireStrings(
        req.body,
        ['email', 'username', 'password', 'role'],
        'Email, nom d’utilisateur, mot de passe et rôle sont requis.',
    );
    assertEmail(email);
    assertPassword(password);
    assertRole(role);

    await users.create({ email, username, password, role });
    activity.record(req.user.id, 'user.create', username);
    res.status(201).json({ message: 'Utilisateur créé.' });
}

async function update(req, res) {
    const { email, username, role, password } = requireStrings(
        req.body,
        ['email', 'username', 'role'],
        'Email, nom d’utilisateur et rôle sont requis.',
    );
    assertEmail(email);
    assertRole(role);
    if (Number(req.params.id) === req.user.id && role !== 'admin') {
        throw new HttpError(403, 'Vous ne pouvez pas retirer votre propre rôle administrateur.');
    }
    const newPassword = typeof password === 'string' && password.trim() !== '' ? password : null;
    if (newPassword) {
        assertPassword(newPassword);
    }

    const updated = await users.update(req.params.id, {
        email,
        username,
        role,
        password: newPassword,
    });
    if (!updated) {
        throw new HttpError(404, 'Utilisateur introuvable.');
    }
    activity.record(req.user.id, 'user.update', username);
    res.json({ message: 'Utilisateur mis à jour.' });
}

function remove(req, res) {
    if (Number(req.params.id) === req.user.id) {
        throw new HttpError(403, 'Vous ne pouvez pas supprimer votre propre compte ici.');
    }
    const user = users.findById(req.params.id);
    if (!user || !users.remove(req.params.id)) {
        throw new HttpError(404, 'Utilisateur introuvable.');
    }
    activity.record(req.user.id, 'user.remove', user.username);
    res.json({ message: 'Utilisateur supprimé.' });
}

module.exports = { list, create, update, remove };
