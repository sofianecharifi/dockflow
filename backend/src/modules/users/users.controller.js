const { HttpError } = require('../../lib/http-error');
const { requireStrings, assertEmail, assertPassword } = require('../../lib/validate');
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

    await users.create({ email, username, password, role });
    res.status(201).json({ message: 'Utilisateur créé.' });
}

async function update(req, res) {
    const { email, username, role, password } = requireStrings(
        req.body,
        ['email', 'username', 'role'],
        'Email, nom d’utilisateur et rôle sont requis.',
    );
    assertEmail(email);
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
    res.json({ message: 'Utilisateur mis à jour.' });
}

function remove(req, res) {
    if (Number(req.params.id) === req.user.id) {
        throw new HttpError(403, 'Vous ne pouvez pas supprimer votre propre compte ici.');
    }
    if (!users.remove(req.params.id)) {
        throw new HttpError(404, 'Utilisateur introuvable.');
    }
    res.json({ message: 'Utilisateur supprimé.' });
}

module.exports = { list, create, update, remove };
