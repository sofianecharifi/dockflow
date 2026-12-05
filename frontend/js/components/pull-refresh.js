import { lockDirection, PULL_MAX, PULL_THRESHOLD, resist } from '../gestures.js';

const ICON =
    '<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>';

/** Whether `node` or a parent scrolls on its own (panel, chart picker): the pull is theirs. */
function insideScroller(target) {
    for (let node = target; node && node !== document.body; node = node.parentElement) {
        if (
            node.scrollHeight > node.clientHeight &&
            /auto|scroll/.test(getComputedStyle(node).overflowY)
        ) {
            return true;
        }
    }
    return false;
}

/**
 * Pulling the page down from its very top runs `refresh` (the page's own data reload), with an
 * indicator that follows the finger. Touch screens only; never from a dialog (panel, logs,
 * terminal), which sits over the page.
 */
export function initPullToRefresh(refresh) {
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    // Otherwise the browser's own pull to refresh reloads the whole page.
    document.documentElement.classList.add('pull-refresh');
    const indicator = document.createElement('div');
    indicator.className = 'pull-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    indicator.innerHTML = ICON;
    document.body.append(indicator);
    const icon = indicator.firstElementChild;

    let pull = null;
    let busy = false;

    const show = (distance, dragging) => {
        indicator.toggleAttribute('data-dragging', dragging);
        indicator.toggleAttribute('data-armed', distance >= PULL_THRESHOLD);
        indicator.style.transform = `translateY(${distance}px)`;
        indicator.style.opacity = String(Math.min(distance / PULL_THRESHOLD, 1));
        icon.style.transform = `rotate(${distance * 4}deg)`;
    };

    document.addEventListener(
        'touchstart',
        (event) => {
            const canPull =
                !busy &&
                event.touches.length === 1 &&
                window.scrollY <= 0 &&
                !document.querySelector('dialog[open]') &&
                // Offline, the greyed-out page is kept as it is (the banner retries).
                !document.querySelector('main[inert]') &&
                !insideScroller(event.target);
            const { clientX: x, clientY: y } = event.touches[0];
            // A second finger cancels a pull under way: the indicator goes back up.
            if (pull?.distance) show(0, false);
            pull = canPull ? { x, y, lock: null, distance: 0 } : null;
        },
        { passive: true },
    );

    document.addEventListener(
        'touchmove',
        (event) => {
            if (!pull) return;
            const dx = event.touches[0].clientX - pull.x;
            const dy = event.touches[0].clientY - pull.y;
            pull.lock ??= lockDirection(dx, dy);
            if (pull.lock === 'x' || (pull.lock === 'y' && dy < 0 && !pull.distance)) {
                pull = null;
                return;
            }
            if (!pull.lock) return;
            event.preventDefault();
            pull.distance = resist(dy, PULL_MAX);
            show(pull.distance, true);
        },
        { passive: false },
    );

    const release = async (event) => {
        if (!pull?.distance) {
            pull = null;
            return;
        }
        const armed = event.type === 'touchend' && pull.distance >= PULL_THRESHOLD;
        pull = null;
        if (!armed) {
            show(0, false);
            return;
        }
        busy = true;
        show(PULL_THRESHOLD, false);
        indicator.dataset.refreshing = '';
        try {
            await refresh();
        } catch (error) {
            console.error('Refresh failed:', error);
        } finally {
            busy = false;
            delete indicator.dataset.refreshing;
            show(0, false);
        }
    };
    document.addEventListener('touchend', release);
    document.addEventListener('touchcancel', release);
}
