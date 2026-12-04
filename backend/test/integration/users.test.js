const assert = require('node:assert/strict');
const { test } = require('node:test');
const { startServer, setupAndLogin } = require('../helpers');

test('user management', async (t) => {
    const request = await startServer();
    const admin = await setupAndLogin(request);
    const me = (await request('GET', '/auth/me', { token: admin.token })).body;
    const member = { email: 'member@example.com', username: 'member', password: 'member-pass' };

    await t.test('creates a user with a valid role only', async () => {
        const invalid = await request('POST', '/users', {
            token: admin.token,
            body: { ...member, role: 'root' },
        });
        assert.equal(invalid.status, 400);

        const ok = await request('POST', '/users', {
            token: admin.token,
            body: { ...member, role: 'user' },
        });
        assert.equal(ok.status, 201);

        const duplicate = await request('POST', '/users', {
            token: admin.token,
            body: { ...member, role: 'user' },
        });
        assert.equal(duplicate.status, 409);
    });

    await t.test('lists users without password hashes', async () => {
        const res = await request('GET', '/users', { token: admin.token });
        assert.equal(res.status, 200);
        assert.equal(res.body.length, 2);
        for (const user of res.body) {
            assert.equal(user.password, undefined);
        }
    });

    await t.test('forbids user management to non-admins', async () => {
        const login = await request('POST', '/auth/login', {
            body: { email: member.email, password: member.password },
        });
        assert.equal((await request('GET', '/users', { token: login.body.token })).status, 403);
        assert.equal((await request('GET', '/users')).status, 401);
    });

    await t.test('an admin cannot demote or delete their own account', async () => {
        const demote = await request('PUT', `/users/${me.id}`, {
            token: admin.token,
            body: { email: me.email, username: me.username, role: 'user' },
        });
        assert.equal(demote.status, 403);

        const remove = await request('DELETE', `/users/${me.id}`, { token: admin.token });
        assert.equal(remove.status, 403);
    });

    await t.test('resetting a password signs the user out everywhere', async () => {
        const users = (await request('GET', '/users', { token: admin.token })).body;
        const target = users.find((u) => u.email === member.email);
        const memberSession = await request('POST', '/auth/login', {
            body: { email: member.email, password: member.password },
        });

        const res = await request('PUT', `/users/${target.id}`, {
            token: admin.token,
            body: { ...member, role: 'user', password: 'reset-password' },
        });
        assert.equal(res.status, 200);
        const refresh = await request('POST', '/auth/refresh', { cookie: memberSession.cookie });
        assert.equal(refresh.status, 401);
    });

    await t.test('returns 404 for unknown users', async () => {
        const res = await request('DELETE', '/users/9999', { token: admin.token });
        assert.equal(res.status, 404);
    });
});
