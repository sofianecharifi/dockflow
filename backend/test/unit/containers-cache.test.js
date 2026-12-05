const assert = require('node:assert/strict');
const { test } = require('node:test');
const docker = require('../../src/lib/docker');
const containers = require('../../src/modules/containers/containers.service');

const container = (name) => ({
    Id: `${name}-id`,
    Names: [`/${name}`],
    Image: 'busybox',
    State: 'exited',
    Status: 'Exited (0)',
});

test('a list read before a removal is not kept as fresh', async (t) => {
    // Docker's state: "victim" exists until the test removes it.
    let state = [container('web'), container('victim')];
    let onList = null;
    t.mock.method(docker, 'request', async (method, path, options) => {
        if (path === '/containers/json' && !options.query.size) {
            const answer = [...state];
            // The "destroy" event lands while this reload is in flight.
            await onList?.();
            return answer;
        }
        if (path === '/containers/json') return [];
        throw new Error(`unexpected ${method} ${path}`);
    });

    containers.invalidateCaches();
    onList = async () => {
        onList = null;
        state = [container('web')];
        containers.invalidateCaches();
    };
    // This read raced with the removal: it may still list the victim.
    await containers.listWithStats();

    const names = (await containers.listWithStats()).map((c) => c.name);
    assert.deepEqual(names, ['web']);
});
