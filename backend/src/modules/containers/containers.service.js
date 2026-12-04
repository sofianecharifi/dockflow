const os = require('node:os');
const docker = require('../../config/docker');
const { HttpError } = require('../../lib/http-error');

function toSummary(container) {
    return {
        id: container.Id,
        name: container.Names[0]?.replace('/', ''),
        image: container.Image,
        state: container.State,
        status: container.Status,
    };
}

/** Runs a Docker call and turns the Docker status codes the UI cares about into HttpErrors. */
async function withContainer(id, action, conflictMessages = {}) {
    try {
        return await action(docker.getContainer(id));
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
    const containers = await docker.listContainers({ all: true });
    return containers.map(toSummary);
}

// Disk sizes are expensive for Docker to compute and change slowly, so they are cached.
const SIZE_REFRESH_MS = 60_000;
let sizeCache = { refreshedAt: 0, byId: new Map() };

async function containerSizes() {
    if (Date.now() - sizeCache.refreshedAt < SIZE_REFRESH_MS) {
        return sizeCache.byId;
    }
    const containers = await docker.listContainers({ all: true, size: true });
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
        const stats = await docker.getContainer(id).stats({ stream: false, 'one-shot': true });
        return {
            ramUsage: stats.memory_stats?.usage || 0,
            ramLimit: stats.memory_stats?.limit || 0,
        };
    } catch {
        // The container stopped between the list and the stats call.
        return { ramUsage: 0, ramLimit: 0 };
    }
}

async function listWithStats() {
    const [containers, sizes] = await Promise.all([
        docker.listContainers({ all: true }),
        containerSizes(),
    ]);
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

function start(id) {
    return withContainer(id, (c) => c.start(), { 304: 'Le conteneur est déjà démarré.' });
}

function stop(id) {
    return withContainer(id, (c) => c.stop(), { 304: 'Le conteneur est déjà arrêté.' });
}

function restart(id) {
    return withContainer(id, (c) => c.restart());
}

function remove(id) {
    return withContainer(id, (c) => c.remove(), {
        409: 'Impossible de supprimer un conteneur en cours d’exécution.',
    });
}

function pullImage(image) {
    return new Promise((resolve, reject) => {
        docker.pull(image, (err, stream) => {
            if (err) {
                return reject(err);
            }
            docker.modem.followProgress(stream, (progressErr) =>
                progressErr ? reject(progressErr) : resolve(),
            );
        });
    });
}

// Inside Docker the hostname defaults to the short id of the container DockFlow runs in.
function isOwnContainer(id) {
    const hostname = os.hostname();
    return /^[0-9a-f]{12}$/.test(hostname) && id.startsWith(hostname);
}

function endpointConfig(network, oldShortId) {
    return {
        Aliases: network.Aliases?.filter((alias) => alias !== oldShortId),
        IPAMConfig: network.IPAMConfig,
        Links: network.Links,
    };
}

/**
 * Pulls the image and recreates the container with the same config and networks.
 * The old container is only renamed until the new one runs, so any failure is rolled back.
 */
async function pullAndRecreate(id) {
    const info = await withContainer(id, (c) => c.inspect());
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

    await pullImage(image);

    const name = info.Name.replace(/^\//, '');
    const shortId = info.Id.slice(0, 12);
    const old = docker.getContainer(info.Id);
    const [firstNetwork, ...otherNetworks] = Object.entries(info.NetworkSettings.Networks ?? {});

    if (info.State.Running) {
        await old.stop();
    }
    await old.rename({ name: `${name}-old-${Date.now()}` });

    let created;
    try {
        created = await docker.createContainer({
            ...info.Config,
            name,
            HostConfig: info.HostConfig,
            NetworkingConfig: firstNetwork && {
                EndpointsConfig: { [firstNetwork[0]]: endpointConfig(firstNetwork[1], shortId) },
            },
        });
        // The create API attaches a single network; the others are connected one by one.
        for (const [network, settings] of otherNetworks) {
            await docker.getNetwork(network).connect({
                Container: created.id,
                EndpointConfig: endpointConfig(settings, shortId),
            });
        }
        await created.start();
    } catch (err) {
        await created?.remove({ force: true }).catch(() => {});
        await old.rename({ name });
        if (info.State.Running) {
            await old.start();
        }
        throw err;
    }

    await old.remove();
}

/** Opens the raw (multiplexed) log stream of a stopped or running container. */
function openLogStream(id) {
    const options = {
        path: `/containers/${id}/logs?stdout=1&stderr=1&timestamps=1&follow=0`,
        method: 'GET',
        isStream: true,
        statusCodes: { 200: true, 404: 'no such container', 500: 'server error' },
    };
    return withContainer(
        id,
        () =>
            new Promise((resolve, reject) => {
                docker.modem.dial(options, (err, stream) => (err ? reject(err) : resolve(stream)));
            }),
    );
}

async function streamLogs(id, res) {
    const stream = await openLogStream(id);
    res.type('text/plain');
    res.attachment(`container-${id}-logs.txt`);
    docker.modem.demuxStream(stream, res, res);
    stream.on('end', () => res.end());
    res.on('close', () => stream.destroy());
}

module.exports = {
    list,
    listWithStats,
    start,
    stop,
    restart,
    remove,
    pullAndRecreate,
    streamLogs,
};
