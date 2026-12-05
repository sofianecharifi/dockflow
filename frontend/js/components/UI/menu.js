// A small popover menu anchored to a button: arrow keys, Escape and outside clicks close it,
// and focus returns to the button. One menu is open at a time.

let current = null;

function closeMenu({ restoreFocus = true } = {}) {
    if (!current) return;
    const { element, anchor, cleanup } = current;
    current = null;
    cleanup();
    element.setAttribute('data-closing', '');
    // Shrinks out, then leaves; without animations (reduced motion) it leaves at once.
    element.addEventListener('animationend', () => element.remove(), { once: true });
    setTimeout(() => element.remove(), 200);
    anchor.setAttribute('aria-expanded', 'false');
    if (restoreFocus) anchor.focus();
}

function position(element, anchor) {
    const box = anchor.getBoundingClientRect();
    const gap = 6;
    element.style.right = `${Math.max(8, window.innerWidth - box.right)}px`;
    // Open upwards when the menu would overflow the bottom of the viewport.
    if (box.bottom + gap + element.offsetHeight > window.innerHeight - 8) {
        element.style.bottom = `${window.innerHeight - box.top + gap}px`;
        element.dataset.side = 'top';
    } else {
        element.style.top = `${box.bottom + gap}px`;
    }
}

/**
 * Opens a menu under `anchor`. Items: { label, onSelect, href, tone: 'danger' } or 'separator'.
 * Clicking the anchor of the open menu closes it.
 */
export function toggleMenu(anchor, items) {
    if (current?.anchor === anchor) {
        closeMenu();
        return;
    }
    closeMenu({ restoreFocus: false });

    const element = document.createElement('div');
    element.className = 'menu';
    element.setAttribute('role', 'menu');

    for (const item of items) {
        if (item === 'separator') {
            const separator = document.createElement('div');
            separator.className = 'menu-separator';
            separator.setAttribute('role', 'separator');
            element.append(separator);
            continue;
        }
        const entry = document.createElement(item.href ? 'a' : 'button');
        entry.className = 'menu-item';
        entry.setAttribute('role', 'menuitem');
        entry.textContent = item.label;
        if (item.tone) entry.dataset.tone = item.tone;
        if (item.href) {
            entry.href = item.href;
        } else {
            entry.type = 'button';
            entry.addEventListener('click', () => {
                closeMenu();
                item.onSelect();
            });
        }
        element.append(entry);
    }

    document.body.append(element);
    position(element, anchor);
    anchor.setAttribute('aria-expanded', 'true');

    const entries = [...element.querySelectorAll('.menu-item')];
    entries[0]?.focus();

    const onKey = (event) => {
        const index = entries.indexOf(document.activeElement);
        if (event.key === 'Escape') {
            event.preventDefault();
            closeMenu();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            entries[(index + step + entries.length) % entries.length].focus();
        } else if (event.key === 'Tab') {
            closeMenu({ restoreFocus: false });
        }
    };
    const onPointer = (event) => {
        if (!element.contains(event.target) && !anchor.contains(event.target)) {
            closeMenu({ restoreFocus: false });
        }
    };
    const onScroll = () => closeMenu({ restoreFocus: false });

    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', onScroll);
    window.addEventListener('scroll', onScroll, { passive: true });
    current = {
        element,
        anchor,
        cleanup: () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('pointerdown', onPointer);
            window.removeEventListener('resize', onScroll);
            window.removeEventListener('scroll', onScroll);
        },
    };
}
