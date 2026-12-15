import { apiJson } from '../api/api.js';
import { clearToken, fetchUserProfile, getToken } from '../auth.store.js';
import { initHeader, setHeaderUser } from '../components/header.js';
import { showHttpsWarning } from '../components/https-warning.js';
import { initPullToRefresh } from '../components/pull-refresh.js';
import { showToast } from '../components/toast.js';

showHttpsWarning();

const $ = (id) => document.getElementById(id);
const switches = () => document.querySelectorAll('#alerts-form [role="switch"]');

/** Runs a task with its button disabled and relabelled meanwhile. */
function busy(button, pendingLabel, task) {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = pendingLabel;
    return task().finally(() => {
        button.disabled = false;
        button.textContent = label;
    });
}

class AlertsPage {
    constructor() {
        this.isAdmin = false;
        initHeader();
        for (const toggle of switches()) {
            toggle.addEventListener('click', () =>
                toggle.setAttribute(
                    'aria-checked',
                    String(toggle.getAttribute('aria-checked') !== 'true'),
                ),
            );
        }
        $('alerts-form').addEventListener('submit', (event) => {
            event.preventDefault();
            busy(
                event.submitter ?? $('alerts-form').querySelector('[type=submit]'),
                'Enregistrement…',
                () => this.save(),
            );
        });
        $('test-btn').addEventListener('click', (event) =>
            busy(event.currentTarget, 'Envoi…', () => this.test()),
        );
        this.init();
        initPullToRefresh(() => this.load());
    }

    async init() {
        try {
            const user = await fetchUserProfile();
            setHeaderUser(user);
            document.body.dataset.role = user.role;
            this.isAdmin = user.role === 'admin';
        } catch (error) {
            if (error.message === 'Session expirée') {
                clearToken();
                window.location.href = 'login.html';
                return;
            }
        }
        $('read-only-note').hidden = this.isAdmin;
        await this.load();
    }

    async load() {
        let settings;
        try {
            settings = await apiJson('/api/alerts');
        } catch (error) {
            console.error('Alerts load failed:', error);
            showToast('Les réglages des alertes n’ont pas pu être chargés.', 'error');
            return;
        }
        $('enabled-toggle').setAttribute('aria-checked', String(settings.enabled));
        for (const toggle of document.querySelectorAll('[data-event]')) {
            toggle.setAttribute('aria-checked', String(settings.events[toggle.dataset.event]));
        }
        $('webhook-url').value = settings.webhookUrl;
        // The URL is a secret: read-only accounts only learn whether one is set.
        if (!this.isAdmin) {
            $('webhook-url').placeholder = settings.webhookSet
                ? 'Configurée (visible par les administrateurs)'
                : 'Aucune URL';
        }
        $('cpu-threshold').value = settings.cpu;
        $('ram-threshold').value = settings.ram;
        $('minutes').value = settings.minutes;
        $('alerts-fields').disabled = !this.isAdmin;
    }

    values() {
        const events = {};
        for (const toggle of document.querySelectorAll('[data-event]')) {
            events[toggle.dataset.event] = toggle.getAttribute('aria-checked') === 'true';
        }
        return {
            enabled: $('enabled-toggle').getAttribute('aria-checked') === 'true',
            webhookUrl: $('webhook-url').value.trim(),
            events,
            cpu: Number($('cpu-threshold').value),
            ram: Number($('ram-threshold').value),
            minutes: Number($('minutes').value),
        };
    }

    async save() {
        try {
            const settings = await apiJson('/api/alerts', { method: 'PUT', body: this.values() });
            showToast(
                settings.enabled
                    ? 'Alertes enregistrées.'
                    : 'Réglages enregistrés, alertes coupées.',
                'success',
            );
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    async test() {
        try {
            const { message } = await apiJson('/api/alerts/test', {
                method: 'POST',
                body: { webhookUrl: $('webhook-url').value.trim() },
            });
            showToast(message, 'success');
        } catch (error) {
            showToast(error.message, 'error');
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    if (!getToken()) {
        window.location.href = 'login.html';
        return;
    }
    new AlertsPage();
});
