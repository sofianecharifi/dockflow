// Tells whether a newer image is published for a container, without pulling it.
//
// Docker's distribution endpoint asks the registry for the tag's current digest (a HEAD-sized
// request, made with the daemon's own registry credentials); the image pulled locally records
// the digest it came from in RepoDigests. They differ when the tag moved on the registry.
// A container also lags when its tag was pulled again but the container not recreated.
const docker = require('../../lib/docker');

// Registries rate-limit anonymous clients (Docker Hub: 100 pulls per 6 hours), and images are
// rarely published more than a few times a day.
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 30_000;

/** image reference → { outdated: boolean, imageId: local id of the tag } */
const results = new Map();

/** Images that come from no registry (built locally, or referenced by id) cannot be checked. */
function isCheckable(image) {
    return Boolean(image) && !image.startsWith('sha256:');
}

async function checkImage(image) {
    const local = await docker.request('GET', `/images/${encodeURIComponent(image)}/json`);
    if (!local.RepoDigests?.length) {
        return null;
    }
    const remote = await docker.request('GET', `/distribution/${encodeURIComponent(image)}/json`);
    const digest = remote.Descriptor?.digest;
    if (!digest) {
        return null;
    }
    return {
        outdated: !local.RepoDigests.some((ref) => ref.endsWith(`@${digest}`)),
        imageId: local.Id,
    };
}

/** Checks every image used by a container, one at a time. Failures leave the image unknown. */
async function checkAll() {
    const containers = await docker.request('GET', '/containers/json', { query: { all: 1 } });
    const images = new Set(containers.map((c) => c.Image).filter(isCheckable));
    for (const image of images) {
        try {
            const result = await checkImage(image);
            if (result) {
                results.set(image, result);
            } else {
                results.delete(image);
            }
        } catch {
            // Private registry without credentials, registry down, offline host: unknown.
            results.delete(image);
        }
    }
    for (const image of results.keys()) {
        if (!images.has(image)) {
            results.delete(image);
        }
    }
}

/**
 * Whether the container runs an outdated image: true, false, or null when unknown.
 * `container` is an entry of Docker's container list.
 */
function updateAvailable(container) {
    const result = results.get(container.Image);
    if (!result) {
        return null;
    }
    return result.outdated || container.ImageID !== result.imageId;
}

/** A pull just fetched the tag's latest image: it is current until the next check. */
async function markPulled(image) {
    try {
        const local = await docker.request('GET', `/images/${encodeURIComponent(image)}/json`);
        results.set(image, { outdated: false, imageId: local.Id });
    } catch {
        results.delete(image);
    }
}

/** Checks shortly after start, then every CHECK_INTERVAL_MS. Returns a function that stops. */
function startUpdateChecks(onChecked) {
    let timer;
    const run = async () => {
        try {
            await checkAll();
            onChecked();
        } catch {
            // Docker is down: the next run retries.
        }
        timer = setTimeout(run, CHECK_INTERVAL_MS).unref();
    };
    timer = setTimeout(run, FIRST_CHECK_DELAY_MS).unref();
    return () => clearTimeout(timer);
}

module.exports = { checkAll, checkImage, updateAvailable, markPulled, startUpdateChecks };
