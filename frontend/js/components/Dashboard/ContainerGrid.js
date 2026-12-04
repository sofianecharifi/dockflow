import { getContainers } from '../../api/containers.api.js';
import { createContainerCard, createEmptyStateCard } from '../card.js';

export class ContainerGrid {
    constructor() {
        this.allContainers = [];
        this.currentSearchTerm = '';
        this.currentFilter = 'all';

        this.grid = document.getElementById('containers-grid');
        this.searchInput = document.getElementById('container-search-input');
        this.filterGroup = document.getElementById('filter-btn-group');

        this.initEvents();
    }

    initEvents() {
        if (this.searchInput) {
            this.searchInput.addEventListener('input', (e) => {
                this.currentSearchTerm = e.target.value;
                this.applyFilters();
            });
        }

        if (this.filterGroup) {
            const filterBtns = this.filterGroup.querySelectorAll('button');
            filterBtns.forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    filterBtns.forEach((b) => {
                        b.classList.remove('bg-slate-700', 'text-white', 'shadow-sm');
                        b.classList.add('text-slate-400');
                    });

                    const clickedBtn = e.target;
                    clickedBtn.classList.remove('text-slate-400');
                    clickedBtn.classList.add('bg-slate-700', 'text-white', 'shadow-sm');

                    this.currentFilter = clickedBtn.dataset.filter;
                    this.applyFilters();
                });
            });
        }
    }

    async fetchAndRender() {
        this.allContainers = await getContainers();
        this.renderGrid();
    }

    renderGrid() {
        if (!this.grid) return;

        this.grid.replaceChildren();

        this.allContainers.forEach((container, index) => {
            const card = createContainerCard(container);
            // Staggered entrance. The class is removed afterwards: a finished animation
            // would otherwise keep overriding the hover transform.
            card.classList.add('animate-card-in');
            card.style.animationDelay = `${Math.min(index, 10) * 50}ms`;
            card.addEventListener(
                'animationend',
                () => {
                    card.classList.remove('animate-card-in');
                    card.style.animationDelay = '';
                },
                { once: true },
            );
            // Stats pushed before this render (socket faster than the REST call) are not lost.
            const stats = this.latestStats?.get(container.id);
            if (stats) this.fillStats(card, stats);
            this.grid.appendChild(card);
        });

        this.applyFilters(true);
    }

    applyFilters(skipAnimation = false) {
        if (!this.grid) return;
        // Cards move to their new places with a native view transition where available
        // (each card has its own view-transition-name); elsewhere they simply jump.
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
        const search = this.currentSearchTerm.toLowerCase();

        for (const card of this.grid.querySelectorAll('[data-container-id]')) {
            const container = this.allContainers.find((c) => c.id === card.dataset.containerId);
            if (!container) continue;

            const isRunning = container.state === 'running';
            const visible =
                (container.name || '').toLowerCase().includes(search) &&
                (this.currentFilter === 'all' ||
                    (this.currentFilter === 'running' && isRunning) ||
                    (this.currentFilter === 'stopped' && !isRunning));
            card.classList.toggle('hidden', !visible);
            if (visible) visibleCount++;
        }

        let emptyStateCard = this.grid.querySelector('#empty-state-card');
        if (visibleCount > 0) {
            emptyStateCard?.classList.add('hidden');
            return;
        }
        const message =
            this.allContainers.length === 0
                ? 'Aucune application détectée'
                : 'Aucune application ne correspond à vos critères';
        if (!emptyStateCard) {
            emptyStateCard = createEmptyStateCard(message);
            emptyStateCard.id = 'empty-state-card';
            this.grid.appendChild(emptyStateCard);
        } else {
            const p = emptyStateCard.querySelector('p');
            if (p) p.textContent = message;
            emptyStateCard.classList.remove('hidden');
        }
    }

    /** Applies a stats push: new or removed containers re-render the grid, others update. */
    updateInPlace(containers) {
        if (!this.grid) return;
        this.latestStats = new Map(containers.map((c) => [c.id, c]));

        const ids = (list) =>
            list
                .map((c) => c.id)
                .sort()
                .join(',');
        if (ids(this.allContainers) !== ids(containers)) {
            // The push carries everything a card needs: no extra request.
            this.allContainers = containers;
            this.renderGrid();
            return;
        }

        let stateChanged = false;
        for (const container of containers) {
            const index = this.allContainers.findIndex((c) => c.id === container.id);
            if (this.allContainers[index].state !== container.state) stateChanged = true;
            this.allContainers[index] = { ...this.allContainers[index], ...container };

            let card = this.grid.querySelector(`[data-container-id="${container.id}"]`);
            if (!card) continue;
            if (card.dataset.currentState !== container.state) {
                const newCard = createContainerCard(container);
                card.replaceWith(newCard);
                card = newCard;
            }
            this.fillStats(card, container);
        }
        if (stateChanged) this.applyFilters();
    }

    fillStats(card, container) {
        const isRunning = container.state === 'running';
        const ramEl = card.querySelector(`[data-stat-ram="${container.id}"]`);
        if (ramEl) {
            ramEl.classList.remove('animate-pulse');
            ramEl.textContent = isRunning ? this.formatBytes(container.ramUsage) : '0 B';
        }

        const diskEl = card.querySelector(`[data-stat-disk="${container.id}"]`);
        if (diskEl) {
            diskEl.classList.remove('animate-pulse');
            diskEl.textContent = this.formatBytes(container.sizeRw);
        }

        const statusEl = card.querySelector(`[data-stat-status="${container.id}"]`);
        if (statusEl) {
            statusEl.textContent = container.status || (isRunning ? 'En ligne' : 'Stoppé');
            statusEl.className = `text-sm font-medium ${isRunning ? 'text-emerald-400' : 'text-red-400'}`;
        }

        const badgeDot = card.querySelector('.relative.inline-flex.rounded-full.h-3.w-3');
        const badgePing = card.querySelector('.animate-ping');

        if (isRunning) {
            if (badgeDot)
                badgeDot.className = 'relative inline-flex rounded-full h-3 w-3 bg-emerald-500';
            if (!badgePing && badgeDot) {
                const newPing = document.createElement('span');
                newPing.className =
                    'animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75';
                badgeDot.parentElement.insertBefore(newPing, badgeDot);
            }
        } else {
            if (badgeDot)
                badgeDot.className = 'relative inline-flex rounded-full h-3 w-3 bg-red-500';
            if (badgePing) badgePing.remove();
        }
    }

    formatBytes(bytes) {
        if (bytes === 0 || !bytes) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return `${parseFloat((bytes / k ** i).toFixed(2))} ${sizes[i]}`;
    }
}
