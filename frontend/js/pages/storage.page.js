import { apiJson } from '../api/api.js';
import { clearToken, fetchUserProfile, getToken } from '../auth.store.js';
import { FolderBrowser } from '../components/folder-browser.js';
import { initHeader, setHeaderUser } from '../components/header.js';
import { showHttpsWarning } from '../components/https-warning.js';
import { openConfirmationModal } from '../components/modal.js';
import { initPullToRefresh } from '../components/pull-refresh.js';
import { showToast } from '../components/toast.js';
import { formatAge, formatBytes } from '../format.js';

showHttpsWarning();

const $ = (id) => document.getElementById(id);
const PARTS = [
    ['images', 'Images'],
    ['containers', 'Conteneurs'],
    ['volumes', 'Volumes'],
    ['buildCache', 'Cache de build'],
    ['other', 'Hors Docker'],
];

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function cell(className, ...children) {
    const td = element('td', className);
    td.append(...children);
    return td;
}

const pad = (n) => String(n).padStart(2, '0');

/** The archive's name as the server builds it: "data-20261215-093005.tar.gz". */
function backupFileName(volume, date = new Date()) {
    const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
    const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    return `${volume}-${day}-${time}.tar.gz`;
}

/** "2 conteneurs", or a grey badge with `unusedLabel` when nothing uses it. */
function usedBy(count, unusedLabel) {
    if (count > 0) return element('span', 'text-sm', `${count} conteneur${count > 1 ? 's' : ''}`);
    const badge = element('span', 'badge', unusedLabel);
    badge.dataset.tone = 'idle';
    return badge;
}

class StoragePage {
    constructor() {
        this.data = null;
        initHeader();
        for (const button of document.querySelectorAll('[data-cleanup]')) {
            button.addEventListener('click', () => this.confirmCleanup(button));
        }
        $('backup-cancel-btn').addEventListener('click', () => $('backup-modal').close());
        $('backup-form').addEventListener('submit', (e) => this.backup(e));
        this.browser = new FolderBrowser({
            crumbs: $('browser-crumbs'),
            input: $('backup-path'),
            edit: $('browser-edit'),
            list: $('browser-list'),
            create: $('browser-new'),
            onChange: (path) => {
                $('backup-file').textContent =
                    `${path === '/' ? '' : path}/${backupFileName(this.backupVolume.name)}`;
                $('backup-submit-btn').disabled = path === '/';
            },
        });
        this.load();
        this.loadUser();
        initPullToRefresh(() => this.load());
    }

    async loadUser() {
        try {
            const user = await fetchUserProfile();
            setHeaderUser(user);
            document.body.dataset.role = user.role;
        } catch (error) {
            if (error.message === 'Session expirée') {
                clearToken();
                window.location.href = 'login.html';
            }
        }
    }

    async load() {
        try {
            this.data = await apiJson('/api/storage');
        } catch (error) {
            console.error('Storage load failed:', error);
            showToast('Le stockage n’a pas pu être lu. Docker répond-il ?', 'error');
            return;
        }
        this.renderDisk();
        this.renderCleanup();
        this.renderImages();
        this.renderVolumes();
    }

    renderDisk() {
        const { disk, totals } = this.data;
        const docker = totals.images + totals.containers + totals.volumes + totals.buildCache;
        const parts = { ...totals, other: Math.max(disk.used - docker, 0) };
        $('disk-used').textContent = formatBytes(disk.used);
        $('disk-total').textContent = `utilisés sur ${formatBytes(disk.total)}`;

        const bar = $('disk-bar');
        bar.replaceChildren();
        for (const [key, label] of PARTS) {
            if (!parts[key] || !disk.total) continue;
            const segment = element('span');
            segment.dataset.part = key;
            segment.style.width = `${(100 * parts[key]) / disk.total}%`;
            segment.title = `${label} : ${formatBytes(parts[key])}`;
            bar.append(segment);
        }
        bar.setAttribute(
            'aria-label',
            `${formatBytes(disk.used)} utilisés sur ${formatBytes(disk.total)}`,
        );

        $('disk-legend').replaceChildren(
            ...PARTS.map(([key, label]) => {
                const item = element('li', 'flex items-center gap-2');
                const swatch = element('span', 'swatch');
                swatch.dataset.part = key;
                item.append(
                    swatch,
                    element('span', 'text-muted', label),
                    element('span', 'num ml-auto lg:ml-0', formatBytes(parts[key])),
                );
                return item;
            }),
            (() => {
                const free = element('li', 'flex items-center gap-2');
                const swatch = element('span', 'swatch bg-raised');
                free.append(
                    swatch,
                    element('span', 'text-muted', 'Libre'),
                    element('span', 'num ml-auto lg:ml-0', formatBytes(disk.total - disk.used)),
                );
                return free;
            })(),
        );
    }

