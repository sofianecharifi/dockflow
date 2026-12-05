import { showToast } from './toast.js';

// Pages with live data keep their last figures, greyed out, while the server cannot be reached,
// instead of emptying themselves: a banner under the header says the page is retrying.

let banner = null;
let regions = [];
let offline = false;

/** Sets up the banner and the regions to grey out; the page then reports with setReachable. */
export function watchConnection(liveRegions) {
    regions = liveRegions.filter(Boolean);
    banner = document.createElement('p');
    // Present (empty) from the start, so screen readers announce the text when it appears.
    banner.className = 'offline-banner';
    banner.setAttribute('role', 'status');
    document.querySelector('.site-header')?.append(banner);
    window.addEventListener('offline', () => setReachable(false));
}

export function setReachable(reachable) {
    if (!banner || offline === !reachable) return;
    offline = !reachable;
    banner.textContent = offline ? 'Serveur injoignable — nouvelle tentative…' : '';
    for (const region of regions) {
        region.classList.toggle('stale', offline);
        region.inert = offline;
        if (offline) region.setAttribute('aria-busy', 'true');
        else region.removeAttribute('aria-busy');
    }
    if (!offline) showToast('Reconnecté', 'success', 2500);
}
