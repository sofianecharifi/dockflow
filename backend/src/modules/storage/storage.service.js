const path = require('node:path');
const db = require('../../config/database');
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

// Small image with tar and gzip; the integration tests already pull it.
const BACKUP_IMAGE = 'busybox:1.37';
const DEFAULT_BACKUP_DIR = '/var/backups/dockflow';
// The helper container runs as root on the host: never let it write into the system.
const FORBIDDEN_DIRS =
    /^\/(etc|proc|sys|dev|boot|usr|bin|sbin|lib(32|64|x32)?|run|var\/run|var\/lib\/docker)(\/|$)/;

const getSetting = db.prepare("SELECT value FROM server_config WHERE key = 'volume_backup_dir'");
const saveSetting = db.prepare(
    "INSERT OR REPLACE INTO server_config (key, value) VALUES ('volume_backup_dir', ?)",
);

/** The folder of the last backup, or the default one. */
function backupDir() {
    return getSetting.get()?.value ?? DEFAULT_BACKUP_DIR;
}

/** Returns `dir` normalised, without trailing slashes ("" for "/"), or throws a 400. */
function cleanPath(dir) {
    if (
        typeof dir !== 'string' ||
        !dir.startsWith('/') ||
        dir.length > 1024 ||
        // ":" would split Docker's bind syntax; NUL and controls are never a real path.
        /[:\p{Cc}]/u.test(dir) ||
        dir.split('/').some((part) => part === '..' || part === '.')
    ) {
        throw new HttpError(400, 'Indiquez un chemin absolu valide, sans « .. ».');
    }
    return path.posix.normalize(dir).replace(/\/+$/, '');
}

/** Returns `dir` without trailing slashes, or throws a 400 if it is not a safe host folder. */
function assertBackupDir(dir) {
    const clean = cleanPath(dir);
    if (clean === '' || FORBIDDEN_DIRS.test(clean)) {
        throw new HttpError(400, 'Ce dossier système ne peut pas recevoir de sauvegarde.');
    }
    return clean;
}

const pad = (n) => String(n).padStart(2, '0');

/** "data-20261215-093005.tar.gz", in the server's local time. */
function backupFileName(volume, date = new Date()) {
    const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
    const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    return `${volume}-${day}-${time}.tar.gz`;
}

/**
 * Archives a volume into `dir` on the Docker host, through a short-lived container: DockFlow
 * itself usually runs in a container and cannot write to the host's folders. Docker creates
 * `dir` if missing. Resolves with the archive's host path and size in bytes.
 */
async function backupVolume(name, dir) {
    const file = `${dir}/${backupFileName(name)}`;
    try {
        await docker.request('GET', `/volumes/${encodeURIComponent(name)}`);
    } catch (err) {
        if (err.statusCode === 404) throw new HttpError(404, 'Volume introuvable.');
        throw err;
    }
    const { StatusCode, output } = await runHelper({
        // A partial archive is worse than none. The size is printed for the answer.
        Cmd: [
            'sh',
            '-c',
            'tar czf "$FILE" -C /data . && wc -c < "$FILE" || { rm -f "$FILE"; exit 1; }',
        ],
        Env: [`FILE=/backup/${path.posix.basename(file)}`],
        Labels: { 'dockflow.role': 'volume-backup' },
        Binds: [`${name}:/data:ro`, `${dir}:/backup`],
    });
    if (StatusCode !== 0) {
        throw new HttpError(500, `La sauvegarde a échoué : ${output || `code ${StatusCode}`}`);
    }
    saveSetting.run(dir);
    return { file, size: Number(output.split(/\s+/).at(-1)) || 0 };
}

/**
 * Runs a short-lived busybox container with no network and resolves with its exit code and
 * output. DockFlow itself usually runs in a container: this is how it reaches the host's folders.
 */
async function runHelper({ Cmd, Env = [], Labels, Binds }) {
    // Pulling only when missing: an offline host with the image still works.
    await docker
        .request('GET', `/images/${BACKUP_IMAGE}/json`)
        .catch(() => docker.pull(BACKUP_IMAGE));

    const { Id } = await docker.request('POST', '/containers/create', {
        body: {
            Image: BACKUP_IMAGE,
            Cmd,
            Env,
            // A TTY keeps the output one raw stream, easy to read back.
            Tty: true,
            Labels,
            HostConfig: { Binds, NetworkMode: 'none' },
        },
    });
    try {
        await docker.request('POST', `/containers/${Id}/start`);
        const { StatusCode } = await docker.request('POST', `/containers/${Id}/wait`);
        const output = String(
            (await docker.request('GET', `/containers/${Id}/logs`, {
                query: { stdout: 1, stderr: 1 },
            })) ?? '',
        ).trim();
        return { StatusCode, output };
    } finally {
        // Removed here rather than with AutoRemove: the logs above must be read first.
        await docker
            .request('DELETE', `/containers/${Id}`, { query: { force: 1 } })
            .catch(() => {});
    }
}

const MAX_ENTRIES = 500;

/** Parses `stat -c '%F|%s|%Y|%n'` lines into folders and backup archives. */
function parseListing(output, dir) {
    const folders = [];
    const backups = [];
    for (const line of output.replace(/\r/g, '').split('\n')) {
        const [type, size, modified, ...rest] = line.split('|');
        const name = rest.join('|');
        if (!name || name.includes('/')) continue;
        if (type === 'directory') {
            folders.push({ name, forbidden: FORBIDDEN_DIRS.test(`${dir}/${name}`) });
        } else if (type === 'regular file' && /\.(tar\.gz|tgz)$/.test(name)) {
            backups.push({ name, size: Number(size), modified: Number(modified) * 1000 });
        }
    }
    // Hidden folders last; the newest archive first.
    folders.sort(
        (a, b) =>
            a.name.startsWith('.') - b.name.startsWith('.') ||
            a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' }),
    );
    backups.sort((a, b) => b.modified - a.modified);
    return { folders: folders.slice(0, MAX_ENTRIES), backups: backups.slice(0, MAX_ENTRIES) };
}

/**
 * Lists the folders and backup archives in a host folder, for the backup dialog's browser.
 * The host's root is mounted read-only; system folders are never listed.
 * shortcut: symbolic links are left out (they would resolve inside the helper container).
 */
async function browse(dir) {
    const clean = cleanPath(dir);
    if (FORBIDDEN_DIRS.test(clean)) {
        throw new HttpError(400, 'Ce dossier système ne peut pas être parcouru.');
    }
    const { StatusCode, output } = await runHelper({
        Cmd: [
            'sh',
            '-c',
            'cd "/host$DIR" 2>/dev/null || exit 3; for f in * .[!.]* ..?*; do [ -e "$f" ] && stat -c \'%F|%s|%Y|%n\' -- "$f"; done; exit 0',
        ],
        Env: [`DIR=${clean}`],
        Labels: { 'dockflow.role': 'folder-browse' },
        Binds: ['/:/host:ro'],
    });
    const current = clean || '/';
    const parent = clean ? path.posix.dirname(clean) : null;
    if (StatusCode === 3) return { path: current, parent, exists: false, folders: [], backups: [] };
    if (StatusCode !== 0) throw new HttpError(500, `Lecture du dossier impossible : ${output}`);
    return { path: current, parent, exists: true, ...parseListing(output, clean) };
}

module.exports = {
    overview,
    removeImage,
    pruneImages,
    removeVolume,
    pruneBuildCache,
    invalidate,
    BACKUP_IMAGE,
    backupDir,
    assertBackupDir,
    backupFileName,
    backupVolume,
    browse,
    parseListing,
};
