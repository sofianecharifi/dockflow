import '../theme.js';
import { apiJson } from '../api/api.js';
import { clearToken, fetchUserProfile, getToken } from '../auth.store.js';
import { initHeader, setHeaderUser } from '../components/header.js';
import { showHttpsWarning } from '../components/https-warning.js';
import { setReachable, watchConnection } from '../components/offline.js';
import { showToast } from '../components/toast.js';
import { formatBytes, formatDay, formatTime } from '../format.js';
import { linePath, nearestIndex, niceBytes, niceCeil, timeTicks } from '../metrics-chart.js';

showHttpsWarning();

// Eight hues stepped for the dark surface, checked for colour-blind separation. A container
// keeps its colour while it stays selected; a ninth would not be told apart, so 8 is the cap.
const COLORS = [
    '#338ced',
    '#e76624',
    '#00a888',
    '#d28e05',
    '#e24d8b',
    '#0aac23',
    '#9887ef',
    '#eb6263',
];
const MAX_SERIES = COLORS.length;
const DEFAULT_SERIES = 5;
const RANGE_SECONDS = { '1h': 3600, '24h': 86400, '7d': 7 * 86400 };
const RANGE_WORDS = {
    '1h': 'la dernière heure',
    '24h': 'les dernières 24 h',
    '7d': 'les 7 derniers jours',
};
const REFRESH_MS = 60_000;
const RETRY_MS = 5000;
const HEIGHT = 168;
const MARGIN = { top: 10, right: 10, bottom: 24, left: 60 };
const SVG = 'http://www.w3.org/2000/svg';

