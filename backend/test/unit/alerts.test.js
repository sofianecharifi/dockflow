const assert = require('node:assert/strict');
const os = require('node:os');
const { test } = require('node:test');
const db = require('../../src/config/database');
const alerts = require('../../src/modules/alerts/alerts.service');

const URL = 'https://discord.com/api/webhooks/123456/abc-DEF_789';

test('isWebhookUrl accepts Discord webhooks only', () => {
    for (const url of [
        URL,
        'https://discordapp.com/api/webhooks/1/x',
        'https://canary.discord.com/api/webhooks/1/x',
    ]) {
        assert.equal(alerts.isWebhookUrl(url), true, url);
    }
    for (const url of [
        '',
        'http://discord.com/api/webhooks/1/x',
        'https://discord.com.evil.io/api/webhooks/1/x',
        'https://evil.io/?https://discord.com/api/webhooks/1/x',
        'https://discord.com/api/webhooks/1/x/../../users',
        'https://discord.com/api/webhooks/abc/x',
        'https://user@discord.com/api/webhooks/1/x',
        null,
    ]) {
        assert.equal(alerts.isWebhookUrl(url), false, String(url));
    }
});

test('cooldownPassed lets one alert per key through per cooldown', () => {
    const last = new Map();
    assert.equal(alerts.cooldownPassed(last, 'crash:web', 0), true);
    assert.equal(alerts.cooldownPassed(last, 'crash:web', 9 * 60_000), false);
    assert.equal(alerts.cooldownPassed(last, 'crash:db', 9 * 60_000), true);
    assert.equal(alerts.cooldownPassed(last, 'crash:web', 10 * 60_000), true);
});

function event(action, name, exitCode) {
    return {
        Type: 'container',
        Action: action,
        Actor: { ID: 'x', Attributes: { name, exitCode } },
    };
}

test('createEventTracker', async (t) => {
    await t.test('reports a crash, not a requested stop', () => {
        const track = alerts.createEventTracker();
        assert.deepEqual(track(event('die', 'web', '1'), 0), [
            { type: 'crash', setting: 'crash', container: 'web', exitCode: '1' },
        ]);
        assert.deepEqual(track(event('kill', 'db'), 0), []);
        assert.deepEqual(track(event('die', 'db', '137'), 5000), []);
        // A clean exit is no crash.
        assert.deepEqual(track(event('die', 'job', '0'), 0), []);
    });

    await t.test('reports OOM kills and unhealthy containers', () => {
        const track = alerts.createEventTracker();
        assert.equal(track(event('oom', 'web'), 0)[0].type, 'oom');
        assert.equal(track(event('health_status: unhealthy', 'web'), 0)[0].type, 'unhealthy');
        assert.deepEqual(track(event('health_status: healthy', 'web'), 0), []);
    });

    await t.test('reports a restart loop at the third die within 5 minutes', () => {
        const track = alerts.createEventTracker();
        const loop = (now) => track(event('die', 'web', '0'), now).map((a) => a.type);
        assert.deepEqual(loop(0), []);
        assert.deepEqual(loop(60_000), []);
        assert.deepEqual(loop(120_000), ['restartLoop']);
        // Spread over more than 5 minutes: no loop.
        const slow = alerts.createEventTracker();
        for (const now of [0, 200_000, 400_000]) {
            assert.deepEqual(slow(event('die', 'web', '0'), now), []);
        }
    });
});

test('findBreaches reports usage above the threshold for the whole window', (t) => {
    t.mock.method(os, 'totalmem', () => 1000);
    t.mock.method(os, 'freemem', () => 0);
    const now = 1_000_000;
    const host = db.prepare('INSERT INTO host_metrics VALUES (?, ?, ?, ?)');
    const container = db.prepare('INSERT INTO container_metrics VALUES (?, ?, ?, ?, ?)');
    for (let i = 0; i < 5; i++) {
        const ts = now - i * 60;
        host.run(ts, 95, i === 2 ? 50 : 95, 10); // RAM dipped once: not sustained.
        container.run('busy', ts, 99.5, 950, 0); // 95 % of the host's memory.
        container.run('calm', ts, 5, 10, 0);
    }
    container.run('new', now, 100, 1000, 0); // One sample: not long enough.
    const settings = { cpu: 90, ram: 90, minutes: 5 };
    const keys = alerts.findBreaches(settings, now).map((b) => `${b.key}=${b.value}`);
    assert.deepEqual(keys.sort(), [':cpu=95', 'busy:cpu=100', 'busy:ram=95']);
});

test('post retries once after a Discord 429', async (t) => {
    const calls = [];
    const answers = [
        new Response(JSON.stringify({ retry_after: 0.01 }), { status: 429 }),
        new Response(null, { status: 204 }),
    ];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return answers.shift();
    });
    await alerts.post(URL, { content: 'x' });
    assert.equal(calls.length, 2);

    t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
    await assert.rejects(alerts.post(URL, { content: 'x' }), /404/);
});
