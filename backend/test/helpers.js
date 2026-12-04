// Each test file runs in its own process, so every file gets a fresh in-memory database.
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const { once } = require('node:events');
const { after } = require('node:test');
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

async function setupAndLogin(request, credentials = ADMIN) {
    await request('POST', '/auth/setup', { body: ADMIN });
    const res = await request('POST', '/auth/login', { body: credentials });
    return { token: res.body.token, cookie: res.cookie };
}

module.exports = { startServer, setupAndLogin, ADMIN };
