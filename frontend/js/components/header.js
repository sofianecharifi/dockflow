import { clearToken, getInitials } from '../auth.store.js';
import { initPalette } from './palette.js';
import { toggleMenu } from './UI/menu.js';
import { initSegmented } from './UI/segmented.js';

async function logout() {
    try {
        const API_BASE = localStorage.getItem('dockflow_api_url') || '';
        await fetch(`${API_BASE}/api/auth/logout`, { method: 'POST', credentials: 'include' });
    } catch (error) {
        console.error('Logout failed', error);
    } finally {
        clearToken();
        window.location.href = 'login.html';
    }
}

/** Wires the page header: account menu, command palette, segmented controls. */
export function initHeader() {
    initPalette();
    initSegmented();
    const button = document.getElementById('user-menu-btn');
    button?.addEventListener('click', () =>
        toggleMenu(button, [
            { label: 'Compte', href: 'account.html' },
            'separator',
            { label: 'Se déconnecter', onSelect: logout },
        ]),
    );
}

export function setHeaderUser(user) {
    const initials = document.getElementById('user-initials');
    if (initials) initials.textContent = getInitials(user.username);
    document.getElementById('user-menu-btn')?.setAttribute('title', user.username);
}
