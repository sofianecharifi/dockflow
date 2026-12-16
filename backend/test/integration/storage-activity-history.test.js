const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { io } = require('socket.io-client');
const { startServer, setupAndLogin } = require('../helpers');

// These checks run before any Docker call, so no Docker daemon is needed.
test('storage, activity and history routes', async (t) => {
    const request = await startServer();
    const admin = await setupAndLogin(request);
    const member = { email: 'm@example.com', username: 'membre', password: 'member-pass' };
    await request('POST', '/users', { token: admin.token, body: { ...member, role: 'user' } });
    const memberToken = (await request('POST', '/auth/login', { body: member })).body.token;

    await t.test('require authentication', async () => {
        for (const path of ['/storage', '/activity', '/system/history']) {
            assert.equal((await request('GET', path)).status, 401, path);
        }
    });

    await t.test('reserve cleanups to admins', async () => {
        for (const [method, path] of [
            ['DELETE', `/storage/images/sha256:${'a'.repeat(64)}`],
            ['POST', '/storage/images/prune'],
            ['DELETE', '/storage/volumes/data'],
            ['POST', '/storage/volumes/data/backup'],
            ['GET', '/storage/browse?path=/'],
            ['POST', '/storage/build-cache/prune'],
        ]) {
            const res = await request(method, path, { token: memberToken });
            assert.equal(res.status, 403, path);
        }
    });

    await t.test('reject image ids and volume names that could escape the API path', async () => {
        for (const path of [
            '/storage/images/..%2F..%2Finfo',
            '/storage/images/nginx',
            '/storage/volumes/..%2Finfo',
        ]) {
            assert.equal((await request('DELETE', path, { token: admin.token })).status, 400, path);
        }
    });

    await t.test('journal the actions, newest first, with the author', async () => {
        const res = await request('GET', '/activity', { token: memberToken });
        assert.equal(res.status, 200);
        // The member's own sign-in came after; the admin created the account before it.
        assert.equal(res.body[0].action, 'auth.login');
        assert.equal(res.body[0].username, 'membre');
        assert.equal(res.body[1].action, 'user.create');
        assert.equal(res.body[1].target, 'membre');
        assert.equal(res.body[1].username, 'Admin');
    });

    await t.test('page through the journal', async () => {
        const [first] = (await request('GET', '/activity', { token: admin.token })).body;
        const older = await request('GET', `/activity?before=${first.id}`, { token: admin.token });
        assert.ok(older.body.every((entry) => entry.id < first.id));
    });

    await t.test('return the last 24 hours of host samples as columns', async () => {
        // Required here, after the helpers pointed DB_PATH at an in-memory database.
        const db = require('../../src/config/database');
        const now = Math.floor(Date.now() / 1000);
        const insert = db.prepare('INSERT INTO host_metrics VALUES (?, ?, ?, ?)');
        insert.run(now - 25 * 3600, 99, 99, 99);
        insert.run(now - 120, 10, 40, 70);
        insert.run(now - 60, 20, 41, 70);

        const res = await request('GET', '/system/history', { token: memberToken });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.cpu, [10, 20]);
        assert.deepEqual(res.body.ram, [40, 41]);
        assert.deepEqual(res.body.ts, [now - 120, now - 60]);
    });

    await t.test('refuse a terminal to a non-admin', async () => {
        const socket = io(request.origin, {
            auth: { token: memberToken },
            transports: ['websocket'],
            reconnection: false,
        });
        t.after(() => socket.close());
        await once(socket, 'connect');
        socket.emit('terminal-open', { id: 'web', cols: 80, rows: 24 });
        const [exit] = await once(socket, 'terminal-exit');
        assert.equal(exit.message, 'Accès réservé aux administrateurs.');
    });
});
