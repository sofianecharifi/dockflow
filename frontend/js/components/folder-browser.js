import { apiJson } from '../api/api.js';
import { formatAge, formatBytes } from '../format.js';

const FOLDER_ICON =
    '<svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.5h8.4A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>';
const ARCHIVE_ICON =
    '<svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/></svg>';
const UP_ICON =
    '<svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
const CHEVRON =
    '<svg class="browser-chevron h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

// "-20261215-093005.tar.gz", the date part of a backup's name.
const TAIL = /-\d{8}-\d{6}\.(tar\.gz|tgz)$/;

/** "/var/backups" → [["/", "/"], ["var", "/var"], ["backups", "/var/backups"]]. */
export function pathCrumbs(path) {
    const crumbs = [['/', '/']];
    let current = '';
    for (const part of path.split('/').filter(Boolean)) {
        current += `/${part}`;
        crumbs.push([part, current]);
    }
    return crumbs;
}

/** `name` appended to `dir`, or null when it is not a single folder name. */
export function childPath(dir, name) {
    const clean = name.trim();
    if (!clean || clean === '.' || clean === '..' || /[/:\p{Cc}]/u.test(clean)) return null;
    return `${dir === '/' ? '' : dir}/${clean}`;
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function row(icon, label, { onClick, className = '', meta, disabled } = {}) {
    const li = element('li');
    const item = element(onClick ? 'button' : 'div', `browser-item ${className}`);
    if (onClick) {
        item.type = 'button';
        item.disabled = Boolean(disabled);
        item.addEventListener('click', onClick);
    }
    item.insertAdjacentHTML('beforeend', icon);
    // The end of a name (an archive's date) matters most: cut in the middle instead.
    const cut = label.search(TAIL) > 0 ? label.search(TAIL) : label.length;
    const name = element('span', 'browser-name');
    name.append(
        element('span', 'browser-name-head', label.slice(0, cut)),
        element('span', 'browser-name-tail', label.slice(cut)),
    );
    name.title = label;
    item.append(name);
    if (meta) {
        const [main, extra] = [meta].flat();
        const span = element('span', 'browser-meta num', main);
        if (extra) span.append(element('span', 'browser-meta-extra', ` · ${extra}`));
        item.append(span);
    }
    if (onClick && !disabled) item.insertAdjacentHTML('beforeend', CHEVRON);
    li.append(item);
    return li;
}

/**
 * The folder picker of the backup dialog: breadcrumbs, the folders and the archives already
 * there, a free path field, and a folder name to create. `onChange(path)` follows the selection.
 */
export class FolderBrowser {
    constructor({ crumbs, input, edit, list, create, onChange }) {
        Object.assign(this, { crumbs, input, edit, list, create, onChange });
        this.path = '/';
        this.request = 0;
        edit.addEventListener('click', () => this.setEditing(input.hidden));
        input.addEventListener('keydown', (event) => {
            // Enter opens the typed folder instead of submitting the dialog.
            if (event.key === 'Enter') {
                event.preventDefault();
                this.setEditing(false);
                this.open(input.value.trim() || '/');
            } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                this.setEditing(false);
            }
        });
        create.addEventListener('click', () => this.askFolderName());
    }

    setEditing(on) {
        this.input.hidden = !on;
        this.crumbs.hidden = on;
        this.edit.setAttribute('aria-pressed', String(on));
        if (on) {
            this.input.value = this.path;
            this.input.focus();
            this.input.select();
        }
    }

    async open(path) {
        const request = ++this.request;
        this.list.setAttribute('aria-busy', 'true');
        try {
            const listing = await apiJson(`/api/storage/browse?path=${encodeURIComponent(path)}`);
            if (request !== this.request) return;
            this.show(listing);
        } catch (error) {
            if (request !== this.request) return;
            // Keep the current folder: the typed one was refused (system folder, bad path).
            this.showError(error.message || 'Lecture du dossier impossible.');
        } finally {
            if (request === this.request) this.list.removeAttribute('aria-busy');
        }
    }

    show(listing) {
        this.path = listing.path;
        this.onChange(this.path);
        this.renderCrumbs();
        const rows = [];
        if (listing.parent !== null) {
            rows.push(
                row(UP_ICON, 'Dossier parent', {
                    className: 'is-up',
                    onClick: () => this.open(listing.parent),
                }),
            );
        }
        if (!listing.exists) {
            rows.push(this.note('Ce dossier n’existe pas encore : il sera créé à la sauvegarde.'));
        }
        for (const folder of listing.folders) {
            rows.push(
                row(FOLDER_ICON, folder.name, {
                    className: 'is-folder',
                    meta: folder.forbidden ? 'Système' : undefined,
                    disabled: folder.forbidden,
                    onClick: () => this.open(childPath(this.path, folder.name)),
                }),
            );
        }
        for (const backup of listing.backups) {
            rows.push(
                row(ARCHIVE_ICON, backup.name, {
                    className: 'is-archive',
                    meta: [formatBytes(backup.size), formatAge(backup.modified)],
                }),
            );
        }
        if (listing.exists && !listing.folders.length && !listing.backups.length) {
            rows.push(this.note('Dossier vide : la sauvegarde sera la première ici.'));
        }
        this.list.replaceChildren(...rows);
        this.list.scrollTop = 0;
    }

    renderCrumbs() {
        const crumbs = pathCrumbs(this.path);
        this.crumbs.replaceChildren(
            ...crumbs.flatMap(([label, path], index) => {
                const last = index === crumbs.length - 1;
                const crumb = element('button', 'browser-crumb', label);
                crumb.type = 'button';
                if (last) crumb.setAttribute('aria-current', 'location');
                else crumb.addEventListener('click', () => this.open(path));
                // "/ var / backups": the root is itself the first slash.
                return index < 2 ? [crumb] : [element('span', 'browser-sep', '/'), crumb];
            }),
        );
        // Long paths: keep the current folder in view.
        this.crumbs.scrollLeft = this.crumbs.scrollWidth;
    }

    note(text) {
        return element('li', 'browser-note', text);
    }

    showError(text) {
        const note = this.note(text);
        note.classList.add('is-error');
        note.setAttribute('role', 'alert');
        this.list.querySelector('.browser-note.is-error')?.remove();
        this.list.prepend(note);
    }

    /** A name field in place of the button; Enter opens the new folder (created on backup). */
    askFolderName() {
        const field = element('input', 'browser-path font-mono');
        Object.assign(field, {
            type: 'text',
            placeholder: 'Nom du nouveau dossier',
            autocomplete: 'off',
            spellcheck: false,
        });
        field.setAttribute('aria-label', 'Nom du nouveau dossier');
        field.setAttribute('autocapitalize', 'off');
        const restore = () => {
            field.replaceWith(this.create);
            this.create.focus();
        };
        field.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                restore();
            } else if (event.key === 'Enter') {
                event.preventDefault();
                const path = childPath(this.path, field.value);
                if (!path) {
                    field.setCustomValidity('Un nom simple, sans « / ».');
                    field.reportValidity();
                    return;
                }
                restore();
                this.open(path);
            }
        });
        field.addEventListener('input', () => field.setCustomValidity(''));
        field.addEventListener('blur', () => field.isConnected && !field.value && restore());
        this.create.replaceWith(field);
        field.focus();
    }
}
