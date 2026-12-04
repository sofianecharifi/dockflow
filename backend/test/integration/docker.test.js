// Runs against the real Docker daemon. Skipped when none is reachable.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { io } = require('socket.io-client');
const docker = require('../../src/config/docker');
const { startServer, setupAndLogin } = require('../helpers');

const IMAGE = 'busybox:1.37';
const NAME = `dockflow-test-${process.pid}`;
const NETWORKS = [`${NAME}-front`, `${NAME}-back`];

async function dockerAvailable() {
    try {
        await docker.ping();
        return true;
    } catch {
        return false;
    }
}

async function pull(image) {
    const stream = await docker.pull(image);
    await new Promise((resolve, reject) =>
        docker.modem.followProgress(stream, (err) => (err ? reject(err) : resolve())),
    );
}

async function createTestContainer() {
    for (const name of NETWORKS) {
        await docker.createNetwork({ Name: name });
    }
    const container = await docker.createContainer({
        name: NAME,
        Image: IMAGE,
        Cmd: ['sh', '-c', 'echo hello-stdout; echo hello-stderr >&2; sleep 300'],
        // sleep ignores SIGTERM as PID 1: without this every stop would wait 10 seconds.
        StopTimeout: 1,
        HostConfig: { NetworkMode: NETWORKS[0] },
    });
    await docker.getNetwork(NETWORKS[1]).connect({ Container: container.id });
    await container.start();
}

async function cleanUp() {
    const containers = await docker.listContainers({ all: true, filters: { name: [NAME] } });
    for (const { Id } of containers) {
        await docker.getContainer(Id).remove({ force: true });
    }
    for (const name of NETWORKS) {
        await docker
            .getNetwork(name)
            .remove()
            .catch(() => {});
    }
}

async function inspect(name) {
    return docker.getContainer(name).inspect();
}

// The timeout turns a hung Docker call into a failure instead of a stuck CI job.
test('containers against a real Docker daemon', { timeout: 120_000 }, async (t) => {
    if (!(await dockerAvailable())) {
        // CI sets REQUIRE_DOCKER so these tests can never be skipped there without failing.
        assert.ok(!process.env.REQUIRE_DOCKER, 'REQUIRE_DOCKER is set but Docker is not reachable');
        t.skip('Docker is not reachable');
        return;
    }
    await pull(IMAGE);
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
        const leftovers = await docker.listContainers({ all: true, filters: { name: [NAME] } });
        assert.equal(leftovers.length, 1);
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
