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
