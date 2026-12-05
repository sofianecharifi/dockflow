import { clearToken, fetchUserProfile, getToken } from '../auth.store.js';
import { ContainerActions } from '../components/Dashboard/ContainerActions.js';
import { ContainerGrid } from '../components/Dashboard/ContainerGrid.js';
import { ContainerPanel } from '../components/Dashboard/ContainerPanel.js';
import { DashboardSocket } from '../components/Dashboard/DashboardSocket.js';
import { HostPanel } from '../components/Dashboard/HostPanel.js';
import { initShortcuts } from '../components/Dashboard/KeyboardShortcuts.js';
import { LogsView } from '../components/Dashboard/LogsView.js';
import { TerminalDialog } from '../components/Dashboard/TerminalDialog.js';
import { initHeader, setHeaderUser } from '../components/header.js';
import { showHttpsWarning } from '../components/https-warning.js';
import { watchConnection } from '../components/offline.js';
import { initPullToRefresh } from '../components/pull-refresh.js';
import { initRowSwipe } from '../components/row-swipe.js';

showHttpsWarning();

/** Read-only accounts see the state and the logs, without the actions. */
function applyUser(user) {
    setHeaderUser(user);
    document.body.dataset.role = user.role;
    document.body.dataset.terminal = user.terminalEnabled === false ? 'off' : 'on';
}

/**
 * The first dashboard of the session powers on (DESIGN.md): figures count up, history lines
 * draw and running containers light up. Later visits, and reduced motion, skip it.
 */
function bootSequence(hostPanel) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || sessionStorage.getItem('dockflow_booted')) return;
    sessionStorage.setItem('dockflow_booted', '1');
    document.body.classList.add('boot');
    hostPanel.countUp = true;
    // Re-renders after this (stats pushes) must not replay it.
    setTimeout(() => document.body.classList.remove('boot'), 1800);
}

async function start() {
    if (!getToken()) {
        window.location.href = 'login.html';
        return;
    }
    initHeader();
    watchConnection([
        document.querySelector('[aria-labelledby="host-name"]'),
        document.querySelector('main'),
    ]);

    const grid = new ContainerGrid();
    const panel = new ContainerPanel();
    grid.panel = panel;
    const hostPanel = new HostPanel();
    bootSequence(hostPanel);
    const logsView = new LogsView();
    const getSocket = () => socket.socket;
    const terminal = new TerminalDialog(getSocket);
    const socket = new DashboardSocket({
        grid,
        hostPanel,
        logsView,
        isBusy: () => terminal.isOpen || document.getElementById('logs-modal')?.open,
        onUser: applyUser,
    });
    const actions = new ContainerActions({ grid, getSocket, logsView, terminal, panel });
    initShortcuts({ grid, actions });
    initRowSwipe(document.getElementById('containers-grid'));
    initPullToRefresh(() => grid.fetchAndRender());

    try {
        socket.connect();
        // The profile comes with the list: admin-only controls must not work before the role is known.
        const [, user] = await Promise.all([grid.fetchAndRender(), fetchUserProfile()]);
        applyUser(user);
        // index.html#container=<id or name>: sent here by the palette from another page.
        const linked = decodeURIComponent(
            window.location.hash.match(/^#container=(.+)$/)?.[1] ?? '',
        );
        if (linked) {
            document.dispatchEvent(
                new CustomEvent('dockflow:open-container', { detail: { id: linked } }),
            );
        }
    } catch (error) {
        console.error('Dashboard initialisation failed:', error);
        if (error.message === 'Session expirée') {
            clearToken();
            window.location.href = 'login.html';
        }
    }
}

document.addEventListener('DOMContentLoaded', start);
