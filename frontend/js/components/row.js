import { describeStatus } from '../format.js';

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function actionButton(label, className, action, id) {
    const button = element('button', className, label);
    button.type = 'button';
    button.dataset.action = action;
    button.dataset.id = id;
    return button;
}

/**
 * One container as a list row. The stat cells (data-stat-*) start empty and are filled by
 * ContainerGrid.fillStats as soon as a stats push arrives.
 */
export function createContainerRow(container) {
    const isRunning = container.state === 'running';
    const { text, tone } = describeStatus(container.state, container.status);

    const row = element('li', 'ct-row ct-grid px-4 py-3');
    row.style.viewTransitionName = `ct-${container.id}`;
    row.dataset.containerId = container.id;
    row.dataset.containerName = container.name || '';
    row.dataset.currentState = container.state;
    row.dataset.project = container.project ?? '';

    const name = element('div', 'ct-name flex min-w-0 items-baseline gap-3');
    const dot = element('span', 'dot');
    dot.dataset.tone = tone;
    dot.dataset.statDot = container.id;
    const titles = element('div', 'min-w-0');
    const image = element('p', 'mt-0.5 flex min-w-0 items-center gap-2 text-xs text-faint');
    const badge = element('span', 'badge', 'Mise à jour');
    badge.title = 'Une version plus récente de cette image est publiée.';
    badge.dataset.statUpdate = container.id;
    badge.hidden = container.updateAvailable !== true;
    image.append(element('span', 'truncate font-mono', container.image), badge);
    titles.append(element('p', 'truncate font-medium', container.name || 'Sans nom'), image);
    name.append(dot, titles);

    const status = element('p', 'ct-status status text-sm text-muted', text);
    status.dataset.tone = tone;
    status.dataset.statStatus = container.id;

    const ram = element('p', 'ct-ram num text-right text-sm', isRunning ? '' : '–');
    ram.dataset.statRam = container.id;
    ram.title = 'Mémoire utilisée';

    const disk = element('p', 'ct-disk num text-right text-sm text-muted');
    disk.dataset.statDisk = container.id;
    disk.title = 'Espace disque propre au conteneur';

    const actions = element('div', 'ct-actions flex gap-1 md:justify-end');
    actions.append(
        isRunning
            ? actionButton('Arrêter', 'btn btn-secondary btn-sm', 'stop', container.id)
            : actionButton('Démarrer', 'btn btn-secondary btn-sm', 'start', container.id),
        actionButton('Logs', 'btn btn-ghost btn-sm', 'logs', container.id),
    );
    const more = actionButton('', 'btn btn-ghost btn-sm btn-icon', 'menu', container.id);
    more.setAttribute('aria-label', `Plus d’actions pour ${container.name}`);
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', 'false');
    more.innerHTML =
        '<svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="19" cy="12" r="1.75"/></svg>';
    actions.append(more);

    row.append(name, status, ram, disk, actions);
    return row;
}

const CHEVRON =
    '<svg class="chevron h-3.5 w-3.5 shrink-0 text-faint" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

/**
 * The header of a Compose project: a button folding its containers away. `project` null is
 * the group of containers started without Compose.
 */
export function createGroupRow(project, collapsed) {
    const row = element('li', 'ct-group');
    row.dataset.group = project ?? '';
    row.style.viewTransitionName = `group-${(project ?? 'none').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const button = element('button', 'flex w-full items-center gap-2.5 px-4 py-2 text-left');
    button.type = 'button';
    button.dataset.toggleGroup = project ?? '';
    button.setAttribute('aria-expanded', String(!collapsed));
    button.innerHTML = CHEVRON;
    button.append(
        element('span', 'truncate text-sm font-medium', project ?? 'Sans projet Compose'),
        element('span', 'num ml-auto shrink-0 text-xs text-faint'),
    );
    row.append(button);
    return row;
}

/** Writes "2 actifs sur 3" in a group header. */
export function setGroupCount(row, running, total) {
    row.querySelector('.num').textContent =
        `${running} ${running > 1 ? 'actifs' : 'actif'} sur ${total}`;
}

/** The row shown when the list is empty, saying why and what to do. */
export function createEmptyRow(title, hint) {
    const row = element('li', 'px-4 py-10 text-center');
    row.id = 'empty-state-card';
    row.append(element('p', 'font-medium', title), element('p', 'mt-1 text-sm text-muted', hint));
    return row;
}

/** Marks a row as busy while an action runs on it. */
export function setRowBusy(row, busy) {
    if (!row) return;
    row.toggleAttribute('data-busy', busy);
    row.setAttribute('aria-busy', String(busy));
    for (const button of row.querySelectorAll('button')) {
        button.disabled = busy;
    }
}
