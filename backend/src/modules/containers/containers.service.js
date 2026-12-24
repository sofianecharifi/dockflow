const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const timers = require('node:timers/promises');
const docker = require('../../lib/docker');
const { HttpError } = require('../../lib/http-error');
const updates = require('./updates.service');

const path = (id, action = 'json') => `/containers/${encodeURIComponent(id)}/${action}`;

/**
 * Docker lists a published port once per address family (0.0.0.0 and ::). People care about
 * the port, not the family: one entry each, published ones first, in port order.
 */
function toPorts(ports = []) {
    const unique = new Map();
    for (const { PrivatePort, PublicPort, Type } of ports) {
        const key = `${PublicPort ?? ''}:${PrivatePort}/${Type}`;
        if (!unique.has(key)) {
            unique.set(key, { private: PrivatePort, public: PublicPort ?? null, type: Type });
        }
    }
    const order = (port) => [port.public === null ? 1 : 0, port.public ?? 0, port.private];
    return [...unique.values()].sort((a, b) => {
        const [x, y] = [order(a), order(b)];
        return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    });
}

function toSummary(container) {
    const labels = container.Labels ?? {};
    return {
        id: container.Id,
        name: container.Names[0]?.replace('/', ''),
        image: container.Image,
        state: container.State,
        status: container.Status,
        // Set by Docker Compose: containers of one project are shown together.
        project: labels['com.docker.compose.project'] ?? null,
        service: labels['com.docker.compose.service'] ?? null,
        updateAvailable: updates.updateAvailable(container),
        ports: toPorts(container.Ports),
    };
}

/**
 * What the container panel shows. Environment variables are listed by name only: their values
 * often hold passwords and tokens, and every account, read-only ones included, can open it.
 */
