import { lockDirection, swipeOffset, swipeOpens } from '../gestures.js';

function trayButton(label, action, id, tone) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'swipe-action';
    button.textContent = label;
    button.dataset.action = action;
    button.dataset.id = id;
    if (tone) button.dataset.tone = tone;
    // The row's menu and panel already offer these to the keyboard and screen readers.
    button.tabIndex = -1;
    return button;
}

/** The row's quick actions, built at its first swipe (the row is rebuilt when its state changes). */
function trayOf(row) {
    let tray = row.querySelector('.swipe-tray');
    if (tray) return tray;
    tray = document.createElement('div');
    tray.className = 'swipe-tray';
    tray.setAttribute('aria-hidden', 'true');
    const id = row.dataset.containerId;
    tray.append(
        ...(row.dataset.currentState === 'running'
            ? [trayButton('Redémarrer', 'restart', id), trayButton('Arrêter', 'stop', id, 'stop')]
            : [trayButton('Démarrer', 'start', id, 'accent')]),
    );
    row.append(tray);
    return tray;
}

/**
 * Swiping a container row left reveals Redémarrer / Arrêter (or Démarrer). The buttons carry
 * data-action like the row's own, so ContainerActions runs them with the same confirmations.
 * Touch screens and accounts allowed to act only.
 */
export function initRowSwipe(list) {
    if (!list || !window.matchMedia('(pointer: coarse)').matches) return;
    list.classList.add('swipe-list');
    let open = null;
    let drag = null;
    // A swipe, or the tap that closes a row, must not also open the container's panel.
    let swallowClick = false;

    const place = (row, offset, dragging) => {
        row.toggleAttribute('data-swiping', dragging);
        row.style.transform = offset ? `translateX(${offset}px)` : '';
    };
    const close = () => {
        if (open) place(open, 0, false);
        open = null;
    };

    document.addEventListener(
        'touchstart',
        (event) => {
            swallowClick = false;
            drag = null;
            if (open && !open.contains(event.target)) {
                swallowClick = open.isConnected && list.contains(event.target);
                close();
            }
            const row = event.target.closest('.ct-row');
            if (
                !row ||
                !list.contains(row) ||
                event.touches.length !== 1 ||
                document.body.dataset.role !== 'admin' ||
                // In selection mode a tap ticks the row; its actions are hidden.
                list.hasAttribute('data-selecting') ||
                event.target.closest('.swipe-tray')
            ) {
                return;
            }
            const { clientX: x, clientY: y } = event.touches[0];
            const from = row === open ? -trayOf(row).offsetWidth : 0;
            drag = { row, x, y, from, offset: from, lock: null, time: event.timeStamp, speed: 0 };
        },
        { passive: true },
    );

    list.addEventListener(
        'touchmove',
        (event) => {
            if (!drag) return;
            const dx = event.touches[0].clientX - drag.x;
            const dy = event.touches[0].clientY - drag.y;
            drag.lock ??= lockDirection(dx, dy);
            if (drag.lock === 'y') {
                drag = null;
                return;
            }
            if (!drag.lock) return;
            event.preventDefault();
            const offset = swipeOffset(drag.from + dx, trayOf(drag.row).offsetWidth);
            drag.speed = (offset - drag.offset) / Math.max(event.timeStamp - drag.time, 1);
            drag.offset = offset;
            drag.time = event.timeStamp;
            place(drag.row, offset, true);
        },
        { passive: false },
    );

    const release = (event) => {
        if (!drag) return;
        const { row, lock, offset, time, speed } = drag;
        drag = null;
        if (lock === 'x') {
            swallowClick = true;
            const width = trayOf(row).offsetWidth;
            // A finger that stopped before lifting is no flick.
            const velocity = event.timeStamp - time > 100 ? 0 : speed;
            if (event.type === 'touchend' && swipeOpens(offset, velocity, width)) {
                open = row;
                place(row, -width, false);
            } else {
                if (open === row) open = null;
                place(row, 0, false);
            }
        } else if (lock === null && row === open) {
            // A tap on the open row closes it.
            swallowClick = true;
            close();
        }
    };
    list.addEventListener('touchend', release);
    list.addEventListener('touchcancel', release);

    list.addEventListener(
        'click',
        (event) => {
            if (swallowClick) {
                swallowClick = false;
                event.preventDefault();
                event.stopImmediatePropagation();
            } else if (event.target.closest('.swipe-tray')) {
                // ContainerActions runs the action (same data-action as the row's buttons).
                close();
            }
        },
        true,
    );
}
