import '../theme.js';
import { clearToken, fetchUserProfile, getToken } from '../auth.store.js';
import { ContainerActions } from '../components/Dashboard/ContainerActions.js';
import { ContainerGrid } from '../components/Dashboard/ContainerGrid.js';
import { DashboardSocket } from '../components/Dashboard/DashboardSocket.js';
import { initHeader, setHeaderUser } from '../components/header.js';

async function start() {
    if (!getToken()) {
        window.location.href = 'login.html';
        return;
    }
    initHeader();

    const grid = new ContainerGrid();
    const socket = new DashboardSocket(grid);
    new ContainerActions(grid, () => socket.socket);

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
