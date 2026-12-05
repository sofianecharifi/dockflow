// Tells live connections that a user's sessions changed (deleted, demoted, new password),
// so the WebSockets of that user are cut at once instead of living on with stale rights.
const { EventEmitter } = require('node:events');

const sessionEvents = new EventEmitter();

/**
 * Announces that the sessions of `userId` are no longer valid as they were: only session `sid`
 * when given, else all of them except `keepSid`.
 */
function revokeLiveSessions(userId, sid = null, keepSid = null) {
    sessionEvents.emit('revoked', Number(userId), sid, keepSid);
}

module.exports = { sessionEvents, revokeLiveSessions };
