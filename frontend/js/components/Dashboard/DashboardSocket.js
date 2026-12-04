import { getToken } from '../../auth.store.js';
import { formatBytes } from '../../format.js';

// Two minutes of history at one sample every 2 s.
const HISTORY_LENGTH = 60;
const HIGH_USAGE = 85;
const LOG_LINES_KEPT = 500;
const LOG_LEVELS = { ERROR: 'error', WARN: 'warn', WARNING: 'warn', INFO: 'info' };

/** Draws a 0–100 % series into an SVG sparkline of viewBox 120×40. */
function drawSparkline(svg, values) {
    if (!svg || values.length === 0) return;
    const step = 120 / (HISTORY_LENGTH - 1);
    // Right-aligned: the newest sample is always at the right edge.
    const offset = (HISTORY_LENGTH - values.length) * step;
    const points = values.map(
        (v, i) => `${(offset + i * step).toFixed(1)},${(39 - (v / 100) * 38).toFixed(1)}`,
    );
    svg.querySelector('.spark-line').setAttribute('d', `M${points.join('L')}`);
    svg.querySelector('.spark-area').setAttribute(
        'd',
        `M${offset.toFixed(1)},40L${points.join('L')}L120,40Z`,
    );
    svg.dataset.level = values.at(-1) >= HIGH_USAGE ? 'high' : 'normal';
}

export class DashboardSocket {
    constructor(grid) {
        this.grid = grid;
        this.socket = null;
        this.history = { cpu: [], ram: [] };
        this.logsContainer = document.getElementById('logs-scroll-container');
        this.logsStream = document.getElementById('logs-stream');
        this.scrollBtn = document.getElementById('logs-scroll-bottom-btn');

        this.scrollBtn?.addEventListener('click', () => {
            this.logsContainer.scrollTop = this.logsContainer.scrollHeight;
        });
        this.logsContainer?.addEventListener('scroll', () => {
            if (!this.isScrolledUp()) this.scrollBtn.hidden = true;
        });
    }

    connect() {
        if (this.socket || typeof io === 'undefined') return;

        const API_BASE = localStorage.getItem('dockflow_api_url') || '';
        this.socket = io(API_BASE || window.location.origin, { auth: { token: getToken() } });

        this.socket.on('connect_error', (err) => console.error('WebSocket:', err.message));
        this.socket.on('system-stats', (stats) => this.handleSystemStats(stats));
        this.socket.on('containers-stats', (containers) => this.grid.updateInPlace(containers));
        this.socket.on('container-logs', (data) => this.handleContainerLogs(data));

        // A hidden tab needs no stats: disconnecting lets the server stop polling Docker
        // (and saves a phone's battery). The server pushes fresh stats on reconnect.
        document.addEventListener('visibilitychange', () => {
            const logsOpen = document.getElementById('logs-modal')?.open;
            if (document.hidden && !logsOpen) {
                this.socket.disconnect();
            } else if (!document.hidden && this.socket.disconnected) {
                this.socket.connect();
            }
        });
    }

    handleSystemStats(stats) {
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

        this.record('cpu', stats.cpu, stats.cpu === null ? 'Indisponible' : `${stats.cpu} %`);
        this.record(
            'ram',
            stats.ram,
            stats.ram === null ? 'Indisponible' : formatBytes(stats.usedRam),
        );
        const ramTotal = document.getElementById('ram-total');
        if (ramTotal && stats.totalRam) ramTotal.textContent = `sur ${formatBytes(stats.totalRam)}`;
    }

    record(metric, value, label) {
        const text = document.getElementById(`${metric}-text`);
        if (text) text.textContent = label;
        if (value === null || value === undefined) return;
        const series = this.history[metric];
        series.push(value);
        if (series.length > HISTORY_LENGTH) series.shift();
        drawSparkline(document.getElementById(`${metric}-spark`), series);
    }

    isScrolledUp() {
        const c = this.logsContainer;
        return c.scrollHeight - c.clientHeight - c.scrollTop > 50;
    }

    handleContainerLogs({ type, text }) {
        if (!this.logsStream) return;
        const line = document.createElement('span');

        if (type === 'stderr') {
            line.className = 'log-line-stderr';
            line.textContent = text;
        } else {
            for (const token of text.split(/(ERROR|WARNING|WARN|INFO)/g)) {
                if (LOG_LEVELS[token]) {
                    const level = document.createElement('span');
                    level.className = `log-level-${LOG_LEVELS[token]}`;
                    level.textContent = token;
                    line.append(level);
                } else {
                    line.append(token);
                }
            }
        }

        const wasScrolledUp = this.isScrolledUp();
        this.logsStream.append(line);
        while (this.logsStream.childNodes.length > LOG_LINES_KEPT) {
            this.logsStream.firstChild.remove();
        }
        // Follow new lines unless the reader scrolled up to read older ones.
        if (wasScrolledUp) {
            this.scrollBtn.hidden = false;
        } else {
            this.logsContainer.scrollTop = this.logsContainer.scrollHeight;
        }
    }
}
