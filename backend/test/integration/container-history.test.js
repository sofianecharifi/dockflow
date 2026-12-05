const assert = require('node:assert/strict');
const { test } = require('node:test');
const { startServer, setupAndLogin } = require('../helpers');

test('container history', async (t) => {
    const request = await startServer();
    const { token } = await setupAndLogin(request);
    // Required here, after the helpers pointed DB_PATH at an in-memory database.
    const db = require('../../src/config/database');
    const { cpuPercent } = require('../../src/modules/containers/metrics.service');

    await t.test('CPU is the share of the machine between two readings', () => {
        assert.equal(cpuPercent(null, { total: 10, system: 100 }), null);
        assert.equal(cpuPercent({ total: 10, system: 100 }, { total: 35, system: 200 }), 25);
        assert.equal(cpuPercent({ total: 10, system: 100 }, { total: 5, system: 200 }), null);
    });

    await t.test('returns each container on a shared time axis, with gaps as null', async () => {
        const now = Math.floor(Date.now() / 1000);
        const minute = now - (now % 60);
        const insert = db.prepare('INSERT INTO container_metrics VALUES (?, ?, ?, ?, ?)');
        insert.run('web', minute - 120, 10, 1000, 50);
        insert.run('web', minute - 60, 20, 2000, 50);
        insert.run('db', minute - 60, 5, 4000, 70);
        insert.run('web', now - 8 * 24 * 3600, 99, 99, 99); // older than any range

        const res = await request('GET', '/containers/history?range=1h', { token });
        assert.equal(res.status, 200);
        assert.equal(res.body.interval, 60);
        assert.deepEqual(res.body.ts, [minute - 120, minute - 60]);
        assert.deepEqual(
            res.body.series.map((s) => s.name),
            ['db', 'web'],
        );
        const [dbSeries, web] = res.body.series;
        assert.deepEqual(web.cpu, [10, 20]);
        assert.deepEqual(web.ram, [1000, 2000]);
        assert.deepEqual(dbSeries.cpu, [null, 5]);
    });

    await t.test('refuses an unknown range', async () => {
        const res = await request('GET', '/containers/history?range=2y', { token });
        assert.equal(res.status, 400);
    });
});
