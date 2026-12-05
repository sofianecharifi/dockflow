import { apiJson } from '../../api/api.js';
import { formatBytes } from '../../format.js';
import { formatSpan, historyWindow, sparkPaths } from '../../sparkline.js';

// Live view: two minutes at one sample every 2 s. Day view: the server's minute samples.
const LIVE_LENGTH = 60;
const DAY_REFRESH_MS = 60_000;
const HIGH_USAGE = 85;
const METRICS = ['cpu', 'ram', 'disk'];

function draw(svg, points, maxGap) {
    if (!svg) return;
    const { line, area } = sparkPaths(points, maxGap);
    svg.querySelector('.spark-line').setAttribute('d', line);
    svg.querySelector('.spark-area').setAttribute('d', area);
    const last = points.findLast(([, v]) => v !== null && v !== undefined)?.[1];
    svg.dataset.level = last >= HIGH_USAGE ? 'high' : 'normal';
}

/** The host band: name, CPU, memory and disk, with a 2-minute or 24-hour history. */
export class HostPanel {
    constructor() {
        this.range = 'live';
        this.live = { cpu: [], ram: [], disk: [] };
        this.day = null;
        this.dayTimer = null;
        // Set by the dashboard on its first load of the session: the first figures count up.
        this.countUp = false;

        const group = document.getElementById('history-range');
        group?.addEventListener('click', (event) => {
            const button = event.target.closest('button[data-range]');
            if (!button) return;
            for (const other of group.querySelectorAll('button')) {
                other.setAttribute('aria-pressed', String(other === button));
            }
            this.setRange(button.dataset.range);
        });
    }

    setRange(range) {
        this.range = range;
        clearInterval(this.dayTimer);
        for (const metric of METRICS) {
            document.getElementById(`${metric}-peak`).hidden = range !== 'day';
        }
        if (range === 'day') {
            this.loadDay();
            this.dayTimer = setInterval(() => this.loadDay(), DAY_REFRESH_MS);
        } else {
            this.drawLive();
        }
    }

    async loadDay() {
        try {
            this.day = await apiJson('/api/system/history');
        } catch (error) {
            console.error('History load failed:', error);
            return;
        }
        if (this.range !== 'day') return;
        const end = Math.floor(Date.now() / 1000);
        // With less than 24 hours recorded, the chart spans what exists instead of squeezing
        // it into the right edge of a 24-hour axis.
        const { start, span, complete } = historyWindow(this.day.ts, end);
        const x = (ts) => (ts - start) / span;
        // A gap of more than three samples is downtime: the line breaks instead of bridging it.
        const maxGap = (3 * this.day.interval) / span;
        const since =
            complete || !this.day.ts.length ? '' : `Depuis ${formatSpan(end - this.day.ts[0])} : `;

        for (const metric of METRICS) {
            const values = this.day[metric];
            draw(
                document.getElementById(`${metric}-spark`),
                this.day.ts.map((ts, i) => [x(ts), values[i]]),
                maxGap,
            );
            const known = values.filter((v) => v !== null);
            const peak = document.getElementById(`${metric}-peak`);
            peak.textContent = known.length
                ? `${since}pic ${Math.max(...known)} %, moyenne ${Math.round(known.reduce((a, b) => a + b, 0) / known.length)} %`
                : 'Pas encore de mesure : une par minute.';
        }
    }

    drawLive() {
        for (const metric of METRICS) {
            const series = this.live[metric];
            const offset = LIVE_LENGTH - series.length;
            draw(
                document.getElementById(`${metric}-spark`),
                series.map((v, i) => [(offset + i) / (LIVE_LENGTH - 1), v]),
            );
        }
    }

    update(stats) {
        // Inside a container the hostname is its short id, which means nothing to a person.
        const hostName = document.getElementById('host-name');
        if (hostName && stats.hostname) {
            hostName.textContent = /^[0-9a-f]{12}$/.test(stats.hostname)
                ? 'Serveur Docker'
                : stats.hostname;
        }
        const cpuModel = document.getElementById('cpu-model');
        if (cpuModel && stats.cpuModel) {
            cpuModel.textContent = stats.cpuModel.replace(/\s+/g, ' ').trim();
        }

        const unavailable = 'Indisponible';
        const figures = [
            ['cpu', stats.cpu, stats.cpu, (v) => `${Math.round(v)} %`],
            ['ram', stats.ram, stats.usedRam, formatBytes],
            ['disk', stats.disk, stats.usedDisk, formatBytes],
        ];
        for (const [metric, percent, value, format] of figures) {
            if (percent === null || percent === undefined) this.setText(metric, unavailable);
            else if (this.countUp) this.animateText(metric, value, format);
            else this.setText(metric, format(value));
        }
        this.countUp = false;
        this.setTotal('ram', stats.totalRam);
        this.setTotal('disk', stats.totalDisk);

        for (const metric of METRICS) {
            const value = stats[metric];
            if (value === null || value === undefined) continue;
            const series = this.live[metric];
            series.push(value);
            if (series.length > LIVE_LENGTH) series.shift();
        }
        if (this.range === 'live') this.drawLive();
    }

    /** Fills the live charts with the server's recent samples, so they do not start empty. */
    seed(samples) {
        for (const metric of METRICS) {
            const values = samples
                .map((s) => s[metric])
                .filter((v) => v !== null && v !== undefined);
            this.live[metric] = values.slice(-LIVE_LENGTH);
        }
        if (this.range === 'live') this.drawLive();
    }

    /** Counts a figure up from zero (about 0.7 s, easing out). */
    animateText(metric, target, format) {
        const start = performance.now();
        const duration = 700;
        const step = (now) => {
            const t = Math.min(1, (now - start) / duration);
            const eased = 1 - (1 - t) ** 3;
            this.setText(metric, format(target * eased));
            if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    }

    setText(metric, text) {
        const element = document.getElementById(`${metric}-text`);
        if (element) element.textContent = text;
    }

    setTotal(metric, total) {
        const element = document.getElementById(`${metric}-total`);
        if (element && total) element.textContent = `sur ${formatBytes(total)}`;
    }
}
