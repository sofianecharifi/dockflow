import { API_BASE } from '../api/fetch.js';
import { portHref, portLabel } from '../containers.js';
import { describeStatus } from '../format.js';

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

const DOTS =
    '<svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="19" cy="12" r="1.75"/></svg>';

function actionButton(label, className, action, id) {
    const button = element('button', className, label);
    button.type = 'button';
    button.dataset.action = action;
    button.dataset.id = id;
    return button;
}

/** The host name the user reached DockFlow through: published ports answer there too. */
export function serverHostname() {
    try {
        return API_BASE ? new URL(API_BASE).hostname : window.location.hostname;
    } catch {
        return window.location.hostname;
    }
}

/**
 * Published ports as small links (or plain chips when they cannot be opened). `compact` shows
 * only the public port (":8080"), for the list; the panel shows the whole mapping.
 */
export function createPorts(ports, { limit = Number.POSITIVE_INFINITY, compact = false } = {}) {
    const wrap = element('div', 'flex min-w-0 flex-wrap gap-1');
    const published = ports.filter((port) => port.public);
    for (const port of published.slice(0, limit)) {
        const href = portHref(port, serverHostname());
        const chip = element(
            href ? 'a' : 'span',
            'port',
            compact ? `:${port.public}` : portLabel(port),
        );
        if (href) {
            chip.href = href;
            chip.target = '_blank';
            chip.rel = 'noopener';
            chip.title = `${portLabel(port)}, ouvrir ${href}`;
        }
        wrap.append(chip);
    }
    if (published.length > limit) {
        wrap.append(element('span', 'port', `+${published.length - limit}`));
    }
    return wrap;
}

/**
 * One container as a list row. The row opens the container's panel; its buttons keep their own
 * action. The stat cells (data-stat-*) are filled by ContainerGrid.fillStats on each stats push.
 * `favorite` fills the star that pins the row to the top of the list; `selected` ticks its
 * checkbox for the bulk actions.
 */
export function createContainerRow(container, { favorite = false, selected = false } = {}) {
    const isRunning = container.state === 'running';
    const { text, tone } = describeStatus(container.state, container.status);

    const row = element('li', 'ct-row ct-grid px-4 py-3');
    row.style.viewTransitionName = `ct-${container.id}`;
    row.dataset.containerId = container.id;
    row.dataset.containerName = container.name || '';
    row.dataset.currentState = container.state;
    row.dataset.project = container.project ?? '';

    const name = element('div', 'ct-name flex min-w-0 items-center gap-3');
    const dot = element('span', 'dot');
    dot.dataset.tone = tone;
    dot.dataset.statDot = container.id;
    const titles = element('div', 'min-w-0');
    const open = element('button', 'ct-open block max-w-full truncate text-left font-medium');
    open.type = 'button';
    open.dataset.action = 'open';
    open.dataset.id = container.id;
    open.textContent = container.name || 'Sans nom';
    open.setAttribute('aria-haspopup', 'dialog');
    const image = element('p', 'flex min-w-0 items-center gap-2 text-xs text-faint');
    const badge = element('span', 'badge', 'Mise à jour');
    badge.title = 'Une version plus récente de cette image est publiée.';
    badge.dataset.statUpdate = container.id;
    badge.hidden = container.updateAvailable !== true;
    image.append(element('span', 'truncate font-mono', container.image), badge);
    titles.append(open, image);
    // No data-action: pinning is kept on this device, read-only accounts can use it too.
    const star = element('button', 'star btn btn-ghost btn-sm btn-icon ml-auto shrink-0');
    star.type = 'button';
    star.dataset.favorite = container.name || '';
    star.setAttribute('aria-pressed', String(favorite));
    star.setAttribute('aria-label', `Épingler ${container.name} en haut de la liste`);
    star.title = 'Épingler en haut de la liste';
    star.innerHTML =
        '<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z"/></svg>';
    // Selection for the bulk actions, which are all for administrators.
    const check = element('label', 'ct-check');
    check.dataset.admin = '';
    const box = element('input');
    box.type = 'checkbox';
    box.checked = selected;
    box.dataset.select = container.id;
    box.setAttribute('aria-label', `Sélectionner ${container.name}`);
    check.append(box);
    name.append(check, dot, titles, star);

    const status = element('p', 'ct-status status truncate text-[0.8125rem] text-muted', text);
    status.dataset.tone = tone;
    status.dataset.statStatus = container.id;

    const ports = element('div', 'ct-ports min-w-0');
    ports.append(createPorts(container.ports ?? [], { limit: 2, compact: true }));

    const ram = element('p', 'ct-ram num text-right text-[0.8125rem]', isRunning ? '' : '–');
    ram.dataset.statRam = container.id;
    ram.title = 'Mémoire utilisée';

    const disk = element('p', 'ct-disk num text-right text-[0.8125rem] text-muted');
    disk.dataset.statDisk = container.id;
    disk.title = 'Espace disque propre au conteneur';

    const actions = element('div', 'ct-actions flex items-center justify-end gap-1');
    const primary = isRunning
        ? actionButton('Arrêter', 'btn btn-secondary btn-sm', 'stop', container.id)
        : actionButton('Démarrer', 'btn btn-secondary btn-sm', 'start', container.id);
    const logs = actionButton('Logs', 'btn btn-ghost btn-sm', 'logs', container.id);
    primary.dataset.wide = '';
    logs.dataset.wide = '';
    const more = actionButton('', 'btn btn-ghost btn-sm btn-icon', 'menu', container.id);
    more.setAttribute('aria-label', `Plus d’actions pour ${container.name}`);
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', 'false');
    more.innerHTML = DOTS;
    actions.append(primary, logs, more);

    row.append(name, status, ports, ram, disk, actions);
    return row;
}

