// Keyboard shortcuts of the container list, listed in the "?" dialog. The row cursor is the real
// focus (on the row's name button), so Enter opens the panel natively and screen readers follow.

const TYPING =
    'input:not([type="checkbox"]), textarea, select, [contenteditable], .xterm, [role="menu"]';

export function initShortcuts({ grid, actions }) {
    const help = document.getElementById('shortcuts-dialog');
    help?.addEventListener('click', (event) => {
        if (event.target === help) help.close();
    });

    document.addEventListener('keydown', (event) => {
        // Ctrl K (palette), browser and system shortcuts keep their modifiers. Shift is allowed:
        // "?" and, on AZERTY keyboards, "/" need it.
        if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
        if (event.target.closest?.(TYPING) || document.querySelector('dialog[open]')) return;

        const row = document.activeElement?.closest('.ct-row');
        const id = row?.dataset.containerId;
        const container = grid.allContainers.find((c) => c.id === id);
        const isAdmin = document.body.dataset.role === 'admin';
        const { key } = event;

        if (key === '/') {
            grid.searchInput?.focus();
        } else if (key === '?') {
            help?.showModal();
        } else if (key === 'j' || key === 'k' || key === 'ArrowDown' || key === 'ArrowUp') {
            // Arrows scroll the page until a row has the focus.
            if (key.startsWith('Arrow') && !row) return;
            const rows = [...grid.grid.querySelectorAll('.ct-row:not([hidden])')];
            const step = key === 'j' || key === 'ArrowDown' ? 1 : -1;
            const index = rows.indexOf(row);
            const next =
                index === -1 ? rows[0] : rows[Math.min(Math.max(index + step, 0), rows.length - 1)];
            next?.querySelector('.ct-open')?.focus();
        } else if (key === 'l' && container) {
            actions.act('logs', id);
        } else if (key === 'r' && container?.state === 'running' && isAdmin) {
            actions.act('restart', id);
        } else if (key === 'x' && container && isAdmin) {
            grid.setSelected(id, !grid.selected.has(id));
        } else {
            return;
        }
        event.preventDefault();
    });
}
