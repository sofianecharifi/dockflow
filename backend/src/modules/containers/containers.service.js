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
        if (conflictMessages[err.statusCode]) {
            throw new HttpError(err.statusCode, conflictMessages[err.statusCode]);
        }
        throw err;
    }
}

async function list() {
    const containers = await docker.listContainers({ all: true });
    return containers.map(toSummary);
}

async function listWithStats() {
    const containers = await docker.listContainers({ all: true, size: true });
    return Promise.all(
        containers.map(async (container) => {
            const data = {
                ...toSummary(container),
                sizeRw: container.SizeRw || 0,
                sizeRootFs: container.SizeRootFs || 0,
                ramUsage: 0,
                ramLimit: 0,
            };
            if (container.State === 'running') {
                try {
                    const stats = await docker.getContainer(container.Id).stats({ stream: false });
                    data.ramUsage = stats.memory_stats?.usage || 0;
                    data.ramLimit = stats.memory_stats?.limit || 0;
                } catch {
                    // The container stopped between the list and the stats call.
                }
            }
            return data;
        }),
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

async function pullAndRecreate(id) {
    const container = docker.getContainer(id);
    const info = await withContainer(id, (c) => c.inspect());

    await pullImage(info.Config.Image);

    if (info.State.Running) {
        await container.stop();
    }
    await container.remove();

    const recreated = await docker.createContainer({
        ...info.Config,
        HostConfig: info.HostConfig,
        name: info.Name.replace(/^\//, ''),
    });
    await recreated.start();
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
