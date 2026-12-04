import '../theme.js';

// Only the desktop and mobile apps need a server address; the web page is served by it.
if (!window.__TAURI__ && !window.Capacitor) {
    window.location.href = 'login.html';
}

const form = document.querySelector('form');
const input = document.getElementById('server_url');
const error = document.getElementById('error-message');
const submit = form.querySelector('button[type="submit"]');
const LABEL = submit.textContent;

function showError(text) {
    error.textContent = text;
    error.hidden = false;
}

form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.hidden = true;

    const url = input.value.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//.test(url)) {
        showError('L’adresse doit commencer par http:// ou https://.');
        return;
    }

    submit.disabled = true;
    submit.textContent = 'Connexion…';
    try {
        // Any DockFlow server answers this route without authentication.
        const response = await fetch(`${url}/api/auth/setup/status`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        localStorage.setItem('dockflow_api_url', url);
        window.location.href = 'login.html';
    } catch {
        showError(`Aucun serveur DockFlow ne répond à ${url}. Vérifiez l’adresse et le port.`);
        submit.disabled = false;
        submit.textContent = LABEL;
    }
});
