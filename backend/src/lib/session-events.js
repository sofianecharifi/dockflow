// Tells live connections that a user's sessions changed (deleted, demoted, new password),
// so the WebSockets of that user are cut at once instead of living on with stale rights.
const { EventEmitter } = require('node:events');

const sessionEvents = new EventEmitter();

/** Announces that the sessions of `userId` are no longer valid as they were. */
function revokeLiveSessions(userId) {
    sessionEvents.emit('revoked', Number(userId));
}

module.exports = { sessionEvents, revokeLiveSessions };
