import { apiJson } from '../api/api.js';
import { clearToken, fetchUserProfile, getToken } from '../auth.store.js';
import { initHeader, setHeaderUser } from '../components/header.js';
import { showHttpsWarning } from '../components/https-warning.js';
import { setReachable, watchConnection } from '../components/offline.js';
import { initPullToRefresh } from '../components/pull-refresh.js';
import { showToast } from '../components/toast.js';
import { toggleMenu } from '../components/UI/menu.js';
import { formatBytes, formatDay, formatTime } from '../format.js';
import {
    buildCsv,
    dragSpan,
    indicesIn,
    keepZoom,
    linePath,
    nearestIndex,
    niceBytes,
    niceCeil,
    tickStep,
    timeTicks,
} from '../metrics-chart.js';

showHttpsWarning();

// Eight hues checked for colour-blind separation (--color-series-* in style.css, two darkened on
// the light theme). A container keeps its colour while it stays selected; a ninth would not be
// told apart, so 8 is the cap.
const COLORS = Array.from({ length: 8 }, (_, i) => `var(--color-series-${i + 1})`);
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
// The PNG is drawn at twice its CSS size, sharp on high-density screens.
const PNG_SCALE = 2;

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

function save(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = filename;
    link.click();
    // Firefox drops a download whose URL is revoked before it starts.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A serialized SVG loses the page's stylesheet: these are copied onto each node instead.
const SVG_STYLES = [
    'fill',
    'fill-opacity',
    'stroke',
    'stroke-width',
    'stroke-dasharray',
    'stroke-linejoin',
    'stroke-linecap',
    'font-family',
    'font-size',
    'font-variant-numeric',
    'visibility',
];

/** The chart as an image, styles inlined (a data: URL, which the CSP allows for images). */
function plotImage(plot) {
    const copy = plot.cloneNode(true);
    const copies = copy.querySelectorAll('*');
    plot.querySelectorAll('*').forEach((node, i) => {
        const computed = getComputedStyle(node);
        for (const name of SVG_STYLES) {
            copies[i].style.setProperty(name, computed.getPropertyValue(name));
        }
    });
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
    return image.decode().then(() => image);
}

class ResourcesPage {
    constructor() {
        const params = new URLSearchParams(window.location.search);
        this.range = RANGE_SECONDS[params.get('r')] ? params.get('r') : '24h';
        this.requested = params.get('c')?.split(',').filter(Boolean) ?? null;
        // name → colour slot, in the order containers were picked.
        this.selected = new Map();
        this.data = null;
        // [from, to] in seconds while zoomed in, else null (the whole range).
        this.zoom = null;
        this.charts = document.getElementById('charts');
        this.picker = document.getElementById('picker');
        this.tooltip = document.getElementById('chart-tooltip');
        this.zoomReset = document.getElementById('zoom-reset');
        this.exportButton = document.getElementById('export-btn');

        initHeader();
        watchConnection([document.querySelector('main')]);
        this.initRange();
        this.zoomReset.addEventListener('click', () => {
            // The button hides itself: keep keyboard focus nearby rather than on <body>.
            this.exportButton.focus();
            this.setZoom(null);
        });
        // Capacitor's Android WebView has no download handler: a download link does nothing.
        this.exportButton.hidden = Boolean(window.Capacitor?.isNativePlatform?.());
        this.exportButton.addEventListener('click', () =>
            toggleMenu(this.exportButton, [
                { label: 'Tableau CSV', onSelect: () => this.exportCsv() },
                { label: 'Image PNG', onSelect: () => this.exportPng() },
            ]),
        );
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
        // On touch the tooltip stays after the finger lifts: a tap outside the charts closes it.
        document.addEventListener('pointerdown', (event) => {
            if (!event.target.closest('.chart-plot')) this.hideHover();
        });
        this.load();
        setInterval(() => this.load(), REFRESH_MS);
        initPullToRefresh(() => this.load());
        // Back online between two refreshes: no need to wait for the next one.
        window.addEventListener('online', () => this.load());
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
            // A zoom fitted to the old range's buckets means nothing on the new one.
            this.setZoom(null, false);
            this.saveState();
            this.load();
        });
    }

    async load() {
        try {
            this.data = await apiJson(`/api/containers/history?range=${this.range}`);
        } catch (error) {
            // No HTTP status: no answer came back (fetch's TypeError, or CapacitorHttp's own
            // rejection on Android), so the server is out of reach.
            if (!error.status || !navigator.onLine) {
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
        this.setZoom(keepZoom(this.zoom, ...this.fullSpan()), false);
        this.pickDefaults();
        this.render();
    }

    fullSpan() {
        return [this.data.end - RANGE_SECONDS[this.range], this.data.end];
    }

    /** The time span on screen: the zoom, or the whole range. */
    span() {
        return this.zoom ?? this.fullSpan();
    }

    /** "les dernières 24 h", or the zoomed span: "Aujourd’hui, 14:05 – 16:30". */
    spanWords() {
        if (!this.zoom) return RANGE_WORDS[this.range];
        const [from, to] = this.zoom.map((t) => t * 1000);
        const fromDay = formatDay(from);
        const toDay = formatDay(to);
        return `${fromDay}, ${formatTime(from)} – ${toDay === fromDay ? '' : `${toDay}, `}${formatTime(to)}`;
    }

    setZoom(zoom, redraw = true) {
        this.zoom = zoom;
        this.zoomReset.hidden = !zoom;
        document.getElementById('zoom-hint').hidden = Boolean(zoom);
        if (redraw) this.renderCharts();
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
        this.exportButton.disabled = !this.shown().length;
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
        const { ts, interval } = this.data;
        const [start, end] = this.span();
        const visible = indicesIn(ts, start, end);
        const plotWidth = width - MARGIN.left - MARGIN.right;
        const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
        const xOf = (t) => MARGIN.left + ((t - start) / (end - start)) * plotWidth;
        const timeAt = (clientX, plot) =>
            start +
            ((clientX - plot.getBoundingClientRect().left - MARGIN.left) / plotWidth) *
                (end - start);
        const ticks = timeTicks(start, end);
        const tickLabel = (t) =>
            tickStep(end - start) >= 86400
                ? formatDay(t * 1000).replace(/^(\S+ \d+).*/, '$1')
                : formatTime(t * 1000);

        this.crosshairs = [];
        this.bands = [];
        this.xOf = xOf;
        this.timeAt = timeAt;
        this.inSpan = (t) => t >= start && t <= end;
        this.charts.replaceChildren(
            ...METRICS.map((metric) => {
                // Zoomed in, the y axis fits what is on screen, so a small span is not flattened.
                const top = metric.top(
                    Math.max(
                        ...series.flatMap((s) =>
                            visible.map((i) => s[metric.key][i]).filter((v) => v !== null),
                        ),
                        0,
                    ),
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
                    'aria-label': `${metric.title} de ${series.map((s) => s.name).join(', ')} : ${this.spanWords()}`,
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
                            style: `stroke: ${s.color}`,
                            d: linePath(ts, s[metric.key], (i) => xOf(ts[i]), yOf, interval * 2.5),
                        }),
                    );
                }
                const band = svg('rect', {
                    class: 'chart-selection',
                    y: MARGIN.top,
                    height: plotHeight,
                    visibility: 'hidden',
                });
                plot.append(band);
                this.bands.push(band);
                const crosshair = svg('line', {
                    class: 'chart-crosshair',
                    y1: MARGIN.top,
                    y2: MARGIN.top + plotHeight,
                    visibility: 'hidden',
                });
                plot.append(crosshair);
                this.crosshairs.push(crosshair);

                plot.addEventListener('pointerdown', (event) => {
                    this.hover(event, plot);
                    // On touch a sideways drag already reads the values and an upward one
                    // scrolls the page: zooming by drag is for a mouse or a pen.
                    if (event.pointerType === 'touch' || event.button !== 0) return;
                    plot.setPointerCapture(event.pointerId);
                    this.drag = { x: event.clientX, t: timeAt(event.clientX, plot) };
                });
                plot.addEventListener('pointermove', (event) => {
                    this.hover(event, plot);
                    if (this.drag) this.showBand(this.drag.t, timeAt(event.clientX, plot));
                });
                plot.addEventListener('pointerup', (event) => {
                    if (!this.drag) return;
                    const { x, t } = this.drag;
                    this.drag = null;
                    this.showBand(null);
                    // A click is not a drag: a few pixels of jitter must not zoom a week in.
                    if (Math.abs(event.clientX - x) < 4) return;
                    const zoom = dragSpan(t, timeAt(event.clientX, plot), start, end, interval * 2);
                    if (zoom) this.setZoom(zoom);
                });
                // A finger "leaves" as it lifts: the tapped tooltip stays until a tap elsewhere.
                plot.addEventListener('pointerleave', (event) => {
                    if (event.pointerType !== 'touch') this.hideHover();
                });
                plot.addEventListener('pointercancel', () => {
                    this.drag = null;
                    this.showBand(null);
                    this.hideHover();
                });
                plot.addEventListener('dblclick', () => this.zoom && this.setZoom(null));
                section.append(heading, plot);
                return section;
            }),
        );
    }

    /** Crosshair on all three charts at the nearest sample, and every value at that time. */
    hover(event, plot) {
        const { ts } = this.data;
        const t = this.timeAt(event.clientX, plot);
        const i = nearestIndex(ts, t);
        if (i === -1 || !this.inSpan(t) || !this.inSpan(ts[i])) {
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

    /** The selection band between two times on all three charts; hidden when `from` is null. */
    showBand(from, to) {
        const [start, end] = this.span();
        for (const band of this.bands ?? []) {
            band.setAttribute('visibility', from === null ? 'hidden' : 'visible');
            if (from === null) continue;
            const [a, b] = [from, to].map((t) => this.xOf(Math.min(end, Math.max(start, t))));
            band.setAttribute('x', Math.min(a, b).toFixed(1));
            band.setAttribute('width', Math.abs(b - a).toFixed(1));
        }
    }

    exportName(extension) {
        const [from] = this.span();
        const stamp = new Date(from * 1000).toISOString().slice(0, 16).replace(':', '');
        return `dockflow-ressources-${stamp}.${extension}`;
    }

    exportCsv() {
        const csv = buildCsv(this.data.ts, this.shown(), ...this.span());
        save(new Blob([csv], { type: 'text/csv' }), this.exportName('csv'));
    }

    /** The three charts on the page background, under a title and a legend. */
    async exportPng() {
        this.hideHover();
        const plots = [...this.charts.querySelectorAll('.chart-plot')];
        const images = await Promise.all(plots.map(plotImage));
        const style = getComputedStyle(document.body);
        const color = (name) => style.getPropertyValue(name);
        const font = (size, weight = 400) => `${weight} ${size}px ${style.fontFamily}`;
        const width = this.charts.clientWidth;
        const pad = 16;
        const canvas = element('canvas');
        const context = canvas.getContext('2d');

        // The legend wraps like text, so its height is known before the canvas is sized.
        const legend = [];
        let x = pad;
        let y = pad + 34;
        context.font = font(12);
        for (const s of this.shown()) {
            const itemWidth = 16 + context.measureText(s.name).width;
            if (x > pad && x + itemWidth > width + pad) {
                x = pad;
                y += 20;
            }
            legend.push({ ...s, x, y });
            x += itemWidth + 16;
        }
        const top = y + 28;
        const block = 22 + HEIGHT + 16;
        canvas.width = (width + 2 * pad) * PNG_SCALE;
        canvas.height = (top + images.length * block) * PNG_SCALE;
        context.scale(PNG_SCALE, PNG_SCALE);
        context.fillStyle = style.backgroundColor;
        context.fillRect(0, 0, width + 2 * pad, top + images.length * block);
        context.textBaseline = 'middle';
        context.fillStyle = color('--color-fg');
        context.font = font(16, 600);
        context.fillText(`Ressources : ${this.spanWords()}`, pad, pad + 8);
        context.font = font(12);
        for (const item of legend) {
            // A canvas does not resolve var(): read the token's value.
            context.fillStyle = color(item.color.slice(4, -1));
            context.fillRect(item.x, item.y - 5, 10, 10);
            context.fillStyle = color('--color-fg');
            context.fillText(item.name, item.x + 16, item.y);
        }
        images.forEach((image, k) => {
            const y = top + k * block;
            context.font = font(14, 500);
            context.fillStyle = color('--color-fg');
            context.fillText(METRICS[k].title, pad, y + 8);
            context.font = font(12);
            context.fillStyle = color('--color-faint');
            context.textAlign = 'right';
            context.fillText(METRICS[k].unit, width + pad, y + 8);
            context.textAlign = 'left';
            context.drawImage(image, pad, y + 22, width, HEIGHT);
        });
        canvas.toBlob((blob) => save(blob, this.exportName('png')), 'image/png');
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
