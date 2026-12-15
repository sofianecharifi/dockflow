// Pure list logic of the dashboard: search and Compose grouping. No DOM, so it is unit-tested.

import { describeStatus } from './format.js';

/** Whether a container matches the search box: its name, image or Compose project. */
export function containerMatches(container, search) {
    const term = search.trim().toLowerCase();
    if (!term) return true;
    return [container.name, container.image, container.project].some((value) =>
        value?.toLowerCase().includes(term),
    );
}

/** Running containers first, then by name: what needs attention is at the top. */
export function compareContainers(a, b) {
    return (
        (b.state === 'running') - (a.state === 'running') ||
        (a.name || '').localeCompare(b.name || '')
    );
}

/** Orders of the list, all keeping the containers of one group together. */
const SORTS = {
    state: compareContainers,
    name: (a, b) => (a.name || '').localeCompare(b.name || ''),
    // Stopped containers report 0, so they end up last.
    ram: (a, b) => (b.ramUsage ?? 0) - (a.ramUsage ?? 0) || SORTS.name(a, b),
};

// Compose lowercases project names, so this key never collides with a real project.
export const FAVORITES_GROUP = 'Favoris';

/**
 * Groups containers by Compose project: [{ project, containers }], projects by name, then the
 * containers of no project (project: null) last. Without any project there is a single group.
 * Containers whose name is in `favorites` are taken out of their project into a first group.
 */
export function groupByProject(containers, { favorites = new Set(), sort = 'state' } = {}) {
    const groups = new Map();
    const pinned = [];
    for (const container of containers) {
        if (favorites.has(container.name)) {
            pinned.push(container);
            continue;
        }
        const key = container.project ?? null;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(container);
    }
    const compare = SORTS[sort] ?? compareContainers;
    const result = [...groups.entries()]
        .sort(([a], [b]) => (a === null) - (b === null) || (a ?? '').localeCompare(b ?? ''))
        .map(([project, list]) => ({ project, containers: list.sort(compare) }));
    if (pinned.length)
        result.unshift({ project: FAVORITES_GROUP, containers: pinned.sort(compare) });
    return result;
}

/** Whether a container passes the quick filter: all, running, stopped, update or unhealthy. */
export function matchesQuickFilter(container, filter) {
    const isRunning = container.state === 'running';
    if (filter === 'running') return isRunning;
    if (filter === 'stopped') return !isRunning;
    if (filter === 'update') return container.updateAvailable === true;
    // Docker only reports health in the status text of the list: "Up 3 hours (unhealthy)".
    if (filter === 'unhealthy') return isRunning && / \(unhealthy\)$/.test(container.status ?? '');
    return true;
}

/** "8080 → 80" for a published port, "80" for one only exposed, "/udp" when not TCP. */
export function portLabel(port) {
    const protocol = port.type && port.type !== 'tcp' ? `/${port.type}` : '';
    return port.public
        ? `${port.public} → ${port.private}${protocol}`
        : `${port.private}${protocol}`;
}

/**
 * The address a published TCP port answers on, on the machine DockFlow is reached through;
 * null for ports that are not published or not TCP. 443 and 8443 are opened over HTTPS.
 */
export function portHref(port, hostname) {
    if (!port.public || (port.type && port.type !== 'tcp') || !hostname) return null;
    const secure = port.public === 443 || port.public === 8443;
    const host = hostname.includes(':') ? `[${hostname}]` : hostname;
    return `${secure ? 'https' : 'http'}://${host}:${port.public}/`;
}

const RESTART_POLICIES = {
    no: 'Jamais',
    always: 'Toujours',
    'unless-stopped': 'Sauf arrêt manuel',
    'on-failure': 'Après une erreur',
};

/** The restart policy in words. */
export function describeRestartPolicy(name) {
    return RESTART_POLICIES[name] ?? name;
}

/**
 * Whether a container needs someone to look at it: exited on an error, dead, restarting in a
 * loop or failing its health check. Stopped on purpose and paused are not failures.
 */
export function isFailing({ state, status = '' }) {
    if (state === 'running') return status.endsWith('(unhealthy)');
    return state === 'restarting' || describeStatus(state, status).tone === 'fail';
}

/**
 * The selected containers a bulk action applies to, as the row buttons offer it: start the
 * stopped ones, stop or restart the running ones.
 */
export function bulkTargets(containers, selectedIds, action) {
    return containers.filter(
        (c) => selectedIds.has(c.id) && (c.state === 'running') === (action !== 'start'),
    );
}

/**
 * The containers of a Compose project an action applies to, as the server picks them: start the
 * stopped ones, stop or restart the running ones, update those with a newer image.
 */
export function projectTargets(containers, project, action) {
    return containers.filter(
        (c) =>
            c.project === project &&
            (action === 'pull'
                ? c.updateAvailable === true
                : (c.state === 'running') === (action !== 'start')),
    );
}

const BULK_DONE = { start: 'démarré', stop: 'arrêté', restart: 'redémarré' };

/** "3 conteneurs redémarrés.", then each failure: "Échec pour « web » : <reason>." */
export function bulkSummary(action, succeeded, failures) {
    const s = succeeded > 1 ? 's' : '';
    const verb = action === 'pull' ? 'mis à jour' : `${BULK_DONE[action]}${s}`;
    const done = succeeded ? `${succeeded} conteneur${s} ${verb}.` : '';
    const failed = failures.length
        ? `Échec pour ${failures
              .map(({ name, message }) => `« ${name} » : ${message.replace(/\.$/, '')}`)
              .join(' ; ')}.`
        : '';
    return [done, failed].filter(Boolean).join(' ');
}
