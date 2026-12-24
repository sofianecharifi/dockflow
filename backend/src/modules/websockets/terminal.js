// Interactive shell in a container, for admins: a Docker exec with a TTY, bridged to the
// socket. One terminal per socket; opening another closes the previous one.
const { randomUUID } = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const { terminalEnabled } = require('../../config/env');
const docker = require('../../lib/docker');
const { isContainerId } = require('../../lib/validate');
const activity = require('../activity/activity.service');
const { verifyElevationToken } = require('../auth/tokens');
const containers = require('../containers/containers.service');

// bash when the image has it, sh otherwise (Alpine, BusyBox, slim images).
const SHELL = ['sh', '-c', 'if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi'];
// Docker leaves the shell and its programs running when the connection ends. Hang up on them, as
// closing a real terminal does: they are the processes carrying the session's variable.
const HANG_UP = `for p in /proc/[0-9]*; do
    tr '\\0' '\\n' < $p/environ | grep -qx "DOCKFLOW_TERMINAL=$1" && kill -HUP "\${p#/proc/}"
done 2>/dev/null`;
const MAX_SIZE = 500;
// A forgotten terminal does not stay open: it closes after this long without a keystroke.
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

function clampSize(value, fallback) {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? Math.min(number, MAX_SIZE) : fallback;
}

async function openExec(id, cols, rows) {
    const marker = randomUUID();
    const { Id: execId } = await docker.request(
        'POST',
        `/containers/${encodeURIComponent(id)}/exec`,
        {
            body: {
                AttachStdin: true,
                AttachStdout: true,
                AttachStderr: true,
                Tty: true,
                Cmd: SHELL,
                Env: [
                    'TERM=xterm-256color',
                    `COLUMNS=${cols}`,
                    `LINES=${rows}`,
                    `DOCKFLOW_TERMINAL=${marker}`,
                ],
            },
        },
    );
    const stream = await docker.hijack(`/exec/${execId}/start`, {
        Detach: false,
        Tty: true,
        ConsoleSize: [rows, cols],
    });
    return { id, execId, marker, stream };
}

async function hangUp({ id, marker, stream }) {
    stream.destroy();
    try {
        const { Id } = await docker.request('POST', `/containers/${encodeURIComponent(id)}/exec`, {
            body: { Cmd: ['sh', '-c', HANG_UP, 'sh', marker] },
        });
        await docker.request('POST', `/exec/${Id}/start`, { body: { Detach: true } });
    } catch {
        // The container stopped, and its shells with it.
    }
}

function describeError(err) {
    if (err.statusCode === 404) return 'Conteneur introuvable.';
    if (err.statusCode === 409) return 'Le conteneur doit être démarré pour ouvrir un terminal.';
    return `Le terminal n’a pas pu s’ouvrir : ${err.message}`;
}

function handleTerminal(socket) {
    let session = null;
    let generation = 0;
    let idleTimer = null;

    const close = () => {
        generation++;
        clearTimeout(idleTimer);
        if (session) hangUp(session);
        session = null;
    };

    const resetIdleTimer = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            socket.emit('terminal-exit', {
                message: 'Terminal fermé après 15 minutes d’inactivité.',
            });
            close();
        }, IDLE_TIMEOUT_MS);
        idleTimer.unref();
    };

    // A client may send anything, null included: a throw here would stop the whole server.
    socket.on('terminal-open', async (data) => {
        const { id, cols, rows, elevation } = data ?? {};
        close();
        if (!terminalEnabled) {
            socket.emit('terminal-exit', { message: 'Le terminal est désactivé sur ce serveur.' });
            return;
        }
        if (socket.data.user.role !== 'admin') {
            socket.emit('terminal-exit', { message: 'Accès réservé aux administrateurs.' });
            return;
        }
        // A stolen or forgotten session is not enough: the password was typed minutes ago.
        if (!verifyElevationToken(elevation, socket.data.user.id)) {
            socket.emit('terminal-exit', {
                code: 'elevation-required',
                message: 'Confirmez votre mot de passe pour ouvrir un terminal.',
            });
            return;
        }
        if (!isContainerId(id)) {
            socket.emit('terminal-exit', { message: 'Identifiant de conteneur invalide.' });
            return;
        }
        const request = generation;
        const size = { cols: clampSize(cols, 80), rows: clampSize(rows, 24) };
        try {
            const opened = await openExec(id, size.cols, size.rows);
            if (request !== generation) {
                hangUp(opened);
                return;
            }
            session = opened;
            resetIdleTimer();
            // Multi-byte characters can be split across chunks: decode them whole.
            const decoder = new StringDecoder('utf8');
            opened.stream.on('data', (chunk) =>
                socket.emit('terminal-output', decoder.write(chunk)),
            );
            opened.stream.on('error', () => {});
            opened.stream.on('close', () => {
                if (session === opened) {
                    clearTimeout(idleTimer);
                    session = null;
                    socket.emit('terminal-exit', {});
                }
            });
            socket.emit('terminal-ready');
            activity.record(socket.data.user.id, 'container.shell', await containers.nameOf(id));
        } catch (err) {
            if (request === generation) {
                socket.emit('terminal-exit', { message: describeError(err) });
            }
        }
    });

    socket.on('terminal-input', (data) => {
        if (session && typeof data === 'string') {
            session.stream.write(data);
            resetIdleTimer();
        }
    });

    socket.on('terminal-resize', (data) => {
        if (!session) return;
        const { cols, rows } = data ?? {};
        docker
            .request('POST', `/exec/${session.execId}/resize`, {
                query: { w: clampSize(cols, 80), h: clampSize(rows, 24) },
            })
            .catch(() => {});
    });

    socket.on('terminal-close', close);
    socket.on('disconnect', close);
}

module.exports = { handleTerminal };
