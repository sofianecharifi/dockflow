// Command palette (Ctrl K / Cmd K, or the search button of the header): jump to a page or to a
// container from anywhere. Containers open their panel on the dashboard.
import { getContainers } from '../api/containers.api.js';
import { describeStatus } from '../format.js';
import { rankItems } from '../search.js';

const PAGES = [
    { label: 'Conteneurs', hint: 'Page', href: 'index.html' },
    { label: 'Ressources', hint: 'Page', href: 'resources.html' },
    { label: 'Stockage', hint: 'Page', href: 'storage.html' },
    { label: 'Journal', hint: 'Page', href: 'activity.html' },
    { label: 'Alertes', hint: 'Page', href: 'alerts.html' },
    { label: 'Compte', hint: 'Page', href: 'account.html' },
];

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

let dialog = null;
let items = [];
let shown = [];
let selected = 0;

function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'dialog palette';
    dialog.setAttribute('aria-label', 'Rechercher');
    dialog.innerHTML = `
        <div class="flex items-center gap-3 border-b border-line px-4">
            <svg class="h-4 w-4 shrink-0 text-faint" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input type="text" class="h-12 min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-faint"
                placeholder="Conteneur ou page…" aria-label="Rechercher" role="combobox" aria-expanded="true"
                aria-controls="palette-list" autocomplete="off" spellcheck="false">
            <kbd>Échap</kbd>
        </div>
        <ul id="palette-list" class="max-h-[min(24rem,60vh)] overflow-y-auto p-1.5" role="listbox"></ul>
        <p class="flex gap-4 border-t border-line px-4 py-2 text-xs text-faint">
            <span><kbd>↑</kbd> <kbd>↓</kbd> parcourir</span>
            <span><kbd>Entrée</kbd> ouvrir</span>
        </p>`;
    document.body.append(dialog);

    const input = dialog.querySelector('input');
    input.addEventListener('input', () => render(input.value));
    input.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            select((selected + step + shown.length) % Math.max(shown.length, 1));
        } else if (event.key === 'Enter') {
            event.preventDefault();
            choose(shown[selected]);
        }
    });
    dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
        const option = event.target.closest('[data-index]');
        if (option) choose(shown[Number(option.dataset.index)]);
    });
    dialog.addEventListener('mousemove', (event) => {
        const option = event.target.closest('[data-index]');
        if (option && Number(option.dataset.index) !== selected)
            select(Number(option.dataset.index));
    });
}

function select(index) {
    selected = index;
    for (const option of dialog.querySelectorAll('[data-index]')) {
        const isSelected = Number(option.dataset.index) === index;
        option.setAttribute('aria-selected', String(isSelected));
        if (isSelected) {
            option.scrollIntoView({ block: 'nearest' });
            dialog.querySelector('input').setAttribute('aria-activedescendant', option.id);
        }
    }
}

function render(query) {
    shown = rankItems(items, query);
    const list = dialog.querySelector('ul');
    list.replaceChildren();
    if (!shown.length) {
        const empty = document.createElement('li');
        empty.className = 'px-3 py-6 text-center text-sm text-muted';
        empty.textContent = 'Aucun conteneur ni page ne correspond.';
        list.append(empty);
        return;
    }
    shown.forEach((item, index) => {
        const option = document.createElement('li');
        option.id = `palette-option-${index}`;
        option.className = 'palette-item';
        option.setAttribute('role', 'option');
        option.dataset.index = index;
        if (item.tone !== undefined) {
            const dot = document.createElement('span');
            dot.className = 'dot';
            dot.dataset.tone = item.tone;
            option.append(dot);
        }
        const label = document.createElement('span');
        label.className = 'min-w-0 truncate';
        label.textContent = item.label;
        const hint = document.createElement('span');
        hint.className = 'min-w-0 truncate text-xs text-faint';
        hint.textContent = item.hint;
        const key = document.createElement('kbd');
        key.className = 'hint-key';
        key.textContent = '↵';
        option.append(label, hint, key);
        list.append(option);
    });
    select(0);
}

function choose(item) {
    if (!item) return;
    dialog.close();
    if (item.href) {
        window.location.href = item.href;
    } else {
        item.run();
    }
}

async function loadContainers() {
    try {
        const containers = await getContainers();
        return containers.map((c) => ({
            label: c.name,
            hint: c.image,
            search: `${c.image} ${c.project ?? ''}`,
            tone: describeStatus(c.state, c.status).tone,
            run: () => openContainer(c.id),
        }));
    } catch {
        // Docker down or offline: pages stay reachable.
        return [];
    }
}

/** On the dashboard, opens the container's panel; elsewhere, goes to the dashboard first. */
function openContainer(id) {
    if (document.getElementById('containers-grid')) {
        document.dispatchEvent(new CustomEvent('dockflow:open-container', { detail: { id } }));
    } else {
        window.location.href = `index.html#container=${encodeURIComponent(id)}`;
    }
}

export async function openPalette() {
    if (!dialog) build();
    if (dialog.open) return;
    const input = dialog.querySelector('input');
    input.value = '';
    items = [...PAGES];
    render('');
    dialog.showModal();
    input.focus();
    const containers = await loadContainers();
    // Containers first: they are what people search for most.
    items = [...containers, ...PAGES];
    render(input.value);
}

/** Wires Ctrl K / Cmd K and the header's search buttons. */
export function initPalette() {
    for (const label of document.querySelectorAll('[data-shortcut-label]')) {
        label.textContent = isMac ? '⌘ K' : 'Ctrl K';
    }
    for (const button of document.querySelectorAll('[data-open-palette]')) {
        button.addEventListener('click', openPalette);
    }
    document.addEventListener('keydown', (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
            // The terminal keeps Ctrl K (clear line) for the shell.
            if (event.target.closest?.('.xterm')) return;
            event.preventDefault();
            openPalette();
        }
    });
}
