import { checkSetupStatusRequest, loginRequest } from '../api/auth.api.js';
import { refreshOnce } from '../api/fetch.js';
import { getToken, saveToken } from '../auth.store.js';
import { showHttpsWarning } from '../components/https-warning.js';
import { bindPasswordToggle } from '../components/password-toggle.js';

showHttpsWarning();

if (getToken()) {
    window.location.href = 'index.html';
} else {
    const form = document.querySelector('form');
    const error = document.getElementById('error-message');
    const submit = form.querySelector('button[type="submit"]');

    bindPasswordToggle('password', 'toggle-password');

    if (new URLSearchParams(window.location.search).has('setup')) {
        document.getElementById('login-notice').textContent =
            'Le compte administrateur est créé. Connectez-vous pour continuer.';
    } else {
        checkSetupStatusRequest()
            .then(async ({ setupRequired }) => {
                if (setupRequired) window.location.href = 'setup.html';
                // Still signed in from another tab or an earlier visit: no form to fill.
                else if (await refreshOnce()) window.location.href = 'index.html';
            })
            .catch((err) => console.error('Setup status check failed:', err));
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        error.hidden = true;
        if (!form.reportValidity()) return;

        submit.disabled = true;
        submit.textContent = 'Connexion…';
        try {
            const data = await loginRequest(form.email.value, form.password.value);
            if (data?.token) saveToken(data.token);
            window.location.href = 'index.html';
        } catch (err) {
            error.textContent =
                err.message || 'Connexion impossible. Vérifiez l’e-mail et le mot de passe.';
            error.hidden = false;
            submit.disabled = false;
            submit.textContent = 'Se connecter';
        }
    });
}
