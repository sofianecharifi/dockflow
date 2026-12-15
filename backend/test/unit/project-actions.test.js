const assert = require('node:assert/strict');
const os = require('node:os');
const { test } = require('node:test');
const docker = require('../../src/lib/docker');
const { projectAction, startBatches } = require('../../src/modules/containers/containers.service');

/** A container as Docker lists it, in service `service` depending on `deps`. */
function listed(service, { state = 'running', deps = [], id = service } = {}) {
    return {
        Id: id,
        Names: [`/app-${service}-1`],
        State: state,
        Labels: {
            'com.docker.compose.project': 'app',
            'com.docker.compose.service': service,
            'com.docker.compose.depends_on': deps
                .map((d) => `${d}:service_started:false`)
                .join(','),
        },
    };
}

const names = (batches) => batches.map((batch) => batch.map((c) => c.Id).sort());

test('startBatches puts dependencies first', () => {
    const batches = startBatches([
        listed('web', { deps: ['api'] }),
        listed('api', { deps: ['db', 'cache'] }),
        listed('db'),
        listed('cache'),
        listed('worker', { deps: ['db', 'missing'] }),
    ]);
    assert.deepEqual(names(batches), [['cache', 'db'], ['api', 'worker'], ['web']]);
});

test('startBatches survives a dependency cycle', () => {
    const batches = startBatches([listed('a', { deps: ['b'] }), listed('b', { deps: ['a'] })]);
    assert.deepEqual(
        batches
            .flat()
            .map((c) => c.Id)
            .sort(),
        ['a', 'b'],
    );
});

function fakeProject(t, containers, { fail } = {}) {
    const calls = [];
    t.mock.method(os, 'hostname', () => 'dockflow-host');
    t.mock.method(docker, 'request', async (method, path, options) => {
        if (method === 'GET') {
            assert.deepEqual(options.query.filters, { label: ['com.docker.compose.project=app'] });
            return containers;
        }
        const [, , id, action] = path.split('/');
        calls.push(`${action} ${id}`);
        if (id === fail) throw new Error(`${id} failed`);
        return null;
    });
    return calls;
}

test('projectAction', async (t) => {
    const project = () => [
        listed('web', { deps: ['db'] }),
        listed('db'),
        listed('job', { state: 'exited', deps: ['db'] }),
    ];

    await t.test('stops in reverse start order, running containers only', async (t) => {
        const calls = fakeProject(t, project());
        const results = await projectAction('app', 'stop');
        assert.deepEqual(calls, ['stop web', 'stop db']);
        assert.ok(results.every((r) => r.ok));
    });

    await t.test('starts the stopped containers', async (t) => {
        const calls = fakeProject(t, project());
        await projectAction('app', 'start');
        assert.deepEqual(calls, ['start job']);
    });

    await t.test('reports each failure and goes on', async (t) => {
        fakeProject(t, project(), { fail: 'db' });
        const results = await projectAction('app', 'restart');
        assert.deepEqual(
            results.map(({ name, ok, message }) => [name, ok, message]),
            [
                ['app-db-1', false, 'db failed'],
                ['app-web-1', true, undefined],
            ],
        );
    });

    await t.test('never stops the container DockFlow runs in', async (t) => {
        const self = listed('dockflow', { id: `${'a'.repeat(12)}${'b'.repeat(52)}` });
        const calls = fakeProject(t, [self, listed('db')]);
        t.mock.method(os, 'hostname', () => 'a'.repeat(12));
        const results = await projectAction('app', 'stop');
        assert.deepEqual(calls, ['stop db']);
        assert.equal(results.find((r) => r.id === self.Id).ok, false);
    });

    await t.test('answers 404 for an unknown project', async (t) => {
        fakeProject(t, []);
        await assert.rejects(projectAction('app', 'start'), { status: 404 });
    });
});
