const assert = require('node:assert/strict');
const { test } = require('node:test');
const { startServer, ADMIN, setupBody } = require('../helpers');

test('auth flow', async (t) => {
    const request = await startServer();

    await t.test('reports that setup is required on a fresh install', async () => {
        const res = await request('GET', '/auth/setup/status');
        assert.deepEqual(res.body, { setupRequired: true });
    });

    await t.test('rejects invalid setup input', async () => {
        assert.equal((await request('POST', '/auth/setup', { body: {} })).status, 400);
        const short = await request('POST', '/auth/setup', {
            body: { email: ADMIN.email, password: 'short' },
        });
        assert.equal(short.status, 400);
        const notString = await request('POST', '/auth/setup', {
            body: { email: ADMIN.email, password: 12345678 },
        });
        assert.equal(notString.status, 400);
    });

    await t.test('creates a single admin even with concurrent setup requests', async () => {
        const results = await Promise.all([
            request('POST', '/auth/setup', { body: setupBody() }),
            request('POST', '/auth/setup', { body: setupBody() }),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [201, 403]);
        const status = await request('GET', '/auth/setup/status');
        assert.equal(status.body.setupRequired, false);
    });

    await t.test('rejects wrong credentials', async () => {
        const res = await request('POST', '/auth/login', {
            body: { email: ADMIN.email, password: 'wrong-password' },
        });
        assert.equal(res.status, 401);
        assert.equal(typeof res.body.message, 'string');
    });

    const session = {};

    await t.test('logs in with an access token and an httpOnly refresh cookie', async () => {
        const res = await request('POST', '/auth/login', { body: ADMIN });
        assert.equal(res.status, 200);
        assert.ok(res.body.token);
        assert.match(res.setCookie, /dockflow_refresh_token=.+HttpOnly/);
        session.token = res.body.token;
        session.cookie = res.cookie;
    });

    await t.test('ignores the case of the email at sign-in', async () => {
        const res = await request('POST', '/auth/login', {
            body: { ...ADMIN, email: ADMIN.email.toUpperCase() },
        });
        assert.equal(res.status, 200);
    });

    await t.test('protects /me and never returns the password hash', async () => {
        assert.equal((await request('GET', '/auth/me')).status, 401);
        assert.equal((await request('GET', '/auth/me', { token: 'garbage' })).status, 401);

        const res = await request('GET', '/auth/me', { token: session.token });
        assert.equal(res.status, 200);
        assert.equal(res.body.email, ADMIN.email);
        assert.equal(res.body.role, 'admin');
        assert.equal(res.body.password, undefined);
    });

    await t.test('rotates refresh tokens: a used token cannot be replayed', async () => {
        const first = await request('POST', '/auth/refresh', { cookie: session.cookie });
        assert.equal(first.status, 200);
        assert.ok(first.body.token);

        const replay = await request('POST', '/auth/refresh', { cookie: session.cookie });
        assert.equal(replay.status, 401);

        session.cookie = first.cookie;
        session.token = first.body.token;
    });

    await t.test('changing the password keeps this session and revokes the others', async () => {
        const other = await request('POST', '/auth/login', { body: ADMIN });

        const wrong = await request('PUT', '/auth/password', {
            token: session.token,
            cookie: session.cookie,
            body: { currentPassword: 'nope', newPassword: 'new-password' },
        });
        assert.equal(wrong.status, 403);

        const ok = await request('PUT', '/auth/password', {
            token: session.token,
            cookie: session.cookie,
            body: { currentPassword: ADMIN.password, newPassword: 'new-password' },
        });
        assert.equal(ok.status, 200);
        // The old access token is revoked with the others; this session gets a new one.
        assert.equal((await request('GET', '/auth/me', { token: session.token })).status, 401);
        session.token = ok.body.token;

        assert.equal(
            (await request('POST', '/auth/refresh', { cookie: other.cookie })).status,
            401,
        );
        assert.equal(
            (await request('POST', '/auth/refresh', { cookie: session.cookie })).status,
            200,
        );
    });

    await t.test('refuses to delete the last admin account', async () => {
        const res = await request('DELETE', '/auth/me', {
            token: session.token,
            body: { password: 'new-password' },
        });
        assert.equal(res.status, 409);
    });

    await t.test('returns JSON errors for malformed bodies and unknown routes', async () => {
        const malformed = await request('POST', '/auth/login', { rawBody: '{not json' });
        assert.equal(malformed.status, 400);
        assert.equal(typeof malformed.body.message, 'string');

        const unknown = await request('GET', '/does-not-exist');
        assert.equal(unknown.status, 404);
        assert.equal(typeof unknown.body.message, 'string');
    });
});