async function details(id) {
    const info = await withContainer(() => docker.request('GET', path(id)));
    const labels = info.Config.Labels ?? {};
    const ports = [];
    for (const [key, bindings] of Object.entries(info.NetworkSettings?.Ports ?? {})) {
        const [privatePort, type] = key.split('/');
        for (const binding of bindings ?? [{}]) {
            ports.push({
                PrivatePort: Number(privatePort),
                PublicPort: Number(binding.HostPort) || undefined,
                Type: type,
            });
        }
    }
    return {
        id: info.Id,
        name: info.Name.replace(/^\//, ''),
        image: info.Config.Image,
        imageId: info.Image,
        state: info.State.Status,
        exitCode: info.State.ExitCode,
        startedAt: info.State.StartedAt,
        finishedAt: info.State.FinishedAt,
        createdAt: info.Created,
        restartCount: info.RestartCount,
        restartPolicy: info.HostConfig?.RestartPolicy?.Name || 'no',
        health: info.State.Health?.Status ?? null,
        command: [...(info.Config.Entrypoint ?? []), ...(info.Config.Cmd ?? [])].join(' '),
        project: labels['com.docker.compose.project'] ?? null,
        service: labels['com.docker.compose.service'] ?? null,
        ports: toPorts(ports),
        networks: Object.entries(info.NetworkSettings?.Networks ?? {}).map(([name, network]) => ({
            name,
            ip: network.IPAddress || null,
        })),
        mounts: (info.Mounts ?? []).map((mount) => ({
            type: mount.Type,
            name: mount.Name ?? null,
            source: mount.Type === 'volume' ? null : mount.Source,
            destination: mount.Destination,
            readOnly: mount.RW === false,
        })),
        env: (info.Config.Env ?? []).map((entry) => entry.split('=')[0]).sort(),
    };
}

/** Runs a Docker call and turns the Docker status codes the UI cares about into HttpErrors. */
async function withContainer(action, conflictMessages = {}) {
    try {
        return await action();
    } catch (err) {
        if (err.statusCode === 404) {
            throw new HttpError(404, 'Conteneur introuvable.');
        }
        // Docker answers 304 when the container is already in the requested state.
        // A 304 cannot carry a body, so it is reported as a 409 conflict.
        if (conflictMessages[err.statusCode]) {
            throw new HttpError(409, conflictMessages[err.statusCode]);
        }
        throw err;
    }
}

async function list() {
    const containers = await docker.request('GET', '/containers/json', { query: { all: 1 } });
    return containers.map(toSummary);
}

// Listing containers is the expensive call of the stats loop (about 70 ms of dockerd and
// containerd CPU on Docker 29, against under 1 ms per stats call), so the list is cached.
// Docker events invalidate it on every change; the max age only refreshes the "Up 5 minutes"
// status text and covers a lost event stream.
const LIST_MAX_AGE_MS = 10_000;
// Disk sizes are even more expensive for Docker to compute and change slowly.
const SIZE_MAX_AGE_MS = 60_000;
let listCache = { refreshedAt: 0, containers: [] };
let sizeCache = { refreshedAt: 0, byId: new Map() };
// Bumped by every invalidation. A Docker call that started before the latest invalidation may
// answer with the old state (a "die" event triggers a reload, the "destroy" that follows lands
// while it runs): its result is kept, but as already stale, so the next read asks again.
let generation = 0;

function invalidateCaches() {
    generation++;
    listCache.refreshedAt = 0;
    sizeCache.refreshedAt = 0;
}

/** Runs `fetch` and returns when its result was read: now, or 0 if invalidated meanwhile. */
async function fetchFresh(fetch) {
    const startedAt = generation;
    const value = await fetch();
    return { value, refreshedAt: startedAt === generation ? Date.now() : 0 };
}

async function cachedList() {
    if (Date.now() - listCache.refreshedAt >= LIST_MAX_AGE_MS) {
        const { value, refreshedAt } = await fetchFresh(() =>
            docker.request('GET', '/containers/json', { query: { all: 1 } }),
        );
        listCache = { refreshedAt, containers: value };
    }
    return listCache.containers;
}

async function containerSizes() {
    if (Date.now() - sizeCache.refreshedAt < SIZE_MAX_AGE_MS) {
        return sizeCache.byId;
    }
    const containers = await docker.request('GET', '/containers/json', {
        query: { all: 1, size: 1 },
    });
    sizeCache = {
        refreshedAt: Date.now(),
        byId: new Map(
            containers.map((c) => [c.Id, { sizeRw: c.SizeRw || 0, sizeRootFs: c.SizeRootFs || 0 }]),
        ),
    };
    return sizeCache.byId;
}

async function memoryUsage(id) {
    try {
        // one-shot skips the second sample Docker otherwise waits for (CPU delta, unused here).
        const stats = await docker.request('GET', path(id, 'stats'), {
            query: { stream: 0, 'one-shot': 1 },
        });
        return {
            ramUsage: docker.memoryUsed(stats.memory_stats) ?? 0,
            ramLimit: stats.memory_stats?.limit || 0,
        };
    } catch {
        // The container stopped between the list and the stats call.
        return { ramUsage: 0, ramLimit: 0 };
    }
}

async function listWithStats() {
    const [containers, sizes] = await Promise.all([cachedList(), containerSizes()]);
    return Promise.all(
        containers.map(async (container) => ({
            ...toSummary(container),
            ...(sizes.get(container.Id) ?? { sizeRw: 0, sizeRootFs: 0 }),
            ...(container.State === 'running'
                ? await memoryUsage(container.Id)
                : { ramUsage: 0, ramLimit: 0 }),
        })),
    );
}

/** The container's name, for messages and the activity journal. Falls back to the id. */
async function nameOf(id) {
    try {
        const { Name } = await docker.request('GET', path(id));
        return Name.replace(/^\//, '');
    } catch {
        return id;
    }
}

function start(id) {
    return withContainer(() => docker.request('POST', path(id, 'start')), {
        304: 'Le conteneur est déjà démarré.',
    });
}

function stop(id) {
    return withContainer(() => docker.request('POST', path(id, 'stop')), {
        304: 'Le conteneur est déjà arrêté.',
    });
}

function restart(id) {
    return withContainer(() => docker.request('POST', path(id, 'restart')));
}

function remove(id) {
    return withContainer(() => docker.request('DELETE', `/containers/${encodeURIComponent(id)}`), {
        409: 'Impossible de supprimer un conteneur en cours d’exécution.',
    });
}

// Docker mounts these three files from /…/containers/<id>/. The hostname would not do: it is the
// host's with network_mode: host, and anything with `hostname:`.
const OWN_MOUNT = /\/([0-9a-f]{64})\/\S+ \/etc\/(?:hostname|hosts|resolv\.conf) /;

/** Whether `id` (full) is the container DockFlow runs in. */
function isOwnContainer(id) {
    try {
        return OWN_MOUNT.exec(fs.readFileSync('/proc/self/mountinfo', 'utf8'))?.[1] === id;
    } catch {
        return false; // Not on Linux, so not in a container.
    }
}

function endpointConfig(network, oldShortId) {
    return {
        Aliases: network.Aliases?.filter((alias) => alias !== oldShortId),
        IPAMConfig: network.IPAMConfig,
        Links: network.Links,
    };
}

/**
 * The container's config without what it inherited from its image (env, labels, command…), so
 * the new image brings its own defaults: a PATH or version variable from the old image would
 * otherwise outlive the update. A value set to exactly the image's default goes as well.
 */
function ownConfig(config, imageConfig, shortId) {
    const own = { ...config };
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    for (const key of ['Cmd', 'Entrypoint', 'WorkingDir', 'User', 'Healthcheck']) {
        if (same(own[key], imageConfig[key])) delete own[key];
    }
    const imageEnv = new Set(imageConfig.Env ?? []);
    own.Env = (own.Env ?? []).filter((entry) => !imageEnv.has(entry));
    own.Labels = Object.fromEntries(
        Object.entries(own.Labels ?? {}).filter(([k, v]) => imageConfig.Labels?.[k] !== v),
    );
    // Docker sets the hostname to the short id: the new container gets its own.
    if (own.Hostname === shortId) delete own.Hostname;
    return own;
}

/**
 * The host config with the container's anonymous volumes named as binds. Only `Mounts` knows their
 * names: without this the new container gets new, empty ones and its data seems lost.
 */
function hostConfigWithVolumes({ HostConfig, Mounts = [] }) {
    const binds = HostConfig.Binds ?? [];
    const mounts = (HostConfig.Mounts ?? []).filter((m) => m.Type !== 'volume' || m.Source);
    const named = new Set([...binds.map((b) => b.split(':')[0]), ...mounts.map((m) => m.Source)]);
    const anonymous = Mounts.filter((m) => m.Type === 'volume' && !named.has(m.Name));
    return {
        ...HostConfig,
        Mounts: mounts,
        Binds: [
            ...binds,
            ...anonymous.map((m) => `${m.Name}:${m.Destination}${m.RW === false ? ':ro' : ''}`),
        ],
    };
}

// shortcut: a crash later than this goes unseen; wait for the healthcheck if that ever matters.
const SETTLE_MS = 5000;

/** Throws when the container just started has crashed or is restarting in a loop. */
async function assertSettled(id) {
    await timers.setTimeout(SETTLE_MS);
    const { State, RestartCount } = await docker.request('GET', path(id));
    if (RestartCount > 0 || (!State.Running && State.ExitCode !== 0)) {
        throw new HttpError(
            409,
            `La nouvelle version s’arrête juste après son démarrage (code ${State.ExitCode}) : l’ancien conteneur est remis en place.`,
        );
    }
}

/**
 * Pulls the image and recreates the container with the same config, volumes and networks.
 * The old container is only renamed until the new one runs, so any failure (a crash in
 * its first seconds included) is rolled back.
 */
async function pullAndRecreate(id) {
    const info = await withContainer(() => docker.request('GET', path(id)));
    const image = info.Config.Image;
    if (image.startsWith('sha256:')) {
        throw new HttpError(
            409,
            'Ce conteneur n’utilise pas d’image nommée : mise à jour impossible.',
        );
    }
    if (isOwnContainer(info.Id)) {
        throw new HttpError(409, 'DockFlow ne peut pas recréer son propre conteneur.');
    }
    // Docker deletes it, anonymous volumes included, at the stop below: nothing to roll back to.
    if (info.HostConfig.AutoRemove) {
        throw new HttpError(
            409,
            'Ce conteneur est supprimé dès qu’il s’arrête (--rm) : mise à jour impossible.',
        );
    }

    // The image the container runs, by id: unknown, nothing is left out of the config.
    const oldImage = await docker
        .request('GET', `/images/${encodeURIComponent(info.Image)}/json`)
        .catch(() => null);

    await docker.pull(image);
    await updates.markPulled(image);

    const name = info.Name.replace(/^\//, '');
    const shortId = info.Id.slice(0, 12);
    const rename = (newName) =>
        docker.request('POST', path(info.Id, 'rename'), { query: { name: newName } });
    const [firstNetwork, ...otherNetworks] = Object.entries(info.NetworkSettings.Networks ?? {});

    if (info.State.Running) {
        await docker.request('POST', path(info.Id, 'stop'));
    }
    await rename(`${name}-old-${Date.now()}`);

    let createdId;
    try {
        ({ Id: createdId } = await docker.request('POST', '/containers/create', {
            query: { name },
            body: {
                ...ownConfig(info.Config, oldImage?.Config ?? {}, shortId),
                HostConfig: hostConfigWithVolumes(info),
                NetworkingConfig: firstNetwork && {
                    EndpointsConfig: {
                        [firstNetwork[0]]: endpointConfig(firstNetwork[1], shortId),
                    },
                },
            },
        }));
        // The create API attaches a single network; the others are connected one by one.
        for (const [network, settings] of otherNetworks) {
            await docker.request('POST', `/networks/${encodeURIComponent(network)}/connect`, {
                body: { Container: createdId, EndpointConfig: endpointConfig(settings, shortId) },
            });
        }
        await docker.request('POST', path(createdId, 'start'));
        await assertSettled(createdId);
    } catch (err) {
        if (createdId) {
            await docker
                .request('DELETE', `/containers/${createdId}`, { query: { force: 1 } })
                .catch(() => {});
        }
        await rename(name);
        if (info.State.Running) {
            await docker.request('POST', path(info.Id, 'start'));
        }
        throw err;
    }

    await docker.request('DELETE', `/containers/${info.Id}`);
}

/**
 * The containers of a Compose project in batches that can start together: a service comes in a
 * later batch than the services it depends on (the depends_on label Compose sets).
 */
function startBatches(containers) {
    const label = (c, key) => c.Labels?.[`com.docker.compose.${key}`] ?? '';
    const byService = new Map(containers.map((c) => [label(c, 'service'), c]));
    const depths = new Map();
    const depth = (service, seen = new Set()) => {
        if (depths.has(service)) return depths.get(service);
        if (seen.has(service)) return 0; // A cycle Compose would refuse: order it anywhere.
        seen.add(service);
        const deps = label(byService.get(service), 'depends_on')
            .split(',')
            .map((entry) => entry.split(':')[0])
            .filter((dep) => dep !== service && byService.has(dep));
        const value = deps.length ? 1 + Math.max(...deps.map((dep) => depth(dep, seen))) : 0;
        depths.set(service, value);
        return value;
    };
    const batches = [];
    for (const c of containers) {
        const index = depth(label(c, 'service'));
        batches[index] = [...(batches[index] ?? []), c];
    }
    return batches.filter(Boolean);
}

// Which containers of the project each action applies to, and how many run at once.
const PROJECT_ACTIONS = {
    start: { run: start, applies: (c) => c.State !== 'running', limit: 4 },
    stop: { run: stop, applies: (c) => c.State === 'running', limit: 4, reverse: true },
    restart: { run: restart, applies: (c) => c.State === 'running', limit: 4 },
    // One at a time: each pulls an image and briefly stops its container.
    pull: { run: pullAndRecreate, applies: (c) => updates.updateAvailable(c) === true, limit: 1 },
};

/**
 * Runs `action` on the containers of a Compose project it applies to: dependencies start
 * first and stop last. Never stops or restarts DockFlow's own container.
 * Returns one result per container: { id, name, ok, message }.
 */
async function projectAction(project, action) {
    const { run, applies, limit, reverse } = PROJECT_ACTIONS[action];
    const containers = await docker.request('GET', '/containers/json', {
        query: { all: 1, filters: { label: [`com.docker.compose.project=${project}`] } },
    });
    if (!containers.length) {
        throw new HttpError(404, 'Projet Compose introuvable.');
    }
    const batches = startBatches(containers)
        .map((batch) => batch.filter(applies))
        .filter((batch) => batch.length);
    if (reverse) batches.reverse();

    const results = [];
    const runOne = async (c) => {
        const name = c.Names[0]?.replace('/', '') ?? c.Id;
        try {
            if (action !== 'start' && isOwnContainer(c.Id)) {
                throw new HttpError(409, 'C’est le conteneur de DockFlow : il reste en marche.');
            }
            await run(c.Id);
            results.push({ id: c.Id, name, ok: true });
        } catch (err) {
            results.push({ id: c.Id, name, ok: false, message: err.message });
        }
    };
    for (const batch of batches) {
        for (let i = 0; i < batch.length; i += limit) {
            await Promise.all(batch.slice(i, i + limit).map(runOne));
        }
    }
    return results;
}

/**
 * Opens a container's log stream and calls onData(type, chunk) with stdout/stderr chunks.
 * Resolves with the response stream, which the caller destroys to stop following.
 */
async function openLogs(id, query, onData) {
    const { Config } = await withContainer(() => docker.request('GET', path(id)));
    const res = await withContainer(() =>
        docker.stream('GET', path(id, 'logs'), { query: { stdout: 1, stderr: 1, ...query } }),
    );
    docker.demuxLogs(res, Config.Tty, onData);
    return res;
}

async function streamLogs(id, res) {
    // A slow client must not make Node hold gigabytes of logs: wait for it to drain.
    let logs;
    logs = await openLogs(id, { timestamps: 1 }, (type, chunk) => {
        if (!res.write(chunk) && logs) {
            logs.pause();
            res.once('drain', () => logs.resume());
        }
    });
    res.type('text/plain');
    res.attachment(`container-${id}-logs.txt`);
    logs.on('end', () => res.end());
    res.on('close', () => logs.destroy());
}

// Every event of the one Docker event stream, for other listeners (the alerts).
const containerEvents = new EventEmitter();

/**
 * Calls onChange whenever a container is created, started, stopped or removed, so clients
 * see state changes at once instead of at the next stats tick. Reconnects if Docker restarts.
 * Returns a function that stops watching.
 */
function watchContainerEvents(onChange) {
    const RETRY_MS = 5000;
    let stopped = false;
    let events;
    const listen = async () => {
        try {
            events = await docker.stream('GET', '/events', {
                query: {
                    filters: {
                        type: ['container'],
                        event: [
                            'create',
                            'start',
                            'die',
                            'pause',
                            'unpause',
                            'destroy',
                            'rename',
                            // For the alerts: kill tells a requested stop from a crash.
                            'kill',
                            'oom',
                            'health_status',
                        ],
                    },
                },
            });
            if (stopped) {
                events.destroy();
                return;
            }
            await docker.readJsonLines(events, (event) => {
                invalidateCaches();
                onChange(event);
                containerEvents.emit('event', event);
            });
        } catch {
            // Docker is down or restarting: the stats loop reports it, this only retries.
        }
        if (!stopped) {
            setTimeout(listen, RETRY_MS).unref();
        }
    };
    listen();
    return () => {
        stopped = true;
        events?.destroy();
    };
}

module.exports = {
    list,
    containerSizes,
    details,
    listWithStats,
    nameOf,
    invalidateCaches,
    start,
    stop,
    restart,
    remove,
    pullAndRecreate,
    startBatches,
    projectAction,
    openLogs,
    streamLogs,
    watchContainerEvents,
    containerEvents,
};
