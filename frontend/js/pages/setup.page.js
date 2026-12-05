import { showHttpsWarning } from '../components/https-warning.js';
import '../theme.js';
import { checkSetupStatusRequest, setupAdminRequest } from '../api/auth.api.js';
import { bindPasswordToggle } from '../components/password-toggle.js';

showHttpsWarning();

const form = document.querySelector('form');
const message = document.getElementById('message-div');
const submit = form.querySelector('button[type="submit"]');

// Once the administrator exists, this page has nothing to offer.
checkSetupStatusRequest()
    .then(({ setupRequired }) => {
        if (!setupRequired) window.location.replace('login.html');
    })
    .catch((err) => console.error('Setup status check failed:', err));

bindPasswordToggle('password', 'toggle-password');
bindPasswordToggle('password_confirm', 'toggle-password-confirm');

function showError(text) {
    message.textContent = text;
    message.hidden = false;
}

form.addEventListener('submit', async (e) => {
    e.preventDefault();
    message.hidden = true;
    if (!form.reportValidity()) return;

    const password = form.password.value;
    if (password.length < 8) {
        showError('Le mot de passe doit contenir au moins 8 caractères.');
        return;
    }
    if (password !== form.password_confirm.value) {
        showError('Les deux mots de passe ne sont pas identiques.');
        return;
    }

    submit.disabled = true;
    submit.textContent = 'Création…';
    try {
        await setupAdminRequest(form.email.value, password, form.code.value);
        window.location.href = 'login.html?setup=done';
    } catch (err) {
        showError(err.message || 'Le compte n’a pas pu être créé. Réessayez.');
        submit.disabled = false;
        submit.textContent = 'Créer le compte';
    }
});
