const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { test } = require('node:test');

function cpu(user, idle) {
    return { model: 'Test CPU', times: { user, nice: 0, sys: 0, irq: 0, idle } };
}

test('getStats', async (t) => {
    // Two cores. The service samples them once when it loads, so the fakes go in first.
    let cores = [cpu(100, 100), cpu(100, 100)];
    t.mock.method(os, 'cpus', () => cores);
    t.mock.method(os, 'totalmem', () => 1000);
    t.mock.method(os, 'freemem', () => 250);
    t.mock.method(os, 'hostname', () => 'nas-salon');
    // 60 blocks used, 30 available, 10 reserved for root (counted as neither).
    t.mock.method(fs, 'statfsSync', () => ({ blocks: 100, bfree: 40, bavail: 30, bsize: 10 }));
    const { getStats } = require('../../src/modules/system/system.service');

    await t.test('reports the busy share of CPU time since the previous call', () => {
        // Each core: 75 busy + 25 idle since the first sample.
        cores = [cpu(175, 125), cpu(175, 125)];
        assert.deepEqual(getStats(), {
            hostname: 'nas-salon',
            cpu: 75,
            cpuModel: 'Test CPU',
            ram: 75,
            usedRam: 750,
            totalRam: 1000,
            disk: 67,
            usedDisk: 600,
            totalDisk: 900,
        });
    });

    await t.test('measures only the interval since the previous call', () => {
        // 10 busy + 90 idle per core since the previous call.
        cores = [cpu(185, 215), cpu(185, 215)];
        assert.equal(getStats().cpu, 10);
    });

    await t.test('reports null when a metric cannot be read', () => {
        // No CPU time elapsed (same sample twice), and no RAM reported.
        os.totalmem.mock.mockImplementation(() => 0);
        assert.equal(getStats().cpu, null);
        assert.equal(getStats().ram, null);
        fs.statfsSync.mock.mockImplementation(() => {
            throw new Error('ENOSYS');
        });
        assert.equal(getStats().disk, null);
    });
});
