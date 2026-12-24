// Runs against the real Docker daemon. Skipped when none is reachable.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: sleep } = require('node:timers/promises');
const { io } = require('socket.io-client');
const docker = require('../../src/lib/docker');
const updates = require('../../src/modules/containers/updates.service');
const { ADMIN, startServer, setupAndLogin } = require('../helpers');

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
            Env: ['DOCKFLOW_TEST_SECRET=must-not-leak'],
            ExposedPorts: { '80/tcp': {} },
            // An anonymous volume: its data must survive an update.
            Volumes: { '/data': {} },
            Labels: {
                'com.docker.compose.project': `${NAME}-project`,
                'com.docker.compose.service': 'web',
            },
            // An empty HostPort lets Docker pick a free one.
            HostConfig: {
                NetworkMode: NETWORKS[0],
                PortBindings: { '80/tcp': [{ HostPort: '' }] },
            },
        },
    });
    await docker.request('POST', `/networks/${NETWORKS[1]}/connect`, { body: { Container: Id } });
    await docker.request('POST', `/containers/${Id}/start`);
}

async function cleanUp() {
    for (const { Id } of await listTestContainers()) {
        await docker.request('DELETE', `/containers/${Id}`, { query: { force: 1, v: 1 } });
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
        assert.equal(container.project, `${NAME}-project`);
        assert.equal(container.service, 'web');
        // Published on both address families by Docker, listed once.
        assert.equal(container.ports.length, 1);
        assert.equal(container.ports[0].private, 80);
        assert.ok(container.ports[0].public > 0);
    });

    await t.test('describe the container without environment values', async () => {
        const res = await action('GET', `/${NAME}`);
        assert.equal(res.status, 200);
        assert.equal(res.body.name, NAME);
        assert.deepEqual(res.body.networks.map((n) => n.name).sort(), [...NETWORKS].sort());
        assert.equal(res.body.ports[0].private, 80);
        assert.ok(res.body.env.includes('DOCKFLOW_TEST_SECRET'));
        assert.doesNotMatch(JSON.stringify(res.body), /must-not-leak/);
        assert.equal((await action('GET', '/does-not-exist')).status, 404);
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

    await t.test('open a shell in the container over the WebSocket', async () => {
        const socket = io(request.origin, { auth: { token }, transports: ['websocket'] });
        t.after(() => socket.close());
        await once(socket, 'connect');

        let output = '';
        socket.on('terminal-output', (text) => {
            output += text;
        });
        // Without a fresh password confirmation, the terminal stays closed.
        socket.emit('terminal-open', { id: NAME, cols: 100, rows: 30 });
        const [refused] = await once(socket, 'terminal-exit');
        assert.equal(refused.code, 'elevation-required');

        const elevation = (
            await request('POST', '/auth/elevate', { token, body: { password: ADMIN.password } })
        ).body.token;
        socket.emit('terminal-open', { id: NAME, cols: 100, rows: 30, elevation });
        await once(socket, 'terminal-ready');
        socket.emit('terminal-input', 'echo $((6 * 7)); stty size\n');
        while (!/42/.test(output) || !/30 100/.test(output)) {
            await once(socket, 'terminal-output');
        }
        socket.emit('terminal-input', 'exit\n');
        await once(socket, 'terminal-exit');

        // A terminal closed on a running program leaves nothing behind in the container.
        const running = async () =>
            (await docker.request('GET', `/containers/${NAME}/top`)).Processes.flat().join('\n');
        socket.emit('terminal-open', { id: NAME, cols: 100, rows: 30, elevation });
        await once(socket, 'terminal-ready');
        socket.emit('terminal-input', 'sleep 4242\n');
        while (!(await running()).includes('sleep 4242')) await sleep(50);
        socket.emit('terminal-close');
        while (/sleep 4242|^sh$/m.test(await running())) await sleep(50);
    });

    await t.test('refuse a shell in a missing container', async () => {
        const socket = io(request.origin, { auth: { token }, transports: ['websocket'] });
        t.after(() => socket.close());
        await once(socket, 'connect');
        const elevation = (
            await request('POST', '/auth/elevate', { token, body: { password: ADMIN.password } })
        ).body.token;
        socket.emit('terminal-open', { id: `${NAME}-missing`, elevation });
        const [exit] = await once(socket, 'terminal-exit');
        assert.equal(exit.message, 'Conteneur introuvable.');
    });

    await t.test('tell whether the image is the one published on the registry', async () => {
        const result = await updates.checkImage(IMAGE);
        assert.equal(result.outdated, false);
        await updates.checkAll();
        const res = await action('GET', '');
        assert.equal(res.body.find((c) => c.name === NAME).updateAvailable, false);
    });

    await t.test('list images and volumes with what uses them', async () => {
        const res = await request('GET', '/storage', { token });
        assert.equal(res.status, 200);
        const image = res.body.images.find((i) => i.tags.includes(IMAGE));
        assert.ok(image.containers >= 1);
        assert.ok(res.body.disk.total > 0);
        // An image in use cannot be removed.
        const removal = await request('DELETE', `/storage/images/${encodeURIComponent(image.id)}`, {
            token,
        });
        assert.equal(removal.status, 409);
    });

    await t.test('pull and recreate keeps the name, config and every network', async () => {
        const before = await inspect(NAME);
        const res = await action('POST', `/${NAME}/pull`);
        assert.equal(res.status, 200, res.body.message);

        const after = await inspect(NAME);
        assert.notEqual(after.Id, before.Id);
        assert.equal(after.State.Running, true);
        assert.deepEqual(after.Config.Cmd, before.Config.Cmd);
        assert.equal(after.Mounts[0].Name, before.Mounts[0].Name);
        assert.deepEqual(Object.keys(after.NetworkSettings.Networks).sort(), [...NETWORKS].sort());
        // The old container is removed, not left behind under its temporary name.
        assert.equal((await listTestContainers()).length, 1);
    });

    await t.test('stop and start a whole Compose project', async () => {
        const project = (verb) => action('POST', `/projects/${NAME}-project/${verb}`);
        const stopped = await project('stop');
        assert.equal(stopped.status, 200, stopped.body.message);
        assert.deepEqual(
            stopped.body.results.map(({ name, ok }) => [name, ok]),
            [[NAME, true]],
        );
        assert.equal((await inspect(NAME)).State.Running, false);

        const started = await project('start');
        assert.equal(started.body.results.length, 1);
        assert.equal((await inspect(NAME)).State.Running, true);

        const missing = await action('POST', `/projects/${NAME}-nothing/start`);
        assert.equal(missing.status, 404);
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
        const journal = await request('GET', '/activity', { token });
        assert.equal(journal.body[0].action, 'container.stop');
        assert.equal(journal.body[0].target, NAME);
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

test('back up a volume to a host folder', { timeout: 120_000 }, async (t) => {
    if (!(await dockerAvailable())) {
        assert.ok(!process.env.REQUIRE_DOCKER, 'REQUIRE_DOCKER is set but Docker is not reachable');
        t.skip('Docker is not reachable');
        return;
    }
    const volume = `${NAME}-volume`;
    // Docker creates the missing subfolder, as it would on a real host.
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dockflow-backup-')), 'out');
    await docker.request('GET', `/images/${IMAGE}/json`).catch(() => docker.pull(IMAGE));
    await docker.request('POST', '/volumes/create', { body: { Name: volume } });
    t.after(async () => {
        await docker.request('DELETE', `/volumes/${volume}`).catch(() => {});
        // The archive belongs to root (written in a container): remove it from a container too.
        const { Id: cleaner } = await docker.request('POST', '/containers/create', {
            body: {
                Image: IMAGE,
                Cmd: ['rm', '-rf', '/tmp-dir/out'],
                HostConfig: { Binds: [`${path.dirname(dir)}:/tmp-dir`] },
            },
        });
        await docker.request('POST', `/containers/${cleaner}/start`);
        await docker.request('POST', `/containers/${cleaner}/wait`);
        await docker.request('DELETE', `/containers/${cleaner}`);
        fs.rmSync(path.dirname(dir), { recursive: true, force: true });
    });
    const { Id } = await docker.request('POST', '/containers/create', {
        body: {
            Image: IMAGE,
            Cmd: ['sh', '-c', 'echo hello > /data/hello.txt'],
            HostConfig: { Binds: [`${volume}:/data`] },
        },
    });
    await docker.request('POST', `/containers/${Id}/start`);
    await docker.request('POST', `/containers/${Id}/wait`);
    await docker.request('DELETE', `/containers/${Id}`);

    const request = await startServer();
    const { token } = await setupAndLogin(request);
    const res = await request('POST', `/storage/volumes/${volume}/backup`, {
        token,
        body: { path: dir },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.file, new RegExp(`^${dir}/${volume}-\\d{8}-\\d{6}\\.tar\\.gz$`));
    assert.equal(res.body.size, fs.statSync(res.body.file).size);
    assert.match(execFileSync('tar', ['tzf', res.body.file], { encoding: 'utf8' }), /hello\.txt/);

    const journal = await request('GET', '/activity', { token });
    assert.equal(journal.body[0].action, 'volume.backup');
    assert.equal(journal.body[0].target, `${volume} vers ${res.body.file}`);
    assert.equal((await request('GET', '/storage', { token })).body.backupDir, dir);

    // The browser sees the folder and its archive, but neither plain files nor links.
    fs.symlinkSync('/etc', path.join(path.dirname(dir), 'link'));
    fs.writeFileSync(path.join(path.dirname(dir), 'notes.txt'), 'x');
    const parent = await request(
        'GET',
        `/storage/browse?path=${encodeURIComponent(path.dirname(dir))}`,
        { token },
    );
    assert.equal(parent.status, 200, JSON.stringify(parent.body));
    assert.deepEqual(parent.body.folders, [{ name: 'out', forbidden: false }]);
    assert.deepEqual(parent.body.backups, []);
    const inside = await request('GET', `/storage/browse?path=${encodeURIComponent(dir)}`, {
        token,
    });
    assert.deepEqual(
        inside.body.backups.map((b) => b.name),
        [path.basename(res.body.file)],
    );
    assert.equal(inside.body.backups[0].size, res.body.size);
    assert.equal(inside.body.parent, path.dirname(dir));
    const absent = await request(
        'GET',
        `/storage/browse?path=${encodeURIComponent(`${dir}/nope`)}`,
        { token },
    );
    assert.equal(absent.body.exists, false);
    assert.equal((await request('GET', '/storage/browse?path=/proc', { token })).status, 400);

    const missing = await request('POST', '/storage/volumes/no-such-volume/backup', {
        token,
        body: { path: dir },
    });
    assert.equal(missing.status, 404);
});
