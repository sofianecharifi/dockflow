import { getContainers } from '../../api/containers.api.js';
import { describeStatus, formatBytes } from '../../format.js';
import { createContainerRow, createEmptyRow } from '../row.js';

export class ContainerGrid {
    constructor() {
        this.allContainers = [];
        this.latestStats = null;
        this.currentSearchTerm = '';
        this.currentFilter = 'all';

        this.grid = document.getElementById('containers-grid');
        this.summary = document.getElementById('containers-summary');
        this.searchInput = document.getElementById('container-search-input');
        this.filterGroup = document.getElementById('filter-btn-group');

        this.initEvents();
    }

    initEvents() {
        this.searchInput?.addEventListener('input', (e) => {
            this.currentSearchTerm = e.target.value;
            this.applyFilters();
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
    }

    async fetchAndRender() {
        this.allContainers = await getContainers();
        this.renderGrid();
    }

    renderGrid() {
        if (!this.grid) return;
        // Running containers first, then by name: what needs attention is at the top.
        const sorted = [...this.allContainers].sort(
            (a, b) =>
                (b.state === 'running') - (a.state === 'running') ||
                (a.name || '').localeCompare(b.name || ''),
        );
        this.grid.replaceChildren(
            ...sorted.map((container) => {
                const row = createContainerRow(container);
                // Stats pushed before this render (socket faster than the REST call) are not lost.
                const stats = this.latestStats?.get(container.id);
                if (stats) this.fillStats(row, stats);
                return row;
            }),
        );
        this.updateSummary();
        this.applyFilters(true);
    }

    updateSummary() {
        if (!this.summary) return;
        const total = this.allContainers.length;
        const running = this.allContainers.filter((c) => c.state === 'running').length;
        this.summary.textContent =
            total === 0
                ? 'Aucun conteneur'
                : `${total} au total, ${running} ${running > 1 ? 'actifs' : 'actif'}`;
    }

    applyFilters(skipAnimation = false) {
        if (!this.grid) return;
        // Rows move to their new places with a native view transition where available
        // (each row has its own view-transition-name); elsewhere they simply jump.
        const animate =
            !skipAnimation &&
            document.startViewTransition &&
            !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (animate) {
            document.startViewTransition(() => this.updateVisibility());
        } else {
            this.updateVisibility();
        }
    }

    updateVisibility() {
        let visibleCount = 0;
        const search = this.currentSearchTerm.trim().toLowerCase();

        for (const row of this.grid.querySelectorAll('[data-container-id]')) {
            const isRunning = row.dataset.currentState === 'running';
            const visible =
                row.dataset.containerName.toLowerCase().includes(search) &&
                (this.currentFilter === 'all' ||
                    (this.currentFilter === 'running' && isRunning) ||
                    (this.currentFilter === 'stopped' && !isRunning));
            row.hidden = !visible;
            if (visible) visibleCount++;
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
                .map((c) => c.id)
                .sort()
                .join(',');
        if (ids(this.allContainers) !== ids(containers)) {
            // The push carries everything a row needs: no extra request.
            this.allContainers = containers;
            this.renderGrid();
            return;
        }

        let stateChanged = false;
        for (const container of containers) {
            const index = this.allContainers.findIndex((c) => c.id === container.id);
            if (this.allContainers[index].state !== container.state) stateChanged = true;
            this.allContainers[index] = { ...this.allContainers[index], ...container };

            let row = this.grid.querySelector(`[data-container-id="${container.id}"]`);
            if (!row) continue;
            if (row.dataset.currentState !== container.state) {
                // Running and stopped rows offer different actions: rebuild the row.
                const newRow = createContainerRow(container);
                row.replaceWith(newRow);
                row = newRow;
            }
            this.fillStats(row, container);
        }
        if (stateChanged) {
            this.updateSummary();
            this.applyFilters();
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
    }
}
