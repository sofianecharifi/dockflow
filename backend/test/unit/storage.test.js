const assert = require('node:assert/strict');
const { test } = require('node:test');
const docker = require('../../src/lib/docker');
const storage = require('../../src/modules/storage/storage.service');

test('build cache counts only what a cleanup can free', async (t) => {
    const calls = [];
    t.mock.method(docker, 'request', async (method, path, options) => {
        calls.push([method, path, options?.query]);
        if (path === '/system/df') {
            return {
                LayersSize: 1000,
                Images: [],
                Containers: [],
                Volumes: [],
                BuildCache: [
                    // An image layer BuildKit also lists: already counted with the images.
                    { Size: 700, Shared: true, InUse: false },
                    { Size: 50, Shared: false, InUse: true },
                    { Size: 30, Shared: false, InUse: false },
                ],
            };
        }
        if (path === '/containers/json') return [];
        if (path === '/build/prune') return { SpaceReclaimed: 30 };
        throw new Error(`unexpected ${method} ${path}`);
    });

    const overview = await storage.overview();
    assert.equal(overview.totals.buildCache, 30);

    assert.deepEqual(await storage.pruneBuildCache(), { reclaimed: 30 });
    assert.deepEqual(calls.at(-1), ['POST', '/build/prune', { all: 1 }]);
});

test('backup folders must be absolute and outside the system', () => {
    assert.equal(storage.assertBackupDir('/var/backups/dockflow/'), '/var/backups/dockflow');
    assert.equal(storage.assertBackupDir('/srv//backups'), '/srv/backups');
    assert.equal(storage.assertBackupDir('/library'), '/library');
    for (const dir of [
        undefined,
        '',
        'backups',
        '/',
        '//',
        '/srv/../etc',
        '/srv/./x',
        '/srv/a\0b',
        '/srv/a:b',
        '/etc',
        '/etc/cron.d',
        '/proc',
        '/sys/x',
        '/dev',
        '/boot',
        '/usr/local',
        '/bin',
        '/sbin',
        '/lib',
        '/lib64',
        '/var/lib/docker/volumes',
    ]) {
        assert.throws(() => storage.assertBackupDir(dir), { status: 400 }, String(dir));
    }
});

test('backup files are named after the volume and the time', () => {
    const date = new Date(2026, 0, 5, 9, 3, 7);
    assert.equal(storage.backupFileName('data', date), 'data-20260105-090307.tar.gz');
});
