// The test script preloads env.js; requiring it here too covers a file run on its own.
require('./env');
const { once } = require('node:events');
const fs = require('node:fs');
const { after } = require('node:test');
const { currentSetupCode } = require('../src/modules/auth/auth.service');
const { createServer } = require('../src/server');

/**
 * Starts the full server (HTTP + WebSockets) on a free port and returns a `request` helper.
 * `request.origin` is the server URL, for WebSocket clients.
 */
async function startServer() {
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    after(() => server.close());
    const origin = `http://127.0.0.1:${server.address().port}`;

    async function request(method, path, { token, body, rawBody, cookie } = {}) {
        const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
        const headers = {};
        if (token) headers.authorization = `Bearer ${token}`;
        if (cookie) headers.cookie = cookie;
        if (payload !== undefined) headers['content-type'] = 'application/json';

        const res = await fetch(`${origin}/api${path}`, { method, headers, body: payload });
        const text = await res.text();
        return {
            status: res.status,
            body: res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text,
            cookie: res.headers.get('set-cookie')?.split(';')[0] ?? null,
            setCookie: res.headers.get('set-cookie'),
        };
    }
    request.origin = origin;
    return request;
}

const ADMIN = { email: 'admin@example.com', password: 'admin-password' };

/** The setup request body: the admin's credentials and the code the server logs. */
function setupBody() {
    return { ...ADMIN, code: currentSetupCode() };
}

async function setupAndLogin(request, credentials = ADMIN) {
    await request('POST', '/auth/setup', { body: setupBody() });
    const res = await request('POST', '/auth/login', { body: credentials });
    return { token: res.body.token, cookie: res.cookie };
}

/** Makes the code under test believe it runs in container `id`. */
function runInContainer(t, id) {
    const line = `115 97 254:0 /docker/containers/${id}/hosts /etc/hosts rw - ext4 /dev/vda rw`;
    t.mock.method(fs, 'readFileSync', () => line);
}

module.exports = { runInContainer, startServer, setupAndLogin, setupBody, ADMIN };
