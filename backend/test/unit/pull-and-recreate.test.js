const assert = require('node:assert/strict');
const os = require('node:os');
const { test } = require('node:test');
const timers = require('node:timers/promises');
const docker = require('../../src/lib/docker');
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

/** Names each Docker API call after the step it performs, for readable assertions. */
function stepName(method, path) {
    const target = path.includes(OLD_ID) || path.startsWith('/containers/web') ? 'old' : 'new';
    if (method === 'POST' && path === '/containers/create') return 'create';
    if (method === 'POST' && path.endsWith('/connect')) return 'connect';
    if (method === 'DELETE') return `${target}.remove`;
    return `${target}.${path.split('/').pop()}`;
}

/**
 * Replaces the Docker client with a fake that records every call. `fail` names the step that
 * throws, to exercise the rollback; `started` is what the new container looks like once started.
 */
function fakeDocker(
    t,
    { info = inspectInfo(), image = { Config: {} }, started = info, fail } = {},
) {
    const calls = [];
    t.mock.method(timers, 'setTimeout', async () => {});
    t.mock.method(os, 'hostname', () => 'dockflow-host');
    t.mock.method(docker, 'pull', async (image) => {
        calls.push({ step: 'pull', image });
    });
    t.mock.method(docker, 'request', async (method, path, options = {}) => {
        if (method === 'GET') {
            if (path.startsWith('/images/')) return image;
            return path.includes(NEW_ID) ? started : info;
        }
        const step = stepName(method, path);
        calls.push({ step, path, ...options });
        if (step === fail) {
            throw new Error(`${step} failed`);
        }
        return step === 'create' ? { Id: NEW_ID } : null;
    });

    // Rename targets carry a timestamp; tests only care that the old name is freed.
    const steps = () =>
        calls.map(({ step, query }) =>
            step === 'old.rename' ? [step, query.name.split('-old-')[0]] : [step],
        );
    return { steps, calls };
}

test('pullAndRecreate', async (t) => {
    await t.test('recreates the container with the same config and every network', async (t) => {
        const { steps } = fakeDocker(t);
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

        const create = docker.request.mock.calls.find(
            (c) => c.arguments[1] === '/containers/create',
        );
        const { query, body } = create.arguments[2];
        assert.equal(query.name, 'web');
        assert.equal(body.Image, 'nginx:latest');
        assert.deepEqual(body.HostConfig, {
            RestartPolicy: { Name: 'always' },
            Mounts: [],
            Binds: [],
        });
        // The old short id alias would point at a container that no longer exists.
        assert.deepEqual(Object.keys(body.NetworkingConfig.EndpointsConfig), ['front']);
        assert.deepEqual(body.NetworkingConfig.EndpointsConfig.front.Aliases, ['web']);

        const connect = docker.request.mock.calls.find((c) => c.arguments[1].endsWith('/connect'));
        assert.equal(connect.arguments[1], '/networks/back/connect');
        assert.equal(connect.arguments[2].body.Container, NEW_ID);
    });

    await t.test('leaves out what the container inherited from its old image', async (t) => {
        fakeDocker(t, {
            info: inspectInfo({
                Image: 'sha256:old',
                Config: {
                    Image: 'nginx:latest',
                    Hostname: OLD_ID.slice(0, 12),
                    Env: ['PATH=/old/bin', 'MY_SETTING=1'],
                    Cmd: ['nginx', '-g', 'daemon off;'],
                    Labels: {
                        'org.opencontainers.image.version': '1',
                        'com.docker.compose.project': 'site',
                    },
                },
            }),
            image: {
                Config: {
                    Env: ['PATH=/old/bin'],
                    Cmd: ['nginx', '-g', 'daemon off;'],
                    Labels: { 'org.opencontainers.image.version': '1' },
                },
            },
        });
        await pullAndRecreate('web');

        const create = docker.request.mock.calls.find(
            (c) => c.arguments[1] === '/containers/create',
        );
        const { body } = create.arguments[2];
        assert.deepEqual(body.Env, ['MY_SETTING=1']);
        assert.deepEqual(body.Labels, { 'com.docker.compose.project': 'site' });
        assert.equal(body.Cmd, undefined);
        assert.equal(body.Hostname, undefined);
        assert.equal(body.Image, 'nginx:latest');
    });

    await t.test('keeps the data of anonymous volumes', async (t) => {
        const bind = { Type: 'bind', Source: '/srv', Target: '/srv' };
        fakeDocker(t, {
            info: inspectInfo({
                HostConfig: {
                    Binds: ['named:/named:rw'],
                    Mounts: [bind, { Type: 'volume', Target: '/cache' }],
                },
                Mounts: [
                    { Type: 'volume', Name: 'named', Destination: '/named', RW: true },
                    { Type: 'bind', Source: '/srv', Destination: '/srv', RW: true },
                    { Type: 'volume', Name: 'anon1', Destination: '/data', RW: true },
                    { Type: 'volume', Name: 'anon2', Destination: '/cache', RW: false },
                ],
            }),
        });
        await pullAndRecreate('web');

        const create = docker.request.mock.calls.find(
            (c) => c.arguments[1] === '/containers/create',
        );
        assert.deepEqual(create.arguments[2].body.HostConfig, {
            Mounts: [bind],
            Binds: ['named:/named:rw', 'anon1:/data', 'anon2:/cache:ro'],
        });
    });

    await t.test('refuses a container Docker deletes when it stops', async (t) => {
        const { steps } = fakeDocker(t, {
            info: inspectInfo({ HostConfig: { AutoRemove: true } }),
        });
        await assert.rejects(pullAndRecreate('web'), { status: 409 });
        assert.deepEqual(steps(), []);
    });

    await t.test('rolls back to the old container when the new one fails to start', async (t) => {
        const { steps } = fakeDocker(t, { fail: 'new.start' });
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

    for (const [title, started] of [
        ['exits on an error', { State: { Running: false, ExitCode: 1 }, RestartCount: 0 }],
        ['restarts in a loop', { State: { Running: true, ExitCode: 0 }, RestartCount: 2 }],
    ]) {
        await t.test(`rolls back when the new container ${title}`, async (t) => {
            const { steps } = fakeDocker(t, { started });
            await assert.rejects(pullAndRecreate('web'), { status: 409 });
            assert.deepEqual(steps().slice(-4), [
                ['new.start'],
                ['new.remove'],
                ['old.rename', 'web'],
                ['old.start'],
            ]);
        });
    }

    await t.test('accepts a one-shot container that finished without error', async (t) => {
        const { steps } = fakeDocker(t, {
            started: { State: { Running: false, ExitCode: 0 }, RestartCount: 0 },
        });
        await pullAndRecreate('web');
        assert.deepEqual(steps().at(-1), ['old.remove']);
    });

    await t.test('rolls back when the new container cannot be created', async (t) => {
        const { steps } = fakeDocker(t, { fail: 'create' });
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
        const { steps } = fakeDocker(t, {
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
        const { steps } = fakeDocker(t, {
            info: inspectInfo({ Config: { Image: `sha256:${'a'.repeat(64)}` } }),
        });
        await assert.rejects(pullAndRecreate('web'), { status: 409 });
        assert.deepEqual(steps(), []);
    });

    await t.test('refuses to recreate the container DockFlow runs in', async (t) => {
        const { steps } = fakeDocker(t);
        os.hostname.mock.mockImplementation(() => OLD_ID.slice(0, 12));
        await assert.rejects(pullAndRecreate('web'), { status: 409 });
        assert.deepEqual(steps(), []);
    });
});