    renderCleanup() {
        const { images, totals } = this.data;
        const sum = (list) => list.reduce((total, image) => total + image.size, 0);
        const dangling = images.filter((image) => image.dangling && image.containers === 0);
        const unused = images.filter((image) => image.containers === 0);
        const sizes = {
            dangling: sum(dangling),
            unused: sum(unused),
            'build-cache': totals.buildCache,
        };
        $('dangling-size').textContent = formatBytes(sizes.dangling);
        $('unused-size').textContent = formatBytes(sizes.unused);
        $('build-cache-size').textContent = formatBytes(sizes['build-cache']);
        for (const button of document.querySelectorAll('[data-cleanup]')) {
            button.disabled = !sizes[button.dataset.cleanup];
        }
    }

    renderImages() {
        const { images } = this.data;
        $('images-summary').textContent =
            `${images.length} image${images.length > 1 ? 's' : ''}, ${formatBytes(this.data.totals.images)}`;
        $('images-body').replaceChildren(
            ...images.map((image) => {
                const shortId = image.id.replace('sha256:', '').slice(0, 12);
                const name = element('div', 'min-w-0');
                name.append(
                    element(
                        'p',
                        'truncate font-mono text-[0.8125rem]',
                        image.tags[0] ?? 'Sans nom',
                    ),
                    element(
                        'p',
                        'truncate text-xs text-faint',
                        image.tags.length > 1 ? `aussi ${image.tags.slice(1).join(', ')}` : shortId,
                    ),
                );
                const remove = element('button', 'btn btn-ghost btn-sm', 'Supprimer');
                remove.type = 'button';
                remove.dataset.admin = '';
                remove.hidden = image.containers > 0;
                remove.addEventListener('click', () => this.confirmRemoveImage(image));

                const row = element('tr');
                row.append(
                    cell('max-w-[22rem]', name),
                    cell('num text-right', formatBytes(image.size)),
                    cell('hidden text-muted sm:table-cell', formatAge(image.createdAt)),
                    cell('', usedBy(image.containers, 'Inutilisée')),
                    cell('text-right', remove),
                );
                return row;
            }),
        );
    }

    renderVolumes() {
        const { volumes } = this.data;
        $('volumes-summary').textContent =
            `${volumes.length} volume${volumes.length > 1 ? 's' : ''}, ${formatBytes(this.data.totals.volumes)}`;
        if (volumes.length === 0) {
            const row = element('tr');
            row.append(cell('py-6 text-center text-muted', 'Aucun volume sur ce serveur.'));
            row.firstChild.colSpan = 4;
            $('volumes-body').replaceChildren(row);
            return;
        }
        $('volumes-body').replaceChildren(
            ...volumes.map((volume) => {
                const name = element('div', 'min-w-0');
                name.append(
                    element(
                        'p',
                        'truncate font-mono text-[0.8125rem]',
                        volume.anonymous ? volume.name.slice(0, 12) : volume.name,
                    ),
                    element(
                        'p',
                        'text-xs text-faint',
                        volume.anonymous ? 'Volume anonyme' : volume.driver,
                    ),
                );
                const remove = element('button', 'btn btn-ghost btn-sm', 'Supprimer');
                remove.type = 'button';
                remove.dataset.admin = '';
                remove.hidden = volume.containers > 0;
                remove.addEventListener('click', () => this.confirmRemoveVolume(volume));

                const save = element('button', 'btn btn-ghost btn-sm', 'Sauvegarder');
                save.type = 'button';
                save.dataset.admin = '';
                save.addEventListener('click', () => this.openBackup(volume));

                const actions = element(
                    'div',
                    'flex flex-col items-end gap-1 sm:flex-row sm:justify-end',
                );
                actions.append(save, remove);
                const row = element('tr');
                row.append(
                    cell('max-w-[22rem]', name),
                    cell('num text-right', volume.size < 0 ? '–' : formatBytes(volume.size)),
                    cell('', usedBy(volume.containers, 'Inutilisé')),
                    cell('', actions),
                );
                return row;
            }),
        );
    }

