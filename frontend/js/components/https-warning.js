import { isInsecureAddress } from '../security.js';

const DISMISSED_KEY = 'dockflow_http_warning_dismissed';

/** The server this page talks to: the page's own origin, or the address set in the apps. */
function serverAddress() {
    const isApp = window.Capacitor || window.__TAURI__;
    return isApp ? localStorage.getItem('dockflow_api_url') || '' : window.location.origin;
}

/**
 * Shows a banner at the top of the page when DockFlow is reached over plain HTTP: the
 * password, the session and every terminal keystroke then cross the network in clear.
 * It can be hidden for the browser session, not for good.
 */
export function showHttpsWarning() {
    const address = serverAddress();
    if (!isInsecureAddress(address) || sessionStorage.getItem(DISMISSED_KEY)) return;

    const banner = document.createElement('div');
    banner.className = 'http-warning';
    banner.setAttribute('role', 'alert');
    const inner = document.createElement('div');
    inner.className =
        'mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm sm:px-6';
    const text = document.createElement('p');
    text.className = 'min-w-0 flex-1';
    text.innerHTML =
        '<strong class="font-semibold">Connexion non chiffrée.</strong> Le mot de passe et les actions passent en clair sur le réseau. Servez DockFlow en HTTPS, par exemple derrière Caddy (voir le README).';
    const hide = document.createElement('button');
    hide.type = 'button';
    hide.className = 'btn btn-ghost btn-sm';
    hide.textContent = 'Masquer';
    hide.addEventListener('click', () => {
        sessionStorage.setItem(DISMISSED_KEY, '1');
        banner.remove();
    });
    inner.append(text, hide);
    banner.append(inner);
    document.body.prepend(banner);
}
