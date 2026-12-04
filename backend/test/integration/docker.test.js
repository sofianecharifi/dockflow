// Runs against the real Docker daemon. Skipped when none is reachable.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { io } = require('socket.io-client');
const docker = require('../../src/lib/docker');
const { startServer, setupAndLogin } = require('../helpers');

const IMAGE = 'busybox:1.37';
const NAME = `dockflow-test-${process.pid}`;
const NETWORKS = [`${NAME}-front`, `${NAME}-back`];

async function dockerAvailable() {
    try {
        await docker.request('GET', '/_ping');
        return true;
    } catch {
        return false;
    }
}

const listTestContainers = () =>
    docker.request('GET', '/containers/json', { query: { all: 1, filters: { name: [NAME] } } });

async function createTestContainer() {
    for (const name of NETWORKS) {
        await docker.request('POST', '/networks/create', { body: { Name: name } });
    }
    const { Id } = await docker.request('POST', '/containers/create', {
        query: { name: NAME },
        body: {
            Image: IMAGE,
            Cmd: ['sh', '-c', 'echo hello-stdout; echo hello-stderr >&2; sleep 300'],
            // sleep ignores SIGTERM as PID 1: without this every stop would wait 10 seconds.
            StopTimeout: 1,
            HostConfig: { NetworkMode: NETWORKS[0] },
        },
    });
    await docker.request('POST', `/networks/${NETWORKS[1]}/connect`, { body: { Container: Id } });
    await docker.request('POST', `/containers/${Id}/start`);
}

async function cleanUp() {
    for (const { Id } of await listTestContainers()) {
        await docker.request('DELETE', `/containers/${Id}`, { query: { force: 1 } });
    }
    for (const name of NETWORKS) {
        await docker.request('DELETE', `/networks/${name}`).catch(() => {});
    }
}

function inspect(name) {
    return docker.request('GET', `/containers/${name}/json`);
}

// The timeout turns a hung Docker call into a failure instead of a stuck CI job.
test('containers against a real Docker daemon', { timeout: 120_000 }, async (t) => {
    if (!(await dockerAvailable())) {
        // CI sets REQUIRE_DOCKER so these tests can never be skipped there without failing.
        assert.ok(!process.env.REQUIRE_DOCKER, 'REQUIRE_DOCKER is set but Docker is not reachable');
        t.skip('Docker is not reachable');
        return;
    }
    // Pulling only when missing spares Docker Hub's rate limit on repeated local runs.
    await docker.request('GET', `/images/${IMAGE}/json`).catch(() => docker.pull(IMAGE));
    await cleanUp();
    t.after(cleanUp);
    await createTestContainer();

    const request = await startServer();
    const { token } = await setupAndLogin(request);
    const action = (method, path) => request(method, `/containers${path}`, { token });

    await t.test('list the container', async () => {
        const res = await action('GET', '');
        const container = res.body.find((c) => c.name === NAME);
        assert.equal(container.state, 'running');
        assert.equal(container.image, IMAGE);
    });

    await t.test('report a 409 when starting a running container', async () => {
        const res = await action('POST', `/${NAME}/start`);
        assert.equal(res.status, 409);
        assert.equal(res.body.message, 'Le conteneur est déjà démarré.');
    });

    await t.test('refuse to delete a running container', async () => {
        assert.equal((await action('DELETE', `/${NAME}`)).status, 409);
    });

    await t.test('download stdout and stderr logs', async () => {
        const res = await action('GET', `/${NAME}/logs/download`);
        assert.equal(res.status, 200);
        assert.match(res.body, /hello-stdout/);
        assert.match(res.body, /hello-stderr/);
    });

    await t.test('stream logs over the WebSocket', async () => {
        const socket = io(request.origin, { auth: { token }, transports: ['websocket'] });
        t.after(() => socket.close());
        await once(socket, 'connect');

        // A permanent listener: several log events can arrive in one packet, and a listener
        // re-registered between them with once() would miss the later ones.
        const log = await new Promise((resolve) => {
            socket.on('container-logs', (entry) => {
                if (entry.text.includes('hello-stdout')) resolve(entry);
            });
            socket.emit('request-logs', NAME);
        });
        assert.equal(log.type, 'stdout');
    });

    await t.test('pull and recreate keeps the name, config and every network', async () => {
        const before = await inspect(NAME);
        const res = await action('POST', `/${NAME}/pull`);
        assert.equal(res.status, 200, res.body.message);

        const after = await inspect(NAME);
        assert.notEqual(after.Id, before.Id);
        assert.equal(after.State.Running, true);
        assert.deepEqual(after.Config.Cmd, before.Config.Cmd);
        assert.deepEqual(Object.keys(after.NetworkSettings.Networks).sort(), [...NETWORKS].sort());
        // The old container is removed, not left behind under its temporary name.
        assert.equal((await listTestContainers()).length, 1);
    });

    await t.test('push a state change at once, without waiting for the stats tick', async () => {
        const socket = io(request.origin, { auth: { token }, transports: ['websocket'] });
        t.after(() => socket.close());
        await once(socket, 'containers-stats');

        const stopped = new Promise((resolve) => {
            socket.on('containers-stats', (list) => {
                if (list.find((c) => c.name === NAME)?.state === 'exited') resolve();
            });
        });
        const startedAt = Date.now();
        await docker.request('POST', `/containers/${NAME}/stop`, { query: { t: 0 } });
        await stopped;
        // The Docker event triggers a push; the 2 s tick alone would usually be slower.
        assert.ok(Date.now() - startedAt < 1500, `${Date.now() - startedAt} ms`);
        await docker.request('POST', `/containers/${NAME}/start`);
    });

    await t.test('stop, then report a 409 when stopping again', async () => {
        assert.equal((await action('POST', `/${NAME}/stop`)).status, 200);
        const res = await action('POST', `/${NAME}/stop`);
        assert.equal(res.status, 409);
        assert.equal(res.body.message, 'Le conteneur est déjà arrêté.');
    });

    await t.test('delete a stopped container, then report it missing', async () => {
        assert.equal((await action('DELETE', `/${NAME}`)).status, 200);
        const res = await action('POST', `/${NAME}/start`);
        assert.equal(res.status, 404);
        assert.equal(res.body.message, 'Conteneur introuvable.');
    });
});
