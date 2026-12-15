const { HttpError } = require('./http-error');

const MIN_PASSWORD_LENGTH = 8;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;
const ROLES = ['admin', 'user'];
// Docker container ids are hex; names match [a-zA-Z0-9][a-zA-Z0-9_.-]+.
const CONTAINER_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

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

function assertRole(role) {
    if (!ROLES.includes(role)) {
        throw new HttpError(400, `Rôle invalide (attendu : ${ROLES.join(' ou ')}).`);
    }
}

function isContainerId(id) {
    return typeof id === 'string' && CONTAINER_ID_PATTERN.test(id);
}

// Volume names follow the same rule as container names.
const isVolumeName = isContainerId;

// Compose project names: lowercase letters, digits, dashes and underscores (older Compose
// versions kept uppercase letters).
const PROJECT_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;

function isProjectName(name) {
    return typeof name === 'string' && PROJECT_NAME_PATTERN.test(name);
}

// Image ids as Docker lists them: "sha256:" and 64 hex digits, or a prefix of the hex.
const IMAGE_ID_PATTERN = /^(sha256:)?[0-9a-f]{12,64}$/;

function isImageId(id) {
    return typeof id === 'string' && IMAGE_ID_PATTERN.test(id);
}

module.exports = {
    requireStrings,
    assertEmail,
    assertPassword,
    assertRole,
    isContainerId,
    isVolumeName,
    isImageId,
    isProjectName,
};
