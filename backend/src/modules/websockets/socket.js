const { sessionEvents } = require('../../lib/session-events');
const { isContainerId } = require('../../lib/validate');
const { verifyAccessToken } = require('../auth/tokens');
const containers = require('../containers/containers.service');
const system = require('../system/system.service');
const { handleTerminal } = require('./terminal');

const STATS_INTERVAL_MS = 2000;
// The dashboard's live charts cover two minutes: a new page gets them filled at once.
const RECENT_SAMPLES = 60;

/**
 * Samples the host every STATS_INTERVAL_MS, keeps the last RECENT_SAMPLES, and pushes host and
 * container stats while someone is connected. Returns a function that samples and pushes right
 * away (new client, container state change), and the recent host samples.
 */
function startStatsBroadcast(io) {
    const recent = [];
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
        // Host stats cost a few system calls: sampled even with nobody watching, so the
        // charts of the next visitor start full. Containers are only listed for viewers.
        const stats = system.getStats();
        recent.push({ cpu: stats.cpu, ram: stats.ram, disk: stats.disk });
        if (recent.length > RECENT_SAMPLES) recent.shift();
        if (io.engine.clientsCount > 0) {
            try {
                io.emit('system-stats', stats);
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
    return { broadcast, recent: () => [...recent] };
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
    const { broadcast: refreshStats, recent } = startStatsBroadcast(io);
    io.on('connection', (socket) => {
        socket.emit('system-recent', recent());
        // One room per user, so a revoked user's connections can all be cut at once.
        socket.join(`user:${socket.data.user.id}`);
        if (socket.data.user.sid) socket.join(`session:${socket.data.user.sid}`);
        handleLogs(socket);
        handleTerminal(socket);
        // A new dashboard gets its first numbers now, not at the next tick.
        refreshStats();
    });
    // Deleted, demoted or new password: the user's live connections (logs, terminals) end now.
    // The client reconnects with a fresh token if its session is still valid.
    // A single signed-out device loses only its own connections.
    const onRevoked = (userId, sid, keepSid) => {
        if (sid) return io.in(`session:${sid}`).disconnectSockets(true);
        const room = io.in(`user:${userId}`);
        (keepSid ? room.except(`session:${keepSid}`) : room).disconnectSockets(true);
    };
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
