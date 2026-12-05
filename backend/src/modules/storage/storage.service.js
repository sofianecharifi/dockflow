const docker = require('../../lib/docker');
const { HttpError } = require('../../lib/http-error');
const { diskUsage } = require('../system/system.service');

// Docker computes /system/df by walking every layer and volume: seconds on a busy host.
const DF_MAX_AGE_MS = 30_000;
let dfCache = { refreshedAt: 0, value: null };

function invalidate() {
    dfCache.refreshedAt = 0;
}

async function systemDf() {
    if (Date.now() - dfCache.refreshedAt >= DF_MAX_AGE_MS) {
        dfCache = { refreshedAt: Date.now(), value: await docker.request('GET', '/system/df') };
    }
    return dfCache.value;
}

function toImage(image, containersByImage) {
    const tags = (image.RepoTags ?? []).filter((tag) => tag !== '<none>:<none>');
    return {
        id: image.Id,
        tags,
        size: image.Size,
        createdAt: image.Created * 1000,
        // df reports -1 when it did not count; the container list is the reliable source.
        containers: containersByImage.get(image.Id) ?? 0,
        dangling: tags.length === 0,
    };
}

function toVolume(volume) {
    return {
        name: volume.Name,
        driver: volume.Driver,
        size: volume.UsageData?.Size ?? -1,
        containers: volume.UsageData?.RefCount ?? 0,
        createdAt: volume.CreatedAt ? Date.parse(volume.CreatedAt) : null,
        // Anonymous volumes get a 64-hex name and no label of their own.
        anonymous: /^[0-9a-f]{64}$/.test(volume.Name),
    };
}

/** Disk usage of the host and what Docker stores on it, largest first. */
async function overview() {
    const [df, containers] = await Promise.all([
        systemDf(),
        docker.request('GET', '/containers/json', { query: { all: 1 } }),
    ]);
    const containersByImage = new Map();
    for (const { ImageID } of containers) {
        containersByImage.set(ImageID, (containersByImage.get(ImageID) ?? 0) + 1);
    }
    const images = (df.Images ?? []).map((image) => toImage(image, containersByImage));
    const volumes = (df.Volumes ?? []).map(toVolume);
    // Shared entries are image layers that BuildKit also lists as cache (always so with the
    // containerd image store): they are already counted with the images, and pruning them
    // frees nothing while the images exist. Only the rest takes space of its own.
    const buildCache = (df.BuildCache ?? [])
        .filter((entry) => !entry.Shared && !entry.InUse)
        .reduce((sum, entry) => sum + (entry.Size ?? 0), 0);
    const containersSize = (df.Containers ?? []).reduce((sum, c) => sum + (c.SizeRw ?? 0), 0);

    return {
        disk: diskUsage(),
        totals: {
            // Images share layers: the sum of their sizes would count shared layers twice.
            images: df.LayersSize ?? images.reduce((sum, image) => sum + image.size, 0),
            containers: containersSize,
            volumes: volumes.reduce((sum, volume) => sum + Math.max(volume.size, 0), 0),
            buildCache,
        },
        images: images.sort((a, b) => b.size - a.size),
        volumes: volumes.sort((a, b) => b.size - a.size),
    };
}

/** Removes an image and resolves with its name, for the activity journal. */
async function removeImage(id) {
    try {
        const image = await docker.request('GET', `/images/${encodeURIComponent(id)}/json`);
        await docker.request('DELETE', `/images/${encodeURIComponent(id)}`);
        return image.RepoTags?.[0] ?? image.Id.replace('sha256:', '').slice(0, 12);
    } catch (err) {
        if (err.statusCode === 404) {
            throw new HttpError(404, 'Image introuvable.');
        }
        if (err.statusCode === 409) {
            throw new HttpError(409, 'Cette image est utilisée par un conteneur.');
        }
        throw err;
    } finally {
        invalidate();
    }
}

/**
 * Removes images no container uses. `all: false` only removes dangling ones (untagged, left
 * over by updates); `all: true` also removes tagged images, which a later run pulls again.
 */
async function pruneImages({ all }) {
    const result = await docker.request('POST', '/images/prune', {
        query: { filters: { dangling: [all ? 'false' : 'true'] } },
    });
    invalidate();
    return { removed: result.ImagesDeleted?.length ?? 0, reclaimed: result.SpaceReclaimed ?? 0 };
}

async function removeVolume(name) {
    try {
        await docker.request('DELETE', `/volumes/${encodeURIComponent(name)}`);
    } catch (err) {
        if (err.statusCode === 404) {
            throw new HttpError(404, 'Volume introuvable.');
        }
        if (err.statusCode === 409) {
            throw new HttpError(409, 'Ce volume est utilisé par un conteneur.');
        }
        throw err;
    } finally {
        invalidate();
    }
}

async function pruneBuildCache() {
    // all: also the unused cache of past builds, not only dangling entries. Shared and in-use
    // entries are never removed.
    const result = await docker.request('POST', '/build/prune', { query: { all: 1 } });
    invalidate();
    return { reclaimed: result.SpaceReclaimed ?? 0 };
}

module.exports = { overview, removeImage, pruneImages, removeVolume, pruneBuildCache, invalidate };
