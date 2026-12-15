import { actionContainer, actionProject } from '../../api/containers.api.js';
import { bulkSummary, bulkTargets, projectTargets } from '../../containers.js';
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
const BULK_PENDING = {
    start: 'Démarrage',
    stop: 'Arrêt',
    restart: 'Redémarrage',
    pull: 'Mise à jour',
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
        document.getElementById('bulk-bar')?.addEventListener('click', (e) => {
            const button = e.target.closest('button[data-bulk]');
            if (button) this.bulk(button.dataset.bulk);
        });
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
        const projectMenu = event.target.closest('button[data-project-menu]');
        if (projectMenu) {
            this.openProjectMenu(projectMenu, projectMenu.dataset.projectMenu);
            return;
        }
        const row = event.target.closest('.ct-row');
        // The checkbox ticks itself; in the phone's selection mode the rest of a row ticks it.
        if (event.target.closest('.ct-check')) return;
        if (row && this.grid.isSelecting() && !event.target.closest('.star')) {
            const { containerId } = row.dataset;
            this.grid.setSelected(containerId, !this.grid.selected.has(containerId));
            return;
        }
        const button = event.target.closest('button[data-action]');
        // A click anywhere else on a row (not on a link or another button) opens its panel.
        if (!button) {
            if (row && !event.target.closest('a, button')) this.openPanel(row.dataset.containerId);
            return;
        }
        this.act(button.dataset.action, button.dataset.id, button);
    }

    /** Runs a row action (also used by the keyboard shortcuts, without `button`). */
    act(action, id, button) {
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

    /** Runs an action on every selected container it applies to, confirmed as for one row. */
    bulk(action) {
        const targets = bulkTargets(this.grid.allContainers, this.grid.selected, action);
        if (!targets.length) return;
        const run = () => this.runMany(action, targets);
        if (action === 'start') {
            run();
            return;
        }
        const verb = action === 'stop' ? 'Arrêter' : 'Redémarrer';
        const isSelf = targets.some((c) => (c.name || '').toLowerCase().includes('dockflow'));
        const count = targets.length;
        openConfirmationModal({
            title: `${verb} ${count} conteneur${count > 1 ? 's' : ''} ?`,
            text: `${targets.map((c) => `« ${c.name} »`).join(', ')}. ${
                isSelf
                    ? 'Le conteneur de DockFlow en fait partie : cette page sera coupée, et il faudra peut-être le relancer depuis le serveur.'
                    : action === 'stop'
                      ? 'Leurs services ne répondront plus jusqu’au prochain démarrage.'
                      : 'Leurs services seront indisponibles quelques secondes.'
            }`,
            confirmLabel: verb,
            acknowledge: isSelf ? 'Je comprends que DockFlow sera coupé.' : null,
            onConfirm: run,
        });
    }

    /** One request per container, all at once; failed ones stay selected to try again. */
    async runMany(action, targets) {
        let finished = 0;
        const total = `${targets.length} conteneur${targets.length > 1 ? 's' : ''}`;
        const pending = () =>
            `${BULK_PENDING[action]} de ${total}… (${finished}/${targets.length})`;
        const toast = showToast(pending(), 'info', 0);
        const failures = [];
        await Promise.all(
            targets.map(async ({ id, name }) => {
                this.grid.setSelected(id, false);
                setRowBusy(this.gridElement.querySelector(`[data-container-id="${id}"]`), true);
                this.setPanelBusy(id, true);
                try {
                    await actionContainer(id, action);
                } catch (error) {
                    failures.push({ name, message: error.message || 'L’action a échoué.' });
                    this.grid.setSelected(id, true);
                } finally {
                    setRowBusy(
                        this.gridElement.querySelector(`[data-container-id="${id}"]`),
                        false,
                    );
                    this.setPanelBusy(id, false);
                    finished++;
                    toast?.update(pending(), 'info', 0);
                }
            }),
        );
        const summary = bulkSummary(action, targets.length - failures.length, failures);
        toast?.update(
            summary,
            failures.length ? 'error' : 'success',
            failures.length ? 10000 : 4000,
        );
        if (!this.getSocketInstance()?.connected) await this.grid.fetchAndRender();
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

    /** The menu of a Compose project header: only the actions some container needs. */
    openProjectMenu(button, project) {
        const item = (action, label) =>
            projectTargets(this.grid.allContainers, project, action).length
                ? [{ label, onSelect: () => this.confirmProject(action, project) }]
                : [];
        // Never empty: a container is either running (stop, restart) or not (start).
        toggleMenu(button, [
            ...item('start', 'Démarrer tout'),
            ...item('restart', 'Redémarrer tout'),
            ...item('stop', 'Arrêter tout'),
            ...item('pull', 'Mettre à jour'),
        ]);
    }

    confirmProject(action, project) {
        const targets = projectTargets(this.grid.allContainers, project, action);
        const run = () => this.runProject(action, project, targets);
        if (action === 'start') {
            run();
            return;
        }
        const verb = { stop: 'Arrêter', restart: 'Redémarrer', pull: 'Mettre à jour' }[action];
        const names = targets.map((c) => `« ${c.name} »`).join(', ');
        openConfirmationModal({
            title: `${verb} le projet « ${project} » ?`,
            text: `${names}. ${
                action === 'stop'
                    ? 'Leurs services ne répondront plus jusqu’au prochain démarrage.'
                    : action === 'restart'
                      ? 'Leurs services seront indisponibles quelques secondes.'
                      : 'DockFlow télécharge la dernière version de chaque image puis recrée le conteneur avec la même configuration, un par un. Les données hors volumes sont perdues.'
            } Le conteneur de DockFlow, s’il en fait partie, reste en marche.`,
            confirmLabel: verb,
            acknowledge:
                action === 'pull' ? 'Les données à conserver sont dans des volumes.' : null,
            onConfirm: run,
        });
    }

    /** One request for the whole project; the server orders the containers by dependency. */
    async runProject(action, project, targets) {
        const busy = (on) => {
            for (const { id } of targets) {
                setRowBusy(this.gridElement.querySelector(`[data-container-id="${id}"]`), on);
                this.setPanelBusy(id, on);
            }
        };
        const toast = showToast(`${BULK_PENDING[action]} du projet « ${project} »…`, 'info', 0);
        busy(true);
        try {
            const { results } = await actionProject(project, action);
            const failures = results.filter((r) => !r.ok);
            toast?.update(
                bulkSummary(action, results.length - failures.length, failures) ||
                    'Aucun conteneur concerné.',
                failures.length ? 'error' : 'success',
                failures.length ? 10000 : 4000,
            );
        } catch (error) {
            toast?.update(error.message || 'L’action a échoué.', 'error', 8000);
        } finally {
            busy(false);
        }
        if (!this.getSocketInstance()?.connected) await this.grid.fetchAndRender();
    }

    setPanelBusy(id, busy) {
        if (this.panel?.currentId !== id) return;
        document.getElementById('panel-dot')?.toggleAttribute('data-busy', busy);
        for (const button of document.querySelectorAll('#panel-actions button')) {
            button.disabled = busy;
        }
    }
}
