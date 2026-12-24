// Minimal Docker Engine API client over the local socket. DockFlow uses a dozen endpoints;
// a full SDK (dockerode) costs ~11 MB of RAM and 30 packages for SSH and gRPC it never uses.
const http = require('node:http');
const { dockerSocketPath: socketPath } = require('../config/env');

// Keep-alive reuses connections across the stats loop's many small requests.
const agent = new http.Agent({ keepAlive: true });

class DockerError extends Error {
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
    }
}

function toQuery(query = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) {
            params.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
        }
    }
    const text = params.toString();
    return text ? `?${text}` : '';
}

/** Sends a request and resolves with the response stream once its status is known to be 2xx. */
function stream(method, path, { query, body } = {}) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const req = http.request(
            {
                socketPath,
                agent,
                method,
                path: path + toQuery(query),
                headers: payload
                    ? {
                          'content-type': 'application/json',
                          'content-length': Buffer.byteLength(payload),
                      }
                    : {},
            },
            async (res) => {
                if (res.statusCode < 300) {
                    return resolve(res);
                }
                reject(await toDockerError(res));
            },
        );
        req.on('error', reject);
        req.end(payload);
    });
}

async function readAll(res) {
    let text = '';
    for await (const chunk of res) {
        text += chunk;
    }
    return text;
}

/** A failed response as an error carrying Docker's own message. */
async function toDockerError(res) {
    const text = await readAll(res);
    let message = text.trim() || `Docker answered ${res.statusCode}`;
    try {
        message = JSON.parse(text).message ?? message;
    } catch {}
    return new DockerError(res.statusCode, message);
}

/** Sends a request and resolves with the parsed JSON body, the text body, or null if empty. */
async function request(method, path, options) {
    const res = await stream(method, path, options);
    const text = await readAll(res);
    if (!text) {
        return null;
    }
    return res.headers['content-type']?.includes('json') ? JSON.parse(text) : text;
}

/** Calls onLine with each JSON object of a newline-delimited stream (pull progress, events). */
async function readJsonLines(res, onLine) {
    let buffer = '';
    for await (const chunk of res) {
        buffer += chunk;
        let newline = buffer.indexOf('\n');
        while (newline !== -1) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (line) {
                onLine(JSON.parse(line));
            }
            newline = buffer.indexOf('\n');
        }
    }
}

/** Whether an image reference names a tag or digest ("nginx:1.27", "app@sha256:…"). */
function hasTag(image) {
    return /[:@]/.test(image.slice(image.lastIndexOf('/') + 1));
}

/** Pulls an image and resolves once the pull is complete. A failed pull still answers 200. */
async function pull(image) {
    // Without a tag, Docker pulls every tag of the repository; "nginx" means "nginx:latest".
    const tag = hasTag(image) ? undefined : 'latest';
    const res = await stream('POST', '/images/create', { query: { fromImage: image, tag } });
    await readJsonLines(res, (line) => {
        if (line.error) {
            throw new DockerError(500, line.error);
        }
    });
}

/**
 * Splits a log stream into stdout and stderr. Containers without a TTY multiplex both into
 * frames: 1 byte stream type, 3 zero bytes, 4 bytes big-endian length, then the payload.
 * TTY containers send raw output, reported as stdout. The content type cannot tell them apart
 * before API 1.42 (Docker 23), hence the container's Tty flag.
 */
function demuxLogs(res, tty, onData) {
    if (tty) {
        res.on('data', (chunk) => onData('stdout', chunk));
        return;
    }
    let buffer = Buffer.alloc(0);
    res.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 8) {
            const size = buffer.readUInt32BE(4);
            if (buffer.length < 8 + size) {
                break;
            }
            onData(buffer[0] === 2 ? 'stderr' : 'stdout', buffer.subarray(8, 8 + size));
            buffer = buffer.subarray(8 + size);
        }
    });
}

/**
 * Memory a container really uses, as `docker stats` counts it: `usage` also holds the file cache,
 * which the kernel takes back when needed. The key is total_inactive_file on cgroup v1.
 */
function memoryUsed({ usage, stats } = {}) {
    if (!usage) return null;
    const cache = stats?.total_inactive_file ?? stats?.inactive_file ?? 0;
    return cache < usage ? usage - cache : usage;
}

/**
 * Sends a request that Docker upgrades to a raw two-way stream (exec start with stdin) and
 * resolves with the socket. Keep-alive is off: the connection belongs to the stream.
 */
function hijack(path, body) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(body);
        const req = http.request({
            socketPath,
            agent: false,
            method: 'POST',
            path,
            headers: {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(payload),
                connection: 'Upgrade',
                upgrade: 'tcp',
            },
        });
        req.on('upgrade', (res, socket, head) => {
            if (head.length > 0) {
                socket.unshift(head);
            }
            resolve(socket);
        });
        // A plain response means Docker refused the upgrade (unknown exec, stopped container).
        req.on('response', async (res) => reject(await toDockerError(res)));
        req.on('error', reject);
        req.end(payload);
    });
}

module.exports = { hasTag, request, stream, pull, hijack, readJsonLines, demuxLogs, memoryUsed };