const percent = (v) => `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
const METRICS = [
    {
        key: 'cpu',
        title: 'Processeur',
        unit: 'part de toute la machine',
        format: percent,
        top: niceCeil,
    },
    {
        key: 'ram',
        title: 'Mémoire',
        unit: 'utilisée par le conteneur',
        format: formatBytes,
        top: niceBytes,
    },
    {
        key: 'disk',
        title: 'Disque',
        unit: 'écrit dans le conteneur, hors volumes',
        top: niceBytes,
        format: formatBytes,
    },
];

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function svg(tag, attributes = {}) {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
}

const mean = (values) => {
    const known = values.filter((v) => v !== null);
    return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};
const peak = (values) => {
    const known = values.filter((v) => v !== null);
    return known.length ? Math.max(...known) : null;
};
const last = (values) => values.findLast((v) => v !== null) ?? null;

class ResourcesPage {
    constructor() {
        const params = new URLSearchParams(window.location.search);
        this.range = RANGE_SECONDS[params.get('r')] ? params.get('r') : '24h';
        this.requested = params.get('c')?.split(',').filter(Boolean) ?? null;
        // name → colour slot, in the order containers were picked.
        this.selected = new Map();
        this.data = null;
        this.charts = document.getElementById('charts');
        this.picker = document.getElementById('picker');
        this.tooltip = document.getElementById('chart-tooltip');

        initHeader();
        watchConnection([document.querySelector('main')]);
        this.initRange();
        this.picker.addEventListener('click', (event) => {
            const chip = event.target.closest('button[data-name]');
            if (chip) this.toggle(chip.dataset.name);
        });
        // Height changes (the charts themselves) must not rebuild the charts.
        let lastWidth = 0;
        new ResizeObserver(() => {
            if (this.charts.clientWidth === lastWidth) return;
            lastWidth = this.charts.clientWidth;
            this.renderCharts();
        }).observe(this.charts);
        // On touch there is no pointerleave: a tap outside the charts closes the tooltip.
        document.addEventListener('pointerdown', (event) => {
            if (!event.target.closest('.chart-plot')) this.hideHover();
        });
        this.load();
        setInterval(() => this.load(), REFRESH_MS);
        fetchUserProfile()
            .then(setHeaderUser)
            .catch((error) => {
                if (error.message === 'Session expirée') {
                    clearToken();
                    window.location.href = 'login.html';
                }
            });
    }

    initRange() {
        const group = document.getElementById('range');
        for (const button of group.querySelectorAll('button')) {
            button.setAttribute('aria-pressed', String(button.dataset.range === this.range));
        }
        group.addEventListener('click', (event) => {
            const button = event.target.closest('button[data-range]');
            if (!button || button.dataset.range === this.range) return;
            for (const other of group.querySelectorAll('button')) {
                other.setAttribute('aria-pressed', String(other === button));
            }
            this.range = button.dataset.range;
            this.saveState();
            this.load();
        });
    }

    async load() {
        try {
            this.data = await apiJson(`/api/containers/history?range=${this.range}`);
        } catch (error) {
            // fetch only throws a TypeError when no answer came back: the server is out of reach.
            if (error instanceof TypeError || !navigator.onLine) {
                setReachable(false);
                // Retry sooner than the regular refresh, once at a time.
                this.retry ??= setTimeout(() => {
                    this.retry = null;
                    this.load();
                }, RETRY_MS);
                // The banner says it: the charts already shown stay, greyed out.
                if (this.data) return;
            }
            // A failed background refresh keeps the charts already shown.
            if (this.data) {
                showToast(`L’historique n’a pas pu être actualisé : ${error.message}`, 'error');
                return;
            }
            this.charts.removeAttribute('aria-busy');
            this.charts.replaceChildren(
                element(
                    'p',
                    'py-10 text-center text-sm text-muted',
                    `L’historique n’a pas pu être chargé : ${error.message}`,
                ),
            );
            return;
        }
        setReachable(true);
        this.data.end = Math.floor(Date.now() / 1000);
        this.pickDefaults();
        this.render();
    }

    /**
     * Once, at the first load with data: the containers of the link, or the heaviest in memory.
     * Later the selection is the user's, kept even for containers missing from a range.
     */
    pickDefaults() {
        if (this.initialized || !this.data.series.length) return;
        this.initialized = true;
        const names = new Set(this.data.series.map((s) => s.name));
        const wanted = this.requested?.filter((name) => names.has(name));
        const initial = wanted?.length
            ? wanted
            : [...this.data.series]
                  .sort((a, b) => (mean(b.ram) ?? 0) - (mean(a.ram) ?? 0))
                  .slice(0, DEFAULT_SERIES)
                  .map((s) => s.name);
        for (const name of initial.slice(0, MAX_SERIES)) this.add(name);
    }

    add(name) {
        const used = new Set(this.selected.values());
        const slot = COLORS.findIndex((_, i) => !used.has(i));
        if (slot !== -1) this.selected.set(name, slot);
    }

    toggle(name) {
        if (this.selected.has(name)) this.selected.delete(name);
        else this.add(name);
        this.saveState();
        this.render();
    }

    saveState() {
        const params = new URLSearchParams({ r: this.range });
        if (this.selected.size) params.set('c', [...this.selected.keys()].join(','));
        history.replaceState(null, '', `?${params}`);
    }

    render() {
        this.renderPicker();
        this.renderCharts();
        this.renderSummary();
    }

    renderPicker() {
        const full = this.selected.size >= MAX_SERIES;
        // Selected containers with no sample in this range stay listed, so they can be removed.
        const names = new Set([...this.data.series.map((s) => s.name), ...this.selected.keys()]);
        document.getElementById('picker-count').textContent = names.size
            ? `(${this.selected.size} sur ${MAX_SERIES} au plus)`
            : '';
        this.picker.replaceChildren(
            ...[...names].map((name) => {
                const chip = element('button', 'chip');
                chip.type = 'button';
                chip.dataset.name = name;
                const on = this.selected.has(name);
                chip.setAttribute('aria-pressed', String(on));
                const swatch = element('span', 'chip-swatch');
                if (on) swatch.style.background = COLORS[this.selected.get(name)];
                chip.append(swatch, name);
                if (full && !on) {
                    chip.disabled = true;
                    chip.title = `${MAX_SERIES} conteneurs au plus : retirez-en un pour en ajouter un autre.`;
                }
                return chip;
            }),
        );
    }

    /** The selected series, in picking order, with their colour. */
    shown() {
        const byName = new Map(this.data.series.map((s) => [s.name, s]));
        return [...this.selected]
            .filter(([name]) => byName.has(name))
            .map(([name, slot]) => ({ ...byName.get(name), color: COLORS[slot] }));
    }

    renderCharts() {
        if (!this.data) return;
        // The crosshair and tooltip belong to the charts being replaced.
        this.hideHover();
        this.charts.removeAttribute('aria-busy');
        if (!this.data.series.length) {
            this.charts.replaceChildren(
                element(
                    'p',
                    'rounded-md border border-line py-10 text-center text-sm text-muted',
                    'Pas encore de mesure. DockFlow en prend une par minute pour chaque conteneur en marche : revenez dans quelques minutes.',
                ),
            );
            return;
        }
        const series = this.shown();
        if (!series.length) {
            this.charts.replaceChildren(
                element(
                    'p',
                    'rounded-md border border-line py-10 text-center text-sm text-muted',
                    this.selected.size
                        ? `Aucune mesure de ces conteneurs sur ${RANGE_WORDS[this.range]}.`
                        : 'Choisissez au moins un conteneur à afficher.',
                ),
            );
            return;
        }
        const width = this.charts.clientWidth;
        const { ts, interval, end } = this.data;
        const start = end - RANGE_SECONDS[this.range];
        const plotWidth = width - MARGIN.left - MARGIN.right;
        const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
        const xOf = (t) => MARGIN.left + ((t - start) / (end - start)) * plotWidth;
        const ticks = timeTicks(start, end, this.range);
        const tickLabel = (t) =>
            this.range === '7d'
                ? formatDay(t * 1000).replace(/^(\S+ \d+).*/, '$1')
                : formatTime(t * 1000);

        this.crosshairs = [];
        this.xOf = xOf;
        this.charts.replaceChildren(
            ...METRICS.map((metric) => {
                const top = metric.top(
                    Math.max(...series.flatMap((s) => s[metric.key].filter((v) => v !== null)), 0),
                );
                const yOf = (v) => MARGIN.top + plotHeight - (v / top) * plotHeight;
                const section = element('section');
                const heading = element(
                    'div',
                    'mb-1.5 flex flex-wrap items-baseline justify-between gap-x-4',
                );
                heading.append(
                    element('h2', 'text-sm font-medium', metric.title),
                    element('p', 'text-xs text-faint', metric.unit),
                );

                const plot = svg('svg', {
                    class: 'chart-plot',
                    width,
                    height: HEIGHT,
                    role: 'img',
                    'aria-label': `${metric.title} de ${series.map((s) => s.name).join(', ')} sur ${RANGE_WORDS[this.range]}`,
                });
                for (const value of [0, top / 2, top]) {
                    const y = yOf(value).toFixed(1);
                    plot.append(
                        svg('line', {
                            class: 'chart-grid',
                            x1: MARGIN.left,
                            x2: width - MARGIN.right,
                            y1: y,
                            y2: y,
                        }),
                    );
                    const label = svg('text', {
                        class: 'chart-label',
                        x: MARGIN.left - 8,
                        y,
                        'text-anchor': 'end',
                        'dominant-baseline': 'middle',
                    });
                    label.textContent = metric.format(value);
                    plot.append(label);
                }
                for (const t of ticks) {
                    // A label at the very edge is anchored inside the chart, not cut in half.
                    const x = xOf(t);
                    const anchor =
                        x > width - MARGIN.right - 24
                            ? 'end'
                            : x < MARGIN.left + 24
                              ? 'start'
                              : 'middle';
                    const label = svg('text', {
                        class: 'chart-label',
                        x: x.toFixed(1),
                        y: HEIGHT - 6,
                        'text-anchor': anchor,
                    });
                    label.textContent = tickLabel(t);
                    plot.append(label);
                }
                // Lines stay inside the plot area, off the axis labels.
                const clip = svg('clipPath', { id: `clip-${metric.key}` });
                clip.append(
                    svg('rect', {
                        x: MARGIN.left,
                        y: 0,
                        width: plotWidth,
                        height: MARGIN.top + plotHeight + 2,
                    }),
                );
                plot.append(clip);
                for (const s of series) {
                    plot.append(
                        svg('path', {
                            class: 'chart-line',
                            'clip-path': `url(#clip-${metric.key})`,
                            stroke: s.color,
                            d: linePath(ts, s[metric.key], (i) => xOf(ts[i]), yOf, interval * 2.5),
                        }),
                    );
                }
                const crosshair = svg('line', {
                    class: 'chart-crosshair',
                    y1: MARGIN.top,
                    y2: MARGIN.top + plotHeight,
                    visibility: 'hidden',
                });
                plot.append(crosshair);
                this.crosshairs.push(crosshair);

                const point = (event) => this.hover(event, plot, start, end, plotWidth);
                plot.addEventListener('pointermove', point);
                plot.addEventListener('pointerdown', point);
                plot.addEventListener('pointerleave', () => this.hideHover());
                plot.addEventListener('pointercancel', () => this.hideHover());
                section.append(heading, plot);
                return section;
            }),
        );
    }

    /** Crosshair on all three charts at the nearest sample, and every value at that time. */
    hover(event, plot, start, end, plotWidth) {
        const { ts } = this.data;
        const box = plot.getBoundingClientRect();
        const t = start + ((event.clientX - box.left - MARGIN.left) / plotWidth) * (end - start);
        const i = nearestIndex(ts, t);
        if (i === -1 || t < start || t > end) {
            this.hideHover();
            return;
        }
        const x = this.xOf(ts[i]).toFixed(1);
        for (const line of this.crosshairs) {
            line.setAttribute('x1', x);
            line.setAttribute('x2', x);
            line.setAttribute('visibility', 'visible');
        }
        const when = ts[i] * 1000;
        const rows = this.shown()
            .map((s) => ({ ...s, values: METRICS.map((m) => s[m.key][i]) }))
            .sort((a, b) => (b.values[1] ?? -1) - (a.values[1] ?? -1));
        const table = element('table');
        const head = element('tr');
        head.append(
            element('th', null, `${formatDay(when)}, ${formatTime(when)}`),
            ...['CPU', 'Mém.', 'Disque'].map((h) => element('th', 'num', h)),
        );
        table.append(head);
        for (const row of rows) {
            const tr = element('tr');
            const name = element('td');
            const swatch = element('span', 'chip-swatch');
            swatch.style.background = row.color;
            name.append(swatch, row.name);
            tr.append(
                name,
                ...row.values.map((v, k) =>
                    element('td', 'num', v === null ? '–' : METRICS[k].format(v)),
                ),
            );
            table.append(tr);
        }
        this.tooltip.replaceChildren(table);
        this.tooltip.hidden = false;
        const { innerWidth, innerHeight } = window;
        const tip = this.tooltip.getBoundingClientRect();
        let left = event.clientX + 14;
        if (left + tip.width > innerWidth - 8) left = event.clientX - tip.width - 14;
        const top = Math.min(event.clientY + 14, innerHeight - tip.height - 8);
        this.tooltip.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`;
    }

    hideHover() {
        this.tooltip.hidden = true;
        for (const line of this.crosshairs ?? []) line.setAttribute('visibility', 'hidden');
    }

    renderSummary() {
        const series = this.shown();
        const section = document.getElementById('summary');
        section.hidden = !series.length;
        document.getElementById('summary-body').replaceChildren(
            ...series.map((s) => {
                const tr = element('tr');
                const name = element('td', 'whitespace-nowrap font-medium');
                const swatch = element('span', 'chip-swatch');
                swatch.style.background = s.color;
                name.append(swatch, s.name);
                const cell = (value, format) =>
                    element('td', 'num', value === null ? '–' : format(value));
                tr.append(
                    name,
                    cell(mean(s.cpu), percent),
                    cell(peak(s.cpu), percent),
                    cell(mean(s.ram), formatBytes),
                    cell(peak(s.ram), formatBytes),
                    cell(last(s.disk), formatBytes),
                );
                return tr;
            }),
        );
    }
}

if (getToken()) {
    new ResourcesPage();
} else {
    window.location.href = 'login.html';
}
