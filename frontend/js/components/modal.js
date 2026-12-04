// Logs and confirmation dialogs. Both are native <dialog> elements: the browser handles
// focus, Escape and the backdrop.
import { getToken } from '../auth.store.js';
import { showToast } from './toast.js';

let logsSocket = null;

export function openLogsModal(id, name, socket) {
    const dialog = document.getElementById('logs-modal');
    if (!dialog || !socket) return;
    document.getElementById('logs-title').textContent = `Logs de ${name}`;
    document.getElementById('logs-stream').textContent = '';
    dialog.dataset.containerId = id;
    dialog.dataset.containerName = name;
    logsSocket = socket;
    dialog.showModal();
    socket.emit('request-logs', id);
}

async function downloadLogs(dialog, button) {
    const isApp =
        window.Capacitor || window.__TAURI__ || window.navigator?.userAgent.includes('Electron');
    const API_BASE = isApp ? localStorage.getItem('dockflow_api_url') || '' : '';
    const { containerId, containerName } = dialog.dataset;

    button.disabled = true;
    button.textContent = 'Téléchargement…';
    try {
        const response = await fetch(`${API_BASE}/api/containers/${containerId}/logs/download`, {
            headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = `${containerName || containerId}-logs.txt`;
        link.click();
        URL.revokeObjectURL(url);
    } catch (error) {
        console.error(error);
        showToast('Les logs n’ont pas pu être téléchargés. Réessayez.', 'error');
    } finally {
        button.disabled = false;
        button.textContent = 'Télécharger';
    }
}

export function initLogsModalEvents() {
    const dialog = document.getElementById('logs-modal');
    if (!dialog) return;

    document.getElementById('close-logs-btn')?.addEventListener('click', () => dialog.close());
    // A click on the backdrop lands on the dialog element itself.
    dialog.addEventListener('click', (e) => {
        if (e.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => {
        logsSocket?.emit('stop-logs');
        logsSocket = null;
    });

    const download = document.getElementById('download-logs-btn');
    download?.addEventListener('click', () => downloadLogs(dialog, download));
}

/**
 * Asks before an action. `confirmLabel` repeats the action's verb; `tone: 'danger'` makes the
 * button red; `acknowledge`, when set, is a checkbox to tick before the button is enabled.
 */
export function openConfirmationModal({
    title,
    text,
    confirmLabel,
    tone = 'primary',
    acknowledge = null,
    onConfirm,
}) {
    const dialog = document.getElementById('confirmation-modal');
    const confirm = document.getElementById('confirmation-confirm-btn');
    const checkbox = document.getElementById('confirmation-checkbox');

    document.getElementById('confirmation-title').textContent = title;
    document.getElementById('confirmation-subtitle').textContent = text;
    document.getElementById('confirmation-checkbox-container').hidden = !acknowledge;
    document.getElementById('confirmation-checkbox-label').textContent = acknowledge ?? '';
    checkbox.checked = false;
    checkbox.onchange = () => {
        confirm.disabled = !checkbox.checked;
    };

    confirm.textContent = confirmLabel;
    confirm.className = `btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`;
    confirm.disabled = Boolean(acknowledge);

    dialog.returnValue = '';
    dialog.onclose = () => {
        if (dialog.returnValue === 'confirm') onConfirm();
    };
    dialog.showModal();
    // Focus the safe choice: a stray Enter cancels instead of confirming.
    document.getElementById('confirmation-cancel-btn').focus();
}
