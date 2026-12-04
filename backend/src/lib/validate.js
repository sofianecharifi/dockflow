const { HttpError } = require('./http-error');

const MIN_PASSWORD_LENGTH = 8;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

/** Returns the body when every field is a non-empty string, throws a 400 otherwise. */
function requireStrings(body, fields, message) {
    const values = body ?? {};
    for (const field of fields) {
        if (typeof values[field] !== 'string' || values[field].trim() === '') {
            throw new HttpError(400, message);
        }
    }
    return values;
}

function assertEmail(email) {
    if (!EMAIL_PATTERN.test(email)) {
        throw new HttpError(400, 'Adresse email invalide.');
    }
}

function assertPassword(password) {
    if (password.length < MIN_PASSWORD_LENGTH) {
        throw new HttpError(
            400,
            `Le mot de passe doit faire au moins ${MIN_PASSWORD_LENGTH} caractères.`,
        );
    }
}

module.exports = { requireStrings, assertEmail, assertPassword };