const CHEVRON =
    '<svg class="chevron h-3.5 w-3.5 shrink-0 text-faint" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

/**
 * The header of a Compose project: a button folding its containers away. `project` null is
 * the group of containers started without Compose.
 */
export function createGroupRow(project, collapsed, { actions = false } = {}) {
    const row = element('li', 'ct-group flex items-center');
    row.dataset.group = project ?? '';
    row.style.viewTransitionName = `group-${(project ?? 'none').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const button = element(
        'button',
        'flex min-w-0 flex-1 items-center gap-2.5 px-4 py-2 text-left',
    );
    button.type = 'button';
    button.dataset.toggleGroup = project ?? '';
    button.setAttribute('aria-expanded', String(!collapsed));
    button.innerHTML = CHEVRON;
    button.append(
        element('span', 'truncate text-sm font-medium', project ?? 'Sans projet Compose'),
        element('span', 'num ml-auto shrink-0 text-xs text-faint'),
    );
    row.append(button);
    if (actions) {
        const more = element('button', 'btn btn-ghost btn-sm btn-icon mr-2 shrink-0');
        more.type = 'button';
        more.dataset.projectMenu = project;
        more.dataset.admin = '';
        more.setAttribute('aria-label', `Actions sur le projet ${project}`);
        more.setAttribute('aria-haspopup', 'menu');
        more.setAttribute('aria-expanded', 'false');
        more.innerHTML = DOTS;
        row.append(more);
    }
    return row;
}

/** Writes "2 actifs sur 3" in a group header. */
export function setGroupCount(row, running, total) {
    row.querySelector('.num').textContent =
        `${running} ${running > 1 ? 'actifs' : 'actif'} sur ${total}`;
}

/**
 * The row shown when the list is empty or could not load, saying why and what to do. `action`
 * ({ label, onClick }) adds a button, such as "Réessayer".
 */
export function createEmptyRow(title, hint, action = null) {
    const row = element('li', 'px-4 py-12 text-center');
    row.id = 'empty-state-card';
    row.append(
        element('p', 'font-medium', title),
        element('p', 'mx-auto mt-1 max-w-md text-sm text-muted', hint),
    );
    if (action) {
        const button = element('button', 'btn btn-secondary btn-sm mt-4', action.label);
        button.type = 'button';
        button.addEventListener('click', action.onClick);
        row.append(button);
    }
    return row;
}

/** Marks a row as busy while an action runs on it. */
export function setRowBusy(row, busy) {
    if (!row) return;
    row.toggleAttribute('data-busy', busy);
    row.setAttribute('aria-busy', String(busy));
    row.querySelector('.dot')?.toggleAttribute('data-busy', busy);
    for (const button of row.querySelectorAll('.ct-actions button')) {
        button.disabled = busy;
    }
}
