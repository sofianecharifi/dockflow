// Pure list logic of the dashboard: search and Compose grouping. No DOM, so it is unit-tested.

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

/**
 * Groups containers by Compose project: [{ project, containers }], projects by name, then the
 * containers of no project (project: null) last. Without any project there is a single group.
 */
export function groupByProject(containers) {
    const groups = new Map();
    for (const container of containers) {
        const key = container.project ?? null;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(container);
    }
    return [...groups.entries()]
        .sort(([a], [b]) => (a === null) - (b === null) || (a ?? '').localeCompare(b ?? ''))
        .map(([project, list]) => ({ project, containers: list.sort(compareContainers) }));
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
 * The selected containers a bulk action applies to, as the row buttons offer it: start the
 * stopped ones, stop or restart the running ones.
 */
export function bulkTargets(containers, selectedIds, action) {
    return containers.filter(
        (c) => selectedIds.has(c.id) && (c.state === 'running') === (action !== 'start'),
    );
}

const BULK_DONE = { start: 'démarré', stop: 'arrêté', restart: 'redémarré' };

/** "3 conteneurs redémarrés.", then each failure: "Échec pour « web » : <reason>." */
export function bulkSummary(action, succeeded, failures) {
    const s = succeeded > 1 ? 's' : '';
    const done = succeeded ? `${succeeded} conteneur${s} ${BULK_DONE[action]}${s}.` : '';
    const failed = failures.length
        ? `Échec pour ${failures
              .map(({ name, message }) => `« ${name} » : ${message.replace(/\.$/, '')}`)
              .join(' ; ')}.`
        : '';
    return [done, failed].filter(Boolean).join(' ');
}
