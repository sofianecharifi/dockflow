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

test('a folder listing keeps folders and backup archives, system folders marked', () => {
    const output = [
        'directory|4096|1765000000|zeta',
        'directory|4096|1765000000|Alpha',
        'directory|4096|1765000000|.hidden',
        'regular file|2048|1765000000|old.tar.gz',
        'regular file|4096|1765100000|new.tgz',
        'regular file|10|1765000000|notes.txt',
        'directory|4096|1765000000|a|pipe',
        '',
    ].join('\r\n');
    const { folders, backups } = storage.parseListing(output, '/var');
    assert.deepEqual(
        folders.map((f) => f.name),
        ['a|pipe', 'Alpha', 'zeta', '.hidden'],
    );
    assert.deepEqual(
        backups.map((b) => [b.name, b.size, b.modified]),
        [
            ['new.tgz', 4096, 1765100000000],
            ['old.tar.gz', 2048, 1765000000000],
        ],
    );
    assert.equal(storage.parseListing('directory|1|1|lib\n', '').folders[0].forbidden, true);
    assert.equal(storage.parseListing('directory|1|1|lib\n', '/home').folders[0].forbidden, false);
});

test('browsing refuses system folders and relative paths before running anything', async (t) => {
    const request = t.mock.method(docker, 'request', async () => ({}));
    await assert.rejects(storage.browse('/proc'), { status: 400 });
    await assert.rejects(storage.browse('var'), { status: 400 });
    await assert.rejects(storage.browse('/a/../etc'), { status: 400 });
    assert.equal(request.mock.callCount(), 0);
});
