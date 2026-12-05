import { actionContainer } from '../../api/containers.api.js';
import { initLogsModalEvents, openConfirmationModal, openLogsModal } from '../modal.js';
import { setRowBusy } from '../row.js';
import { showToast } from '../toast.js';
import { toggleMenu } from '../UI/menu.js';

// What each action says while it runs and once it is done. The verbs match the buttons.
const MESSAGES = {
    start: ['Démarrage de « {name} »…', '« {name} » est démarré.'],
    stop: ['Arrêt de « {name} »…', '« {name} » est arrêté.'],
    restart: ['Redémarrage de « {name} »…', '« {name} » est redémarré.'],
    pull: [
        'Mise à jour de « {name} » : téléchargement de l’image…',
        '« {name} » tourne sur l’image à jour.',
    ],
    remove: ['Suppression de « {name} »…', '« {name} » est supprimé.'],
};

export class ContainerActions {
    constructor({ grid, getSocket, logsView, terminal, panel }) {
        this.grid = grid;
        this.panel = panel;
        this.getSocketInstance = getSocket;
        this.logsView = logsView;
        this.terminal = terminal;
        this.gridElement = document.getElementById('containers-grid');

        this.gridElement?.addEventListener('click', (e) => this.handleClick(e));
        document
            .getElementById('panel-actions')
            ?.addEventListener('click', (e) => this.handleClick(e));
        // The palette, or a link to index.html#container=<id>, opens a container's panel.
        document.addEventListener('dockflow:open-container', (e) => this.openPanel(e.detail.id));
        initLogsModalEvents();
    }

    /** Opens the panel of a container of the list, if it is (still) there. */
    openPanel(id) {
        const container = this.grid.allContainers.find((c) => c.id === id || c.name === id);
        if (container) this.panel?.open(container);
    }

    handleClick(event) {
        const button = event.target.closest('button[data-action]');
        // A click anywhere else on a row (not on a link or another button) opens its panel.
        if (!button) {
            const row = event.target.closest('.ct-row');
            if (row && !event.target.closest('a, button')) this.openPanel(row.dataset.containerId);
            return;
        }
        const { action, id } = button.dataset;
        const container = this.grid.allContainers.find((c) => c.id === id);
        const name = container?.name || 'ce conteneur';

        if (action === 'open') {
            this.openPanel(id);
        } else if (action === 'logs') {
            openLogsModal(id, name, this.getSocketInstance(), this.logsView);
        } else if (action === 'terminal') {
            this.terminal.open(id, name);
        } else if (action === 'menu') {
            this.openMenu(button, id, name, container?.state === 'running');
        } else {
            this.confirmAndRun(action, id, name);
        }
    }

    openMenu(button, id, name, isRunning) {
        const run = (action) => () => this.confirmAndRun(action, id, name);
        toggleMenu(button, [
            ...(isRunning && document.body.dataset.terminal !== 'off'
                ? [{ label: 'Ouvrir un terminal', onSelect: () => this.terminal.open(id, name) }]
                : []),
            ...(isRunning ? [{ label: 'Redémarrer', onSelect: run('restart') }] : []),
            { label: 'Mettre à jour l’image', onSelect: run('pull') },
            'separator',
            { label: 'Supprimer', tone: 'danger', onSelect: run('remove') },
        ]);
    }

    confirmAndRun(action, id, name) {
        const run = () => this.run(action, id, name);
        // Stopping the container DockFlow itself runs in cuts this very page.
        const isSelf = name.toLowerCase().includes('dockflow');

        if (action === 'start') {
            run();
        } else if (action === 'stop' || action === 'restart') {
            const verb = action === 'stop' ? 'Arrêter' : 'Redémarrer';
            openConfirmationModal({
                title: `${verb} « ${name} » ?`,
                text: isSelf
                    ? 'C’est le conteneur de DockFlow : cette page sera coupée, et il faudra peut-être le relancer depuis le serveur.'
                    : action === 'stop'
                      ? 'Les services de ce conteneur ne répondront plus jusqu’au prochain démarrage.'
                      : 'Les services de ce conteneur seront indisponibles quelques secondes.',
                confirmLabel: verb,
                acknowledge: isSelf ? 'Je comprends que DockFlow sera coupé.' : null,
                onConfirm: run,
            });
        } else if (action === 'pull') {
            openConfirmationModal({
                title: `Mettre à jour « ${name} » ?`,
                text: 'DockFlow télécharge la dernière version de l’image puis recrée le conteneur avec la même configuration. En cas d’échec, l’ancien conteneur est remis en place. Les données hors volumes sont perdues.',
                confirmLabel: 'Mettre à jour',
                acknowledge: 'Les données à conserver sont dans des volumes.',
                onConfirm: run,
            });
        } else if (action === 'remove') {
            openConfirmationModal({
                title: `Supprimer « ${name} » ?`,
                text: 'Le conteneur et les données qui ne sont pas dans un volume sont supprimés définitivement. L’image et les volumes restent sur le serveur.',
                confirmLabel: 'Supprimer',
                tone: 'danger',
                acknowledge: 'Je comprends que c’est définitif.',
                onConfirm: run,
            });
        }
    }

    async run(action, id, name) {
        const row = this.gridElement.querySelector(`[data-container-id="${id}"]`);
        const [pending, done] = MESSAGES[action].map((text) => text.replace('{name}', name));
        const toast = showToast(pending, 'info', 0);
        setRowBusy(row, true);
        this.setPanelBusy(id, true);
        try {
            await actionContainer(id, action);
            toast.update(done, 'success');
            // The server pushes the new state as soon as Docker reports it; a reload is
            // only needed without the socket.
            if (!this.getSocketInstance()?.connected) {
                await this.grid.fetchAndRender();
            }
        } catch (error) {
            toast.update(error.message || 'L’action a échoué.', 'error', 8000);
        } finally {
            // The row may have been replaced by the state push in the meantime.
            setRowBusy(this.gridElement.querySelector(`[data-container-id="${id}"]`), false);
            this.setPanelBusy(id, false);
        }
    }

    setPanelBusy(id, busy) {
        if (this.panel?.currentId !== id) return;
        document.getElementById('panel-dot')?.toggleAttribute('data-busy', busy);
        for (const button of document.querySelectorAll('#panel-actions button')) {
            button.disabled = busy;
        }
    }
}
