// Interactive shell in a container, for admins: a Docker exec with a TTY, bridged to the
// socket. One terminal per socket; opening another closes the previous one.
const { StringDecoder } = require('node:string_decoder');
const docker = require('../../lib/docker');
const { isContainerId } = require('../../lib/validate');
const activity = require('../activity/activity.service');
const containers = require('../containers/containers.service');

// bash when the image has it, sh otherwise (Alpine, BusyBox, slim images).
const SHELL = ['sh', '-c', 'if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi'];
const MAX_SIZE = 500;

function clampSize(value, fallback) {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? Math.min(number, MAX_SIZE) : fallback;
}

async function openExec(id, cols, rows) {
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
                Env: ['TERM=xterm-256color', `COLUMNS=${cols}`, `LINES=${rows}`],
            },
        },
    );
    const stream = await docker.hijack(`/exec/${execId}/start`, {
        Detach: false,
        Tty: true,
        ConsoleSize: [rows, cols],
    });
    return { execId, stream };
}

function describeError(err) {
    if (err.statusCode === 404) return 'Conteneur introuvable.';
    if (err.statusCode === 409) return 'Le conteneur doit être démarré pour ouvrir un terminal.';
    return `Le terminal n’a pas pu s’ouvrir : ${err.message}`;
}

function handleTerminal(socket) {
    let session = null;
    let generation = 0;

    const close = () => {
        generation++;
        session?.stream.destroy();
        session = null;
    };

    socket.on('terminal-open', async ({ id, cols, rows } = {}) => {
        close();
        if (socket.data.user.role !== 'admin') {
            socket.emit('terminal-exit', { message: 'Accès réservé aux administrateurs.' });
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
                opened.stream.destroy();
                return;
            }
            session = opened;
            // Multi-byte characters can be split across chunks: decode them whole.
            const decoder = new StringDecoder('utf8');
            opened.stream.on('data', (chunk) =>
                socket.emit('terminal-output', decoder.write(chunk)),
            );
            opened.stream.on('error', () => {});
            opened.stream.on('close', () => {
                if (session === opened) {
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
        }
    });

    socket.on('terminal-resize', ({ cols, rows } = {}) => {
        if (!session) return;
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
