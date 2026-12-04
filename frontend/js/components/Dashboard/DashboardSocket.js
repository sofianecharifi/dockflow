import { getToken } from '../../auth.store.js';

export class DashboardSocket {
    constructor(grid) {
        this.grid = grid;
        this.socket = null;
        this.logsContainer = document.getElementById('logs-scroll-container');
        this.scrollBtn = document.getElementById('logs-scroll-bottom-btn');

        this.initEvents();
    }

    initEvents() {
        if (this.scrollBtn && this.logsContainer) {
            this.scrollBtn.addEventListener('click', () => {
                this.logsContainer.scrollTop = this.logsContainer.scrollHeight;
            });
            this.logsContainer.addEventListener('scroll', () => {
                const isScrolledUp =
                    this.logsContainer.scrollHeight -
                        this.logsContainer.clientHeight -
                        this.logsContainer.scrollTop >
                    50;
                if (!isScrolledUp) {
                    this.scrollBtn.classList.add(
                        'opacity-0',
                        'pointer-events-none',
                        'translate-y-2',
                    );
                }
            });
        }
    }

    connect() {
        if (this.socket) return;

        if (typeof io !== 'undefined') {
            const API_BASE = localStorage.getItem('dockflow_api_url') || '';
            const token = getToken();
            const socketOptions = {};
            if (token) socketOptions.auth = { token };

            const socketUrl = API_BASE || window.location.origin;
            this.socket = io(socketUrl, socketOptions);

            this.socket.on('connect', () => {
                console.log('[DockFlow] WebSocket connecté ✓', socketUrl);
            });

            this.socket.on('connect_error', (err) => {
                console.error('[DockFlow] Erreur WebSocket:', err.message);
            });

            this.socket.on('system-stats', (stats) => this.handleSystemStats(stats));
            this.socket.on('containers-stats', (containers) => {
                this.grid.updateInPlace(containers);
            });
            this.socket.on('container-logs', (data) => this.handleContainerLogs(data));

            // A hidden tab needs no stats: disconnecting lets the server stop polling Docker
            // (and saves a phone's battery). The server pushes fresh stats on reconnect.
            document.addEventListener('visibilitychange', () => {
                const logsOpen = !document
                    .getElementById('logs-modal')
                    ?.classList.contains('hidden');
                if (document.hidden && !logsOpen) {
                    this.socket.disconnect();
                } else if (!document.hidden && this.socket.disconnected) {
                    this.socket.connect();
                }
            });
        } else {
            console.warn("Socket.io n'est pas encore inclus dans la page !");
        }
    }

    handleSystemStats(stats) {
        // The width change is animated by the gauges' CSS transition.
        const renderGauge = (name, value, colors, suffix = '') => {
            const gauge = document.getElementById(`${name}-gauge`);
            const text = document.getElementById(`${name}-text`);
            if (!gauge || !text || value === undefined) return;
            text.classList.remove('animate-pulse');
            if (value === null) {
                gauge.style.width = '0%';
                text.textContent = 'N/A';
                return;
            }
            gauge.style.width = `${value}%`;
            text.textContent = `${value.toFixed(1)}%${suffix}`;
            const color = value > 85 ? colors[2] : value > 60 ? colors[1] : colors[0];
            gauge.className = `h-2.5 rounded-full transition-all duration-300 ease-out ${color}`;
        };

        renderGauge('cpu', stats.cpu, [
            'bg-blue-500 shadow-sm shadow-blue-500/50',
            'bg-amber-500 shadow-sm shadow-amber-500/50',
            'bg-red-500 shadow-sm shadow-red-500/50',
        ]);
        renderGauge(
            'ram',
            stats.ram,
            [
                'bg-emerald-500 shadow-sm shadow-emerald-500/50',
                'bg-amber-500 shadow-sm shadow-amber-500/50',
                'bg-red-500 shadow-sm shadow-red-500/50',
            ],
            stats.totalRam ? ` (sur ${(stats.totalRam / 1024 ** 3).toFixed(1)} Go)` : '',
        );

        const cpuModelEl = document.getElementById('cpu-model');
        if (cpuModelEl && stats.cpuModel && cpuModelEl.textContent !== stats.cpuModel) {
            cpuModelEl.classList.remove('animate-pulse');
            cpuModelEl.textContent = stats.cpuModel;
            cpuModelEl.removeAttribute('title');
            const tooltip = document.getElementById('cpu-model-tooltip');
            if (tooltip) tooltip.textContent = stats.cpuModel;
        }
    }

    handleContainerLogs(data) {
        const logsStream = document.getElementById('logs-stream');
        if (logsStream) {
            const text = typeof data === 'string' ? data : data.text;
            const type = typeof data === 'string' ? 'stderr' : data.type;
            const span = document.createElement('span');

            if (type === 'stderr') {
                span.classList.add('text-red-400');
                span.textContent = text;
            } else {
                span.classList.add('text-slate-200');
                const tokens = text.split(/(ERROR|WARN|WARNING|INFO)/g);
                tokens.forEach((token) => {
                    if (token === 'ERROR') {
                        const errSpan = document.createElement('span');
                        errSpan.className = 'text-red-400 font-bold';
                        errSpan.textContent = token;
                        span.appendChild(errSpan);
                    } else if (token === 'WARN' || token === 'WARNING') {
                        const warnSpan = document.createElement('span');
                        warnSpan.className = 'text-amber-400 font-bold';
                        warnSpan.textContent = token;
                        span.appendChild(warnSpan);
                    } else if (token === 'INFO') {
                        const infoSpan = document.createElement('span');
                        infoSpan.className = 'text-blue-400 font-bold';
                        infoSpan.textContent = token;
                        span.appendChild(infoSpan);
                    } else {
                        span.appendChild(document.createTextNode(token));
                    }
                });
            }

            logsStream.appendChild(span);

            while (logsStream.childNodes.length > 500) {
                logsStream.removeChild(logsStream.firstChild);
            }

            if (this.logsContainer) {
                const isScrolledUp =
                    this.logsContainer.scrollHeight -
                        this.logsContainer.clientHeight -
                        this.logsContainer.scrollTop >
                    50;

                if (isScrolledUp) {
                    if (this.scrollBtn)
                        this.scrollBtn.classList.remove(
                            'opacity-0',
                            'pointer-events-none',
                            'translate-y-2',
                        );
                } else {
                    if (this.scrollBtn)
                        this.scrollBtn.classList.add(
                            'opacity-0',
                            'pointer-events-none',
                            'translate-y-2',
                        );
                    this.logsContainer.scrollTop = this.logsContainer.scrollHeight;
                }
            }
        }
    }
}
