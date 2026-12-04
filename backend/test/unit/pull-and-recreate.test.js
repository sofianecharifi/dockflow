const assert = require('node:assert/strict');
const os = require('node:os');
const { test } = require('node:test');
const docker = require('../../src/config/docker');
const { pullAndRecreate } = require('../../src/modules/containers/containers.service');

const OLD_ID = 'f'.repeat(64);
const NEW_ID = 'e'.repeat(64);

function inspectInfo(overrides = {}) {
    return {
        Id: OLD_ID,
        Name: '/web',
        State: { Running: true },
        Config: { Image: 'nginx:latest', Env: ['A=1'] },
        HostConfig: { RestartPolicy: { Name: 'always' } },
        NetworkSettings: {
            Networks: {
                front: { Aliases: ['web', OLD_ID.slice(0, 12)], IPAMConfig: null, Links: null },
                back: { Aliases: ['api'], IPAMConfig: null, Links: null },
            },
        },
        ...overrides,
    };
}

/**
 * Replaces the Docker client methods used by pullAndRecreate with fakes that record every call.
 * `fail` names the step that throws, to exercise the rollback.
 */
function fakeDocker(t, { info = inspectInfo(), fail } = {}) {
    const calls = [];
    const step = async (name, ...args) => {
        calls.push([name, ...args]);
        if (name === fail) {
            throw new Error(`${name} failed`);
        }
    };

    const oldContainer = {
        inspect: async () => info,
        stop: () => step('old.stop'),
        start: () => step('old.start'),
        rename: (opts) => step('old.rename', opts.name),
        remove: () => step('old.remove'),
    };
    const newContainer = {
        id: NEW_ID,
        start: () => step('new.start'),
        remove: (opts) => step('new.remove', opts),
    };

    t.mock.method(os, 'hostname', () => 'dockflow-host');
    t.mock.method(docker, 'getContainer', () => oldContainer);
    t.mock.method(docker, 'pull', (image, cb) => {
        calls.push(['pull', image]);
        cb(null, 'progress-stream');
    });
    t.mock.method(docker.modem, 'followProgress', (stream, done) => done(null));
    t.mock.method(docker, 'createContainer', async (opts) => {
        await step('create', opts);
        return newContainer;
    });
    t.mock.method(docker, 'getNetwork', (name) => ({
        connect: (opts) => step('connect', name, opts),
    }));

    // Rename targets carry a timestamp; tests only care that the old name is freed.
    return () =>
        calls.map(([name, arg]) =>
            name === 'old.rename' ? [name, arg.split('-old-')[0]] : [name],
        );
}

test('pullAndRecreate', async (t) => {
    await t.test('recreates the container with the same config and every network', async (t) => {
        const steps = fakeDocker(t);
        await pullAndRecreate('web');

        assert.deepEqual(steps(), [
            ['pull'],
            ['old.stop'],
            ['old.rename', 'web'],
            ['create'],
            ['connect'],
            ['new.start'],
            ['old.remove'],
        ]);

        const [created] = docker.createContainer.mock.calls[0].arguments;
        assert.equal(created.name, 'web');
        assert.equal(created.Image, 'nginx:latest');
        assert.deepEqual(created.HostConfig, { RestartPolicy: { Name: 'always' } });
        // The old short id alias would point at a container that no longer exists.
        assert.deepEqual(Object.keys(created.NetworkingConfig.EndpointsConfig), ['front']);
        assert.deepEqual(created.NetworkingConfig.EndpointsConfig.front.Aliases, ['web']);

        const connect = docker.getNetwork.mock.calls[0].arguments[0];
        assert.equal(connect, 'back');
    });

    await t.test('rolls back to the old container when the new one fails to start', async (t) => {
        const steps = fakeDocker(t, { fail: 'new.start' });
        await assert.rejects(pullAndRecreate('web'), /new.start failed/);

        assert.deepEqual(steps(), [
            ['pull'],
            ['old.stop'],
            ['old.rename', 'web'],
            ['create'],
            ['connect'],
            ['new.start'],
            ['new.remove'],
            ['old.rename', 'web'],
            ['old.start'],
        ]);
    });

    await t.test('rolls back when the new container cannot be created', async (t) => {
        const steps = fakeDocker(t, { fail: 'create' });
        await assert.rejects(pullAndRecreate('web'), /create failed/);

        assert.deepEqual(steps(), [
            ['pull'],
            ['old.stop'],
            ['old.rename', 'web'],
            ['create'],
            ['old.rename', 'web'],
            ['old.start'],
        ]);
    });

    await t.test('leaves a stopped container stopped after a rollback', async (t) => {
        const steps = fakeDocker(t, {
            info: inspectInfo({ State: { Running: false } }),
            fail: 'connect',
        });
        await assert.rejects(pullAndRecreate('web'), /connect failed/);

        assert.deepEqual(steps(), [
            ['pull'],
            ['old.rename', 'web'],
            ['create'],
            ['connect'],
            ['new.remove'],
            ['old.rename', 'web'],
        ]);
    });

    await t.test('refuses a container without a named image', async (t) => {
        const steps = fakeDocker(t, {
            info: inspectInfo({ Config: { Image: `sha256:${'a'.repeat(64)}` } }),
        });
        await assert.rejects(pullAndRecreate('web'), { status: 409 });
        assert.deepEqual(steps(), []);
    });

    await t.test('refuses to recreate the container DockFlow runs in', async (t) => {
        const steps = fakeDocker(t);
        os.hostname.mock.mockImplementation(() => OLD_ID.slice(0, 12));
        await assert.rejects(pullAndRecreate('web'), { status: 409 });
        assert.deepEqual(steps(), []);
    });
});
