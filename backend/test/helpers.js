// Each test file runs in its own process, so every file gets a fresh in-memory database.
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const { once } = require('node:events');
const { after } = require('node:test');
const { createApp } = require('../src/app');

async function startServer() {
    const server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/api`;

    return async function request(method, path, { token, body, rawBody, cookie } = {}) {
        const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
        const headers = {};
        if (token) headers.authorization = `Bearer ${token}`;
        if (cookie) headers.cookie = cookie;
        if (payload !== undefined) headers['content-type'] = 'application/json';

        const res = await fetch(base + path, { method, headers, body: payload });
        const text = await res.text();
        return {
            status: res.status,
            body: text ? JSON.parse(text) : null,
            cookie: res.headers.get('set-cookie')?.split(';')[0] ?? null,
            setCookie: res.headers.get('set-cookie'),
        };
    };
}

const ADMIN = { email: 'admin@example.com', password: 'admin-password' };

async function setupAndLogin(request, credentials = ADMIN) {
    await request('POST', '/auth/setup', { body: ADMIN });
    const res = await request('POST', '/auth/login', { body: credentials });
    return { token: res.body.token, cookie: res.cookie };
}

module.exports = { startServer, setupAndLogin, ADMIN };
