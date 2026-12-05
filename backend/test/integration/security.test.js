const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ADMIN, startServer, setupBody } = require('../helpers');

test('security', async (t) => {
    const request = await startServer();

    // Ten credential requests per IP in this file at most (see rate-limit.test.js).
    await t.test('pages and API carry the security headers', async () => {
        for (const path of ['/login.html', '/api/auth/setup/status']) {
            const res = await fetch(`${request.origin}${path}`);
            assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
            assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
            assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
            assert.equal(res.headers.get('x-frame-options'), 'DENY');
        }
    });

    await t.test('the administrator cannot be created without the setup code', async () => {
        const wrong = await request('POST', '/auth/setup', {
            body: { ...ADMIN, code: 'AAAA-AAAA' },
        });
        assert.equal(wrong.status, 403);
        // Dashes, spaces and case do not matter.
        const typed = setupBody();
        typed.code = ` ${typed.code.toLowerCase().replace('-', ' ')} `;
        assert.equal((await request('POST', '/auth/setup', { body: typed })).status, 201);
    });

    const login = () => request('POST', '/auth/login', { body: ADMIN });
    const laptop = await login();
    const phone = await login();

    await t.test('lists the active sessions and marks this one, without the cookie', async () => {
        const res = await request('GET', '/auth/sessions', { token: laptop.body.token });
        assert.equal(res.status, 200);
        assert.equal(res.body.length, 2);
        assert.equal(res.body.filter((s) => s.current).length, 1);
        assert.equal(typeof res.body[0].userAgent, 'string');
        assert.ok(res.body[0].lastUsedAt);
    });

    await t.test('a refresh keeps the session instead of starting a new one', async () => {
        const refreshed = await request('POST', '/auth/refresh', { cookie: phone.cookie });
        assert.equal(refreshed.status, 200);
        phone.token = refreshed.body.token;
        phone.cookie = refreshed.cookie;
        const list = await request('GET', '/auth/sessions', { token: phone.body.token });
        assert.equal(list.body.length, 2);
    });

    await t.test('signing out another device stops its tokens at once', async () => {
        const list = await request('GET', '/auth/sessions', {
            token: laptop.body.token,
            cookie: laptop.cookie,
        });
        const other = list.body.find((s) => !s.current);
        const res = await request('DELETE', `/auth/sessions/${other.id}`, {
            token: laptop.body.token,
        });
        assert.equal(res.status, 200);
        assert.equal((await request('GET', '/auth/me', { token: phone.token })).status, 401);
        assert.equal(
            (await request('POST', '/auth/refresh', { cookie: phone.cookie })).status,
            401,
        );
        assert.equal((await request('GET', '/auth/me', { token: laptop.body.token })).status, 200);
        const again = await request('DELETE', `/auth/sessions/${other.id}`, {
            token: laptop.body.token,
        });
        assert.equal(again.status, 404);
    });

    await t.test('signing out the other devices keeps this one, without the cookie', async () => {
        const res = await request('DELETE', '/auth/sessions', { token: laptop.body.token });
        assert.equal(res.status, 200);
        assert.equal((await request('GET', '/auth/me', { token: laptop.body.token })).status, 200);
        const list = await request('GET', '/auth/sessions', { token: laptop.body.token });
        assert.deepEqual(
            list.body.map((s) => s.current),
            [true],
        );
    });

    await t.test(
        'locks an account after five wrong passwords, even for the right one',
        async () => {
            for (let i = 0; i < 5; i++) {
                const res = await request('POST', '/auth/login', {
                    body: { email: ADMIN.email, password: 'wrong-password' },
                });
                assert.equal(res.status, 401);
            }
            const locked = await login();
            assert.equal(locked.status, 429);
            assert.match(locked.body.message, /réessayez dans 15 min/);
        },
    );

    await t.test('the journal records sign-ins, failures and the lock', async () => {
        const res = await request('GET', '/activity', { token: laptop.body.token });
        const count = (action) => res.body.filter((e) => e.action === action).length;
        assert.equal(count('auth.login'), 2);
        assert.equal(count('auth.login-failed'), 4);
        assert.equal(count('auth.locked'), 1);
    });
});
