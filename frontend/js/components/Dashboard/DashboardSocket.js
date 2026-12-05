import { getToken } from '../../auth.store.js';

/** The dashboard's live connection: host stats, container states and logs. */
export class DashboardSocket {
    constructor({ grid, hostPanel, logsView, isBusy }) {
        this.grid = grid;
        this.hostPanel = hostPanel;
        this.logsView = logsView;
        // Whether a dialog needs the connection even while the tab is hidden.
        this.isBusy = isBusy;
        this.socket = null;
    }

    connect() {
        if (this.socket || typeof io === 'undefined') return;

        const API_BASE = localStorage.getItem('dockflow_api_url') || '';
        this.socket = io(API_BASE || window.location.origin, { auth: { token: getToken() } });

        this.socket.on('connect_error', (err) => console.error('WebSocket:', err.message));
        this.socket.on('system-stats', (stats) => this.hostPanel.update(stats));
        this.socket.on('containers-stats', (containers) => this.grid.updateInPlace(containers));
        this.socket.on('container-logs', (data) => this.logsView.append(data));

        // A hidden tab needs no stats: disconnecting lets the server stop polling Docker
        // (and saves a phone's battery). The server pushes fresh stats on reconnect.
        document.addEventListener('visibilitychange', () => {
            if (document.hidden && !this.isBusy()) {
                this.socket.disconnect();
            } else if (!document.hidden && this.socket.disconnected) {
                this.socket.connect();
            }
        });
    }
}
