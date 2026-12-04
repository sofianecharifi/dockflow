const { PassThrough } = require('node:stream');
const docker = require('../../config/docker');
const { isContainerId } = require('../../lib/validate');
const { verifyAccessToken } = require('../auth/tokens');
const containers = require('../containers/containers.service');
const system = require('../system/system.service');

const STATS_INTERVAL_MS = 2000;

function startStatsBroadcast(io) {
    const broadcast = async () => {
        if (io.engine.clientsCount > 0) {
            try {
                io.emit('system-stats', system.getStats());
                io.emit('containers-stats', await containers.listWithStats());
            } catch (err) {
                console.error('Stats broadcast failed:', err.message);
            }
        }
        // Scheduled after completion so slow Docker calls never pile up. Unref'd: the HTTP
        // server is what keeps the process alive, so a closed server lets it exit.
        setTimeout(broadcast, STATS_INTERVAL_MS).unref();
    };
    broadcast();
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
    let streams = [];

    const stopLogs = () => {
        for (const stream of streams) {
            stream.destroy();
        }
        streams = [];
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
        try {
            const container = docker.getContainer(id);
            const logStream = await container.logs({
                stdout: true,
                stderr: true,
                follow: true,
                tail: 100,
            });
            const stdout = new PassThrough();
            const stderr = new PassThrough();
            stdout.on('data', (chunk) =>
                socket.emit('container-logs', { type: 'stdout', text: chunk.toString('utf8') }),
            );
            stderr.on('data', (chunk) =>
                socket.emit('container-logs', { type: 'stderr', text: chunk.toString('utf8') }),
            );
            container.modem.demuxStream(logStream, stdout, stderr);
            streams = [logStream, stdout, stderr];
        } catch (err) {
            socket.emit('container-logs', { type: 'stderr', text: `Erreur : ${err.message}` });
        }
    });

    socket.on('stop-logs', stopLogs);
    socket.on('disconnect', stopLogs);
}

function initWebSockets(io) {
    io.use(authenticate);
    io.on('connection', handleLogs);
    startStatsBroadcast(io);
}

module.exports = { initWebSockets };
