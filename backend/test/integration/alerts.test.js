const assert = require('node:assert/strict');
const { test } = require('node:test');
const { startServer, setupAndLogin } = require('../helpers');

const URL = 'https://discord.com/api/webhooks/123456/abc-DEF_789';
const SETTINGS = {
    enabled: true,
    webhookUrl: URL,
    events: { crash: true, restartLoop: false, unhealthy: true, resources: true, update: false },
    cpu: 85,
    ram: 80,
    minutes: 10,
};

// No Docker call: these only read and write the settings, and Discord is faked.
test('alert settings routes', async (t) => {
    const request = await startServer();
    const admin = await setupAndLogin(request);
    const member = { email: 'm@example.com', username: 'membre', password: 'member-pass' };
    await request('POST', '/users', { token: admin.token, body: { ...member, role: 'user' } });
    const memberToken = (await request('POST', '/auth/login', { body: member })).body.token;

    await t.test('start disabled', async () => {
        const res = await request('GET', '/alerts', { token: admin.token });
        assert.equal(res.status, 200);
        assert.equal(res.body.enabled, false);
        assert.equal(res.body.webhookSet, false);
    });

    await t.test('reserve changes and tests to admins', async () => {
        const put = await request('PUT', '/alerts', { token: memberToken, body: SETTINGS });
        assert.equal(put.status, 403);
        const sent = await request('POST', '/alerts/test', { token: memberToken });
        assert.equal(sent.status, 403);
        assert.equal((await request('GET', '/alerts')).status, 401);
    });

    await t.test('reject a webhook that is not Discord, and bad thresholds', async () => {
        for (const body of [
            { ...SETTINGS, webhookUrl: 'https://example.com/api/webhooks/1/x' },
            { ...SETTINGS, webhookUrl: '' },
            { ...SETTINGS, cpu: 0 },
            { ...SETTINGS, minutes: 'cinq' },
        ]) {
            const res = await request('PUT', '/alerts', { token: admin.token, body });
            assert.equal(res.status, 400, JSON.stringify(body));
        }
    });

    await t.test('save, and journal the change', async () => {
        const res = await request('PUT', '/alerts', { token: admin.token, body: SETTINGS });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { ...SETTINGS, webhookSet: true });
        const [entry] = (await request('GET', '/activity', { token: admin.token })).body;
        assert.equal(entry.action, 'alerts.update');
    });

    await t.test('never show the webhook to a read-only account', async () => {
        const res = await request('GET', '/alerts', { token: memberToken });
        assert.equal(res.body.webhookUrl, '');
        assert.equal(res.body.webhookSet, true);
        assert.equal(res.body.cpu, 85);
    });

    await t.test('send a test message to the saved webhook', async () => {
        const realFetch = globalThis.fetch;
        let posted = null;
        t.mock.method(globalThis, 'fetch', async (url, init) => {
            if (String(url) !== URL) return realFetch(url, init);
            posted = JSON.parse(init.body);
            return new Response(null, { status: 204 });
        });
        const res = await request('POST', '/alerts/test', { token: admin.token });
        assert.equal(res.status, 200);
        assert.equal(posted.embeds[0].title, 'Message de test');

        globalThis.fetch.mock.mockImplementation(async (url, init) =>
            String(url) === URL ? new Response(null, { status: 404 }) : realFetch(url, init),
        );
        const failed = await request('POST', '/alerts/test', { token: admin.token });
        assert.equal(failed.status, 502);
    });
});
