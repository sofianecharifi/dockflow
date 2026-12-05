const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { io } = require('socket.io-client');
const { ADMIN, startServer, setupAndLogin } = require('../helpers');

// Rights follow the database at once: no stale token or WebSocket outlives a change.
test('sessions follow account changes immediately', async (t) => {
    const request = await startServer();
    const admin = await setupAndLogin(request);
    let next = 0;

    async function createAdmin() {
        next++;
        const account = {
            email: `a${next}@example.com`,
            username: `second-${next}`,
            password: 'second-password',
        };
        const created = await request('POST', '/users', {
            token: admin.token,
            body: { ...account, role: 'admin' },
        });
        assert.equal(created.status, 201);
        const login = await request('POST', '/auth/login', { body: account });
        const list = await request('GET', '/users', { token: admin.token });
        const { id } = list.body.find((u) => u.email === account.email);
        return { ...account, id, token: login.body.token, cookie: login.cookie };
    }

    function connect(token) {
        const socket = io(request.origin, {
            auth: { token },
            transports: ['websocket'],
            reconnection: false,
        });
        t.after(() => socket.close());
        return socket;
    }

    await t.test('a demoted admin loses admin rights on the next request', async () => {
        const other = await createAdmin();
        assert.equal((await request('GET', '/users', { token: other.token })).status, 200);
        await request('PUT', `/users/${other.id}`, {
            token: admin.token,
            body: { email: other.email, username: other.username, role: 'user' },
        });
        // The role changed: the old token is refused, and a refreshed one is read-only.
        assert.equal((await request('GET', '/users', { token: other.token })).status, 401);
        const refreshed = await request('POST', '/auth/refresh', { cookie: other.cookie });
        assert.equal(refreshed.status, 200);
        const users = await request('GET', '/users', { token: refreshed.body.token });
        assert.equal(users.status, 403);
    });

    await t.test('a demoted admin is disconnected from the WebSocket at once', async () => {
        const other = await createAdmin();
        const socket = connect(other.token);
        await once(socket, 'connect');
        const disconnected = once(socket, 'disconnect');
        await request('PUT', `/users/${other.id}`, {
            token: admin.token,
            body: { email: other.email, username: other.username, role: 'user' },
        });
        const [reason] = await disconnected;
        assert.equal(reason, 'io server disconnect');
    });

    await t.test('a deleted user is refused and disconnected', async () => {
        const other = await createAdmin();
        const socket = connect(other.token);
        await once(socket, 'connect');
        const disconnected = once(socket, 'disconnect');
        await request('DELETE', `/users/${other.id}`, { token: admin.token });
        await disconnected;
        assert.equal((await request('GET', '/auth/me', { token: other.token })).status, 401);
        const [err] = await once(connect(other.token), 'connect_error');
        assert.equal(err.message, 'Authentication error');
    });

    await t.test('a new password set by an admin signs the user out everywhere', async () => {
        const other = await createAdmin();
        await request('PUT', `/users/${other.id}`, {
            token: admin.token,
            body: {
                email: other.email,
                username: other.username,
                role: 'admin',
                password: 'brand-new-password',
            },
        });
        assert.equal((await request('GET', '/auth/me', { token: other.token })).status, 401);
        assert.equal(
            (await request('POST', '/auth/refresh', { cookie: other.cookie })).status,
            401,
        );
    });

    await t.test('changing your own password keeps this session only', async () => {
        const other = await createAdmin();
        const elsewhere = await request('POST', '/auth/login', {
            body: { email: other.email, password: other.password },
        });
        const res = await request('PUT', '/auth/password', {
            token: other.token,
            cookie: other.cookie,
            body: { currentPassword: other.password, newPassword: 'another-password' },
        });
        assert.equal(res.status, 200);
        assert.equal((await request('GET', '/auth/me', { token: res.body.token })).status, 200);
        assert.equal((await request('GET', '/auth/me', { token: other.token })).status, 401);
        assert.equal(
            (await request('GET', '/auth/me', { token: elsewhere.body.token })).status,
            401,
        );
    });

    await t.test('elevation needs the right password and is no access token', async () => {
        const wrong = await request('POST', '/auth/elevate', {
            token: admin.token,
            body: { password: 'not-the-password' },
        });
        assert.equal(wrong.status, 403);
        const right = await request('POST', '/auth/elevate', {
            token: admin.token,
            body: { password: ADMIN.password },
        });
        assert.equal(right.status, 200);
        assert.equal(right.body.expiresIn, 600);
        assert.equal((await request('GET', '/auth/me', { token: right.body.token })).status, 401);
    });

    await t.test('a terminal needs a confirmation of its own user', async () => {
        const other = await createAdmin();
        const otherElevation = (
            await request('POST', '/auth/elevate', {
                token: other.token,
                body: { password: other.password },
            })
        ).body.token;
        const socket = connect(admin.token);
        await once(socket, 'connect');
        for (const elevation of [undefined, admin.token, otherElevation]) {
            socket.emit('terminal-open', { id: 'web', elevation });
            const [exit] = await once(socket, 'terminal-exit');
            assert.equal(exit.code, 'elevation-required');
        }
    });
});
