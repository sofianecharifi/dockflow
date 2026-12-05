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
