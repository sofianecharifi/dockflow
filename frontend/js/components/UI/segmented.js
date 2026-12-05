// Segmented controls (".segmented" with aria-pressed buttons): one thumb slides under the
// selected option. Without JS, or before this runs, the selected button paints its own background.

function place(group) {
    const selected = group.querySelector('button[aria-pressed="true"]');
    if (!selected?.offsetWidth) return;
    group.style.setProperty('--thumb-x', `${selected.offsetLeft}px`);
    group.style.setProperty('--thumb-width', `${selected.offsetWidth}px`);
}

/** Adds the sliding thumb to every segmented control under `root`. */
export function initSegmented(root = document) {
    for (const group of root.querySelectorAll('.segmented:not([data-thumb])')) {
        place(group);
        // Set after the first placement so the thumb appears in place instead of sliding in.
        requestAnimationFrame(() => group.setAttribute('data-thumb', ''));
        new MutationObserver(() => place(group)).observe(group, {
            subtree: true,
            attributeFilter: ['aria-pressed'],
        });
        new ResizeObserver(() => place(group)).observe(group);
    }
}
