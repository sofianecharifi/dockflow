import '../theme.js';
import { clearToken, fetchUserProfile, getToken } from '../auth.store.js';
import { ContainerActions } from '../components/Dashboard/ContainerActions.js';
import { ContainerGrid } from '../components/Dashboard/ContainerGrid.js';
import { DashboardSocket } from '../components/Dashboard/DashboardSocket.js';
import { HostPanel } from '../components/Dashboard/HostPanel.js';
import { LogsView } from '../components/Dashboard/LogsView.js';
import { TerminalDialog } from '../components/Dashboard/TerminalDialog.js';
import { initHeader, setHeaderUser } from '../components/header.js';

async function start() {
    if (!getToken()) {
        window.location.href = 'login.html';
        return;
    }
    initHeader();

    const grid = new ContainerGrid();
    const logsView = new LogsView();
    const getSocket = () => socket.socket;
    const terminal = new TerminalDialog(getSocket);
    const socket = new DashboardSocket({
        grid,
        hostPanel: new HostPanel(),
        logsView,
        isBusy: () => terminal.isOpen || document.getElementById('logs-modal')?.open,
    });
    new ContainerActions({ grid, getSocket, logsView, terminal });

    try {
        socket.connect();
        await grid.fetchAndRender();
        const user = await fetchUserProfile();
        setHeaderUser(user);
        // Read-only accounts see the state and the logs, without the actions.
        document.body.dataset.role = user.role;
    } catch (error) {
        console.error('Dashboard initialisation failed:', error);
        if (error.message === 'Session expirée') {
            clearToken();
            window.location.href = 'login.html';
        }
    }
}

document.addEventListener('DOMContentLoaded', start);
