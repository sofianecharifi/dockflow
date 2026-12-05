import { getContainers } from '../../api/containers.api.js';
import { bulkTargets, containerMatches, groupByProject } from '../../containers.js';
import { describeStatus, formatBytes } from '../../format.js';
import { createContainerRow, createEmptyRow, createGroupRow, setGroupCount } from '../row.js';

const COLLAPSED_KEY = 'dockflow_collapsed_projects';

export class ContainerGrid {
    constructor() {
        this.allContainers = [];
        this.latestStats = null;
        this.currentSearchTerm = '';
        this.currentFilter = 'all';
        this.collapsed = new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]'));

        this.grid = document.getElementById('containers-grid');
        this.summary = document.getElementById('containers-summary');
        this.searchInput = document.getElementById('container-search-input');
        this.filterGroup = document.getElementById('filter-btn-group');
        // Ids of the containers ticked for a bulk action.
        this.selected = new Set();
        this.bulkBar = document.getElementById('bulk-bar');
        this.selectMode = document.getElementById('select-mode-btn');

        this.initEvents();
    }

    initEvents() {
        this.searchInput?.addEventListener('input', (e) => {
            this.currentSearchTerm = e.target.value;
            this.applyFilters();
        });

        this.grid?.addEventListener('change', (e) => {
            const box = e.target.closest('input[data-select]');
            if (box) this.setSelected(box.dataset.select, box.checked);
        });
        this.bulkBar
            ?.querySelector('[data-bulk-clear]')
            .addEventListener('click', () => this.clearSelection());
        // On a phone, checkboxes only show in this mode, where a tap on a row ticks it.
        this.selectMode?.addEventListener('click', () => {
            const on = this.selectMode.getAttribute('aria-pressed') !== 'true';
            this.selectMode.setAttribute('aria-pressed', String(on));
            this.selectMode.textContent = on ? 'Terminer' : 'Sélectionner';
            this.grid.toggleAttribute('data-selecting', on);
            if (!on) this.clearSelection();
        });

        this.filterGroup?.addEventListener('click', (e) => {
            const button = e.target.closest('button[data-filter]');
            if (!button) return;
            for (const other of this.filterGroup.querySelectorAll('button')) {
                other.setAttribute('aria-pressed', String(other === button));
            }
            this.currentFilter = button.dataset.filter;
            this.applyFilters();
        });

        this.grid?.addEventListener('click', (e) => {
            const toggle = e.target.closest('button[data-toggle-group]');
            if (!toggle) return;
            const project = toggle.dataset.toggleGroup;
            if (this.collapsed.has(project)) this.collapsed.delete(project);
            else this.collapsed.add(project);
            localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...this.collapsed]));
            toggle.setAttribute('aria-expanded', String(!this.collapsed.has(project)));
            this.applyFilters();
        });
    }

    /** Loads the list over HTTP. Docker being down or the network failing is shown in place. */
    async fetchAndRender() {
        try {
            this.allContainers = await getContainers();
        } catch (error) {
            if (error.message === 'Session expirée') throw error;
            this.showError(error);
            return;
        }
        this.loaded = true;
        this.renderGrid();
    }

    showError(error) {
        this.grid.removeAttribute('aria-busy');
        if (this.summary) this.summary.textContent = '\u00a0';
        const dockerDown = error.code === 'docker_unavailable';
        this.grid.replaceChildren(
            createEmptyRow(
                dockerDown ? 'Docker ne répond pas' : 'La liste n’a pas pu être chargée',
                dockerDown
                    ? 'DockFlow tourne, mais le service Docker du serveur est arrêté ou inaccessible. Relancez-le (systemctl start docker), la liste reviendra seule.'
                    : 'Le serveur DockFlow n’a pas répondu. Vérifiez votre connexion, puis réessayez.',
                { label: 'Réessayer', onClick: () => this.fetchAndRender() },
            ),
        );
    }

    renderGrid() {
        if (!this.grid) return;
        const groups = groupByProject([...this.allContainers]);
        // Without any Compose project, a single header would only add noise.
        const showHeaders = groups.some((group) => group.project !== null);
        const nodes = [];
        for (const { project, containers } of groups) {
            if (showHeaders) nodes.push(createGroupRow(project, this.collapsed.has(project ?? '')));
            for (const container of containers) {
                const row = createContainerRow(container, this.selected.has(container.id));
                // Stats pushed before this render (socket faster than the REST call) are not lost.
                const stats = this.latestStats?.get(container.id);
                if (stats) this.fillStats(row, stats);
                nodes.push(row);
            }
        }
        // The first list after the skeleton fades in row by row; later renders stay still.
        if (this.grid.hasAttribute('aria-busy')) {
            for (const [i, node] of nodes.entries()) {
                node.style.setProperty('--enter-index', Math.min(i, 12));
            }
            this.grid.dataset.entering = '';
            setTimeout(() => {
                delete this.grid.dataset.entering;
            }, 900);
        }
        this.grid.replaceChildren(...nodes);
        this.grid.removeAttribute('aria-busy');
        // Running dots light up one after the other on the first load (see .boot in the CSS).
        let index = 0;
        for (const dot of this.grid.querySelectorAll('.ct-row .dot[data-tone="run"]')) {
            dot.style.setProperty('--boot-index', index++);
        }
        // Keep the open container highlighted across re-renders.
        if (this.panel?.currentId) this.panel.markRow(this.panel.currentId);
        this.updateSummary();
        // Containers that are gone leave the selection.
        for (const id of this.selected) {
            if (!this.allContainers.some((c) => c.id === id)) this.selected.delete(id);
        }
        this.updateSelection();
        this.applyFilters(true);
    }

    isSelecting() {
        return this.grid.hasAttribute('data-selecting');
    }

    setSelected(id, selected) {
        if (selected) this.selected.add(id);
        else this.selected.delete(id);
        const box = this.grid.querySelector(`input[data-select="${id}"]`);
        if (box) box.checked = selected;
        this.updateSelection();
    }

    clearSelection() {
        for (const id of [...this.selected]) this.setSelected(id, false);
    }

    /** Shows the bulk bar while something is selected, each action enabled if it applies. */
    updateSelection() {
        if (!this.bulkBar) return;
        const count = this.selected.size;
        this.bulkBar.hidden = count === 0;
        this.bulkBar.querySelector('[data-bulk-count]').textContent =
            `${count} sélectionné${count > 1 ? 's' : ''}`;
        for (const button of this.bulkBar.querySelectorAll('button[data-bulk]')) {
            button.disabled = !bulkTargets(this.allContainers, this.selected, button.dataset.bulk)
                .length;
        }
    }

    updateSummary() {
        if (!this.summary) return;
        const total = this.allContainers.length;
        const running = this.allContainers.filter((c) => c.state === 'running').length;
        const updates = this.allContainers.filter((c) => c.updateAvailable === true).length;
        this.summary.textContent =
            total === 0
                ? 'Aucun conteneur'
                : `${total} au total, ${running} ${running > 1 ? 'actifs' : 'actif'}` +
                  (updates
                      ? `, ${updates} mise${updates > 1 ? 's' : ''} à jour disponible${updates > 1 ? 's' : ''}`
                      : '');
    }

    applyFilters(skipAnimation = false) {
        if (!this.grid) return;
        // Rows move to their new places with a native view transition where available
        // (each row has its own view-transition-name); elsewhere they simply jump.
        // Never under an open dialog: view-transition snapshots paint above the top layer,
        // so the list would flash over the terminal or logs for the transition's duration.
        const animate =
            !skipAnimation &&
            document.startViewTransition &&
            !document.querySelector('dialog[open]') &&
            !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (animate) {
            const transition = document.startViewTransition(() => this.updateVisibility());
            // A skipped transition (tab hidden, another one started) is not an error.
            transition.ready.catch(() => {});
        } else {
            this.updateVisibility();
        }
    }

    matchesFilters(container) {
        const isRunning = container.state === 'running';
        return (
            containerMatches(container, this.currentSearchTerm) &&
            (this.currentFilter === 'all' ||
                (this.currentFilter === 'running' && isRunning) ||
                (this.currentFilter === 'stopped' && !isRunning))
        );
    }

    updateVisibility() {
        const byId = new Map(this.allContainers.map((c) => [c.id, c]));
        const groups = new Map();
        let visibleCount = 0;

        for (const row of this.grid.querySelectorAll('[data-container-id]')) {
            const container = byId.get(row.dataset.containerId);
            const project = row.dataset.project;
            const group = groups.get(project) ?? { matching: 0, running: 0, total: 0 };
            groups.set(project, group);
            group.total++;
            if (container?.state === 'running') group.running++;

            const matches = container ? this.matchesFilters(container) : false;
            if (matches) {
                group.matching++;
                visibleCount++;
            }
            row.hidden = !matches || this.collapsed.has(project);
        }

        for (const header of this.grid.querySelectorAll('[data-group]')) {
            const group = groups.get(header.dataset.group);
            header.hidden = !group?.matching;
            if (group) setGroupCount(header, group.running, group.total);
        }

        this.grid.querySelector('#empty-state-card')?.remove();
        if (visibleCount > 0) return;
        this.grid.append(
            this.allContainers.length === 0
                ? createEmptyRow(
                      'Aucun conteneur sur ce serveur',
                      'Les conteneurs créés avec Docker apparaîtront ici dès leur création.',
                  )
                : createEmptyRow(
                      'Aucun conteneur ne correspond',
                      'Modifiez la recherche ou choisissez « Tous ».',
                  ),
        );
    }

    /** Applies a stats push: new or removed containers re-render the list, others update. */
    updateInPlace(containers) {
        if (!this.grid) return;
        this.latestStats = new Map(containers.map((c) => [c.id, c]));

        const ids = (list) =>
            list
                .map((c) => `${c.id}:${c.project}`)
                .sort()
                .join(',');
        if (ids(this.allContainers) !== ids(containers)) {
            // The push carries everything a row needs: no extra request.
            const removed = this.allContainers.filter(
                (c) => !containers.some((n) => n.id === c.id),
            );
            this.allContainers = containers;
            this.loaded = true;
            for (const container of removed) this.panel?.removed(container.id);
            // A container created or removed is rare and worth showing: rows make room or
            // close the gap. Never under a dialog (snapshots would paint over it).
            const animate =
                document.startViewTransition &&
                !document.querySelector('dialog[open]') &&
                !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
                this.grid.querySelector('.ct-row');
            if (animate)
                document.startViewTransition(() => this.renderGrid()).ready.catch(() => {});
            else this.renderGrid();
            return;
        }

        let changed = false;
        for (const container of containers) {
            const index = this.allContainers.findIndex((c) => c.id === container.id);
            const previous = this.allContainers[index];
            if (
                previous.state !== container.state ||
                previous.updateAvailable !== container.updateAvailable
            ) {
                changed = true;
            }
            this.allContainers[index] = { ...previous, ...container };

            let row = this.grid.querySelector(`[data-container-id="${container.id}"]`);
            if (!row) continue;
            if (row.dataset.currentState !== container.state) {
                // Running and stopped rows offer different actions: rebuild the row.
                const newRow = createContainerRow(container, this.selected.has(container.id));
                newRow.hidden = row.hidden;
                newRow.dataset.changed = '';
                row.replaceWith(newRow);
                row = newRow;
            }
            this.fillStats(row, container);
            this.panel?.update(this.allContainers[index]);
        }
        if (changed) {
            this.updateSummary();
            this.updateSelection();
            // Live data does not animate: a container stuck in a restart loop changes state
            // on almost every push, which would start a view transition every few seconds.
            this.applyFilters(true);
        }
    }

    fillStats(row, container) {
        const isRunning = container.state === 'running';
        const { text, tone } = describeStatus(container.state, container.status);

        const status = row.querySelector('[data-stat-status]');
        if (status) {
            status.textContent = text;
            status.dataset.tone = tone;
        }
        const dot = row.querySelector('[data-stat-dot]');
        if (dot) dot.dataset.tone = tone;

        const ram = row.querySelector('[data-stat-ram]');
        if (ram) ram.textContent = isRunning ? formatBytes(container.ramUsage) : '–';

        const disk = row.querySelector('[data-stat-disk]');
        if (disk && container.sizeRw !== undefined)
            disk.textContent = formatBytes(container.sizeRw);

        const update = row.querySelector('[data-stat-update]');
        if (update) update.hidden = container.updateAvailable !== true;
    }
}