    /**
     * Runs a cleanup with a pending toast, then reloads the page's numbers. The cleanup
     * buttons stay disabled meanwhile: a second click would only stack identical toasts.
     */
    async run(pending, task, done) {
        if (this.running) return;
        this.running = true;
        for (const button of document.querySelectorAll('[data-cleanup]')) button.disabled = true;
        const toast = showToast(pending, 'info', 0);
        try {
            const result = await task();
            toast.update(done(result), 'success');
            await this.load();
        } catch (error) {
            toast.update(error.message || 'L’opération a échoué.', 'error', 8000);
            this.renderCleanup();
        } finally {
            this.running = false;
        }
    }

    confirmCleanup(button) {
        const kind = button.dataset.cleanup;
        const freed = (result) =>
            result.reclaimed > 0
                ? `${formatBytes(result.reclaimed)} libérés.`
                : 'Rien à libérer : tout est encore utilisé.';
        if (kind === 'dangling') {
            this.run(
                'Suppression des images orphelines…',
                () =>
                    apiJson('/api/storage/images/prune', { method: 'POST', body: { all: false } }),
                freed,
            );
        } else if (kind === 'unused') {
            openConfirmationModal({
                title: 'Supprimer les images inutilisées ?',
                text: 'Toutes les images qu’aucun conteneur n’utilise sont supprimées. Un futur conteneur qui en a besoin la retéléchargera.',
                confirmLabel: 'Supprimer',
                tone: 'danger',
                onConfirm: () =>
                    this.run(
                        'Suppression des images inutilisées…',
                        () =>
                            apiJson('/api/storage/images/prune', {
                                method: 'POST',
                                body: { all: true },
                            }),
                        freed,
                    ),
            });
        } else {
            this.run(
                'Vidage du cache de build…',
                () => apiJson('/api/storage/build-cache/prune', { method: 'POST' }),
                freed,
            );
        }
    }

    confirmRemoveImage(image) {
        const name = image.tags[0] ?? image.id.replace('sha256:', '').slice(0, 12);
        openConfirmationModal({
            title: `Supprimer l’image « ${name} » ?`,
            text: 'Aucun conteneur ne l’utilise. Elle pourra être retéléchargée plus tard.',
            confirmLabel: 'Supprimer',
            tone: 'danger',
            onConfirm: () =>
                this.run(
                    `Suppression de « ${name} »…`,
                    () =>
                        apiJson(`/api/storage/images/${encodeURIComponent(image.id)}`, {
                            method: 'DELETE',
                        }),
                    () => `« ${name} » est supprimée.`,
                ),
        });
    }

    openBackup(volume) {
        this.backupVolume = volume;
        const label = volume.anonymous ? volume.name.slice(0, 12) : volume.name;
        $('backup-title').textContent = `Sauvegarder le volume « ${label} »`;
        $('backup-in-use').hidden = volume.containers === 0;
        $('backup-error').hidden = true;
        this.browser.setEditing(false);
        this.browser.list.replaceChildren();
        $('backup-submit-btn').disabled = true;
        this.browser.open(this.data.backupDir);
        $('backup-modal').showModal();
    }

    async backup(e) {
        e.preventDefault();
        const button = $('backup-submit-btn');
        const error = $('backup-error');
        const path = this.browser.path;
        error.hidden = true;
        button.disabled = true;
        button.textContent = 'Sauvegarde…';
        try {
            const result = await apiJson(
                `/api/storage/volumes/${encodeURIComponent(this.backupVolume.name)}/backup`,
                { method: 'POST', body: { path } },
            );
            this.data.backupDir = result.file.slice(0, result.file.lastIndexOf('/'));
            $('backup-modal').close();
            showToast(
                `Sauvegardé dans ${result.file} (${formatBytes(result.size)}).`,
                'success',
                8000,
            );
        } catch (err) {
            error.textContent = err.message || 'La sauvegarde a échoué.';
            error.hidden = false;
        } finally {
            button.disabled = false;
            button.textContent = 'Sauvegarder ici';
        }
    }

    confirmRemoveVolume(volume) {
        openConfirmationModal({
            title: `Supprimer le volume « ${volume.anonymous ? volume.name.slice(0, 12) : volume.name} » ?`,
            text: 'Les données qu’il contient sont effacées définitivement.',
            confirmLabel: 'Supprimer',
            tone: 'danger',
            acknowledge: 'Je comprends que ces données seront perdues.',
            onConfirm: () =>
                this.run(
                    'Suppression du volume…',
                    () =>
                        apiJson(`/api/storage/volumes/${encodeURIComponent(volume.name)}`, {
                            method: 'DELETE',
                        }),
                    () => 'Le volume est supprimé.',
                ),
        });
    }
}

document.addEventListener('DOMContentLoaded', () => {
    if (!getToken()) {
        window.location.href = 'login.html';
        return;
    }
    new StoragePage();
});
