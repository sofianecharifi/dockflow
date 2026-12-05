const { sessionEvents } = require('../../lib/session-events');
const { isContainerId } = require('../../lib/validate');
const { verifyAccessToken } = require('../auth/tokens');
const containers = require('../containers/containers.service');
const system = require('../system/system.service');
const { handleTerminal } = require('./terminal');

const STATS_INTERVAL_MS = 2000;

/**
 * Pushes host and container stats every STATS_INTERVAL_MS while someone is connected, and
 * returns a function that pushes them right away (new client, container state change).
 */
function startStatsBroadcast(io) {
    let timer;
    let running = false;
    let requested = false;

    const broadcast = async () => {
        clearTimeout(timer);
        // Requests arriving during a broadcast (bursts of Docker events) collapse into one.
        if (running) {
            requested = true;
            return;
        }
        running = true;
        if (io.engine.clientsCount > 0) {
            try {
                io.emit('system-stats', system.getStats());
                io.emit('containers-stats', await containers.listWithStats());
            } catch (err) {
                console.error('Stats broadcast failed:', err.message);
            }
        }
        running = false;
        if (requested) {
            requested = false;
            return broadcast();
        }
        // Scheduled after completion so slow Docker calls never pile up. Unref'd: the HTTP
        // server is what keeps the process alive, so a closed server lets it exit.
        timer = setTimeout(broadcast, STATS_INTERVAL_MS).unref();
    };
    broadcast();
    return broadcast;
}

// Desktop and mobile apps are cross-origin, so the token comes in the handshake, not a cookie.
function authenticate(socket, next) {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    const user = token && verifyAccessToken(token);
    if (!user) {
        return next(new Error('Authentication error'));
    }
    socket.data.user = user;
    next();
}

function handleLogs(socket) {
    let current = null;
    // Bumped on every stop: a log stream that opens after its request was superseded
    // (closed modal, other container) is dropped instead of leaking.
    let generation = 0;

    const stopLogs = () => {
        generation++;
        current?.destroy();
        current = null;
    };

    socket.on('request-logs', async (id) => {
        stopLogs();
        if (!isContainerId(id)) {
            socket.emit('container-logs', {
                type: 'stderr',
                text: 'Identifiant de conteneur invalide.',
            });
            return;
        }
        const request = generation;
        try {
            const logs = await containers.openLogs(id, { follow: 1, tail: 100 }, (type, chunk) =>
                socket.emit('container-logs', { type, text: chunk.toString('utf8') }),
            );
            if (request === generation) {
                current = logs;
            } else {
                logs.destroy();
            }
        } catch (err) {
            if (request === generation) {
                socket.emit('container-logs', { type: 'stderr', text: `Erreur : ${err.message}` });
            }
        }
    });

    socket.on('stop-logs', stopLogs);
    socket.on('disconnect', stopLogs);
}

/**
 * Attaches auth, logs, terminals and stats to the socket.io server. Returns a function that
 * stops them, and `refreshStats` to push fresh stats now.
 */
function initWebSockets(io) {
    io.use(authenticate);
    const refreshStats = startStatsBroadcast(io);
    io.on('connection', (socket) => {
        // One room per user, so a revoked user's connections can all be cut at once.
        socket.join(`user:${socket.data.user.id}`);
        handleLogs(socket);
        handleTerminal(socket);
        // A new dashboard gets its first numbers now, not at the next tick.
        refreshStats();
    });
    // Deleted, demoted or new password: the user's live connections (logs, terminals) end now.
    // The client reconnects with a fresh token if its session is still valid.
    const onRevoked = (userId) => io.in(`user:${userId}`).disconnectSockets(true);
    sessionEvents.on('revoked', onRevoked);
    const stopEvents = containers.watchContainerEvents(refreshStats);
    return {
        stop: () => {
            stopEvents();
            sessionEvents.off('revoked', onRevoked);
        },
        refreshStats,
    };
}

module.exports = { initWebSockets };
