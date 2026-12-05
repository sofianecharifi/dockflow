import { apiJson } from '../api/api.js';
import {
    clearToken,
    deleteAccount,
    fetchUserProfile,
    getToken,
    updatePassword,
    updateUserProfile,
} from '../auth.store.js';
import { initHeader, setHeaderUser } from '../components/header.js';
import { showHttpsWarning } from '../components/https-warning.js';
import { openConfirmationModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { describeDevice } from '../device.js';
import { formatDay, formatTime } from '../format.js';

showHttpsWarning();

const ROLE_LABELS = { admin: 'Administrateur', user: 'Consultation seule' };
const $ = (id) => document.getElementById(id);
const REPOSITORY_URL = 'https://github.com/sofianecharifi/dockflow';
const builtAtFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' });

/** Shows the commit the running image was built from (the image tag is sha-<short commit>). */
function showBuild(build) {
    if (!build?.commit) {
        $('version-commit').textContent = 'Version de développement';
        $('version-built').textContent =
            'Lancée depuis le code source, pas depuis une image publiée.';
        return;
    }
    const short = build.commit.slice(0, 7);
    const link = document.createElement('a');
    link.href = `${REPOSITORY_URL}/commit/${build.commit}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.className = 'underline underline-offset-2';
    link.textContent = short;
    $('version-commit').replaceChildren('Commit ', link);
    const builtAt = build.builtAt ? new Date(build.builtAt) : null;
    $('version-built').textContent =
        builtAt && !Number.isNaN(builtAt.getTime())
            ? `Image construite le ${builtAtFormat.format(builtAt)}.`
            : '';
    $('version-tag').textContent = `Tag Docker : sha-${short}`;
}

/** Runs a form's async submit with its button disabled and relabelled meanwhile. */
function busy(button, pendingLabel, task) {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = pendingLabel;
    return task().finally(() => {
        button.disabled = false;
        button.textContent = label;
    });
}

class AccountPage {
    constructor() {
        this.currentUserId = null;
        initHeader();
        this.initProfile();
        this.initPassword();
        this.initSessions();
        this.initDisplay();
        this.initUsers();
        this.initDeleteAccount();
        this.loadProfile();
    }

    async loadProfile() {
        try {
            const user = await fetchUserProfile();
            this.currentUserId = user.id;
            setHeaderUser(user);
            showBuild(user.build);
            $('username').value = user.username || '';
            $('email').value = user.email || '';
            if (user.role === 'admin') {
                $('users').hidden = false;
                this.loadUsers();
            }
        } catch (error) {
            console.error('Profile load failed:', error);
            showToast('Le profil n’a pas pu être chargé. Rechargez la page.', 'error');
        }
    }

    initProfile() {
        const form = $('profile-form');
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const username = form.username.value.trim();
            const email = form.email.value.trim();
            busy(form.querySelector('[type=submit]'), 'Enregistrement…', async () => {
                try {
                    await updateUserProfile(username, email);
                    setHeaderUser({ username });
                    showToast('Profil enregistré.', 'success');
                } catch (error) {
                    showToast(error.message, 'error');
                }
            });
        });
    }

    initPassword() {
        const form = $('password-form');
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const next = $('new-password').value;
            if (next !== $('confirm-password').value) {
                showToast('Les deux nouveaux mots de passe ne sont pas identiques.', 'error');
                return;
            }
            busy(form.querySelector('[type=submit]'), 'Changement…', async () => {
                try {
                    await updatePassword($('current-password').value, next);
                    form.reset();
                    showToast('Mot de passe changé.', 'success');
                    // The other sessions were signed out.
                    this.loadSessions();
                } catch (error) {
                    showToast(error.message, 'error');
                }
            });
        });
    }

    initSessions() {
        $('revoke-other-sessions').addEventListener('click', (event) => {
            busy(event.currentTarget, 'Déconnexion…', () =>
                this.revokeSessions('/api/auth/sessions'),
            );
        });
        $('sessions-list').addEventListener('click', (event) => {
            const button = event.target.closest('button[data-session]');
            if (!button) return;
            busy(button, 'Déconnexion…', () =>
                this.revokeSessions(`/api/auth/sessions/${button.dataset.session}`),
            );
        });
        this.loadSessions();
    }

    async revokeSessions(path) {
        try {
            const { message } = await apiJson(path, { method: 'DELETE' });
            showToast(message, 'success');
        } catch (error) {
            showToast(error.message, 'error');
        }
        await this.loadSessions();
    }

    async loadSessions() {
        const list = $('sessions-list');
        let sessions;
        try {
            sessions = await apiJson('/api/auth/sessions');
        } catch (error) {
            list.replaceChildren(
                Object.assign(document.createElement('li'), {
                    className: 'px-4 py-3 text-sm text-muted',
                    textContent: `Les sessions n’ont pas pu être chargées : ${error.message}`,
                }),
            );
            return;
        }
        list.removeAttribute('aria-busy');
        list.replaceChildren(
            ...sessions.map((session) => {
                const item = document.createElement('li');
                item.className = 'flex items-center gap-4 px-4 py-3';
                const text = document.createElement('div');
                text.className = 'min-w-0 flex-1';
                const name = document.createElement('p');
                name.className = 'flex flex-wrap items-center gap-x-2 text-sm font-medium';
                name.textContent = describeDevice(session.userAgent);
                if (session.current) {
                    const badge = document.createElement('span');
                    badge.className = 'text-xs font-normal text-run';
                    badge.textContent = 'Cet appareil';
                    name.append(badge);
                }
                const used = Date.parse(
                    session.lastUsedAt ?? `${session.createdAt.replace(' ', 'T')}Z`,
                );
                const detail = document.createElement('p');
                detail.className = 'mt-0.5 text-xs text-muted';
                detail.textContent = [
                    session.ip,
                    Number.isNaN(used)
                        ? null
                        : `actif ${formatDay(used).toLowerCase()} à ${formatTime(used)}`,
                ]
                    .filter(Boolean)
                    .join(', ');
                text.append(name, detail);
                item.append(text);
                if (!session.current) {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'btn btn-ghost btn-sm';
                    button.dataset.session = session.id;
                    button.textContent = 'Déconnecter';
                    item.append(button);
                }
                return item;
            }),
        );
        $('revoke-other-sessions').hidden = !sessions.some((s) => !s.current);
    }

    // theme.js (in <head>) applies both settings; this only stores them and shows them.
    initDisplay() {
        const choice = $('theme-choice');
        const toggle = $('absolute-dark-toggle');
        const show = () => {
            for (const button of choice.querySelectorAll('button')) {
                button.setAttribute(
                    'aria-pressed',
                    String(button.dataset.value === localStorage.getItem('theme')),
                );
            }
            toggle.setAttribute(
                'aria-checked',
                String(localStorage.getItem('absolute_dark_mode') === 'true'),
            );
            // Black only replaces the dark background.
            toggle.disabled = document.documentElement.dataset.theme === 'light';
        };
        const save = (key, value) => {
            localStorage.setItem(key, value);
            dispatchEvent(new Event('themechange'));
            show();
        };
        choice.addEventListener('click', (e) => {
            const button = e.target.closest('button[data-value]');
            if (button) save('theme', button.dataset.value);
        });
        toggle.addEventListener('click', () =>
            save('absolute_dark_mode', String(toggle.getAttribute('aria-checked') !== 'true')),
        );
        matchMedia('(prefers-color-scheme: dark)').addEventListener('change', show);
        show();
    }

    // --- Users (administrators only) ---

    initUsers() {
        const dialog = $('user-modal');
        $('add-user-btn').addEventListener('click', () => this.openUserModal());
        $('cancel-user-modal-btn').addEventListener('click', () => dialog.close());
        $('user-modal-form').addEventListener('submit', (e) => this.saveUser(e));

        $('users-table-body').addEventListener('click', (e) => {
            const button = e.target.closest('button[data-action]');
            if (!button) return;
            const user = this.users.find((u) => String(u.id) === button.dataset.id);
            if (button.dataset.action === 'edit') this.openUserModal(user);
            if (button.dataset.action === 'delete') this.confirmDeleteUser(user);
        });
    }

    async loadUsers() {
        try {
            this.users = await apiJson('/api/users');
            this.renderUsers();
        } catch (error) {
            console.error(error);
            showToast('La liste des utilisateurs n’a pas pu être chargée.', 'error');
        }
    }

    renderUsers() {
        const cell = (text, className = '') => {
            const td = document.createElement('td');
            td.className = `px-4 py-3 ${className}`;
            td.textContent = text;
            return td;
        };
        const button = (label, action, id, extra = '') => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `btn btn-ghost btn-sm ${extra}`;
            b.textContent = label;
            b.dataset.action = action;
            b.dataset.id = id;
            return b;
        };

        $('users-table-body').replaceChildren(
            ...this.users.map((user) => {
                const isMe = user.id === this.currentUserId;
                const tr = document.createElement('tr');
                const actions = cell('', 'whitespace-nowrap text-right');
                if (isMe) {
                    actions.append('Vous');
                    actions.classList.add('text-faint');
                } else {
                    actions.append(
                        button('Modifier', 'edit', user.id),
                        button('Supprimer', 'delete', user.id, 'hover:text-fail'),
                    );
                }
                tr.append(
                    cell(user.username, 'font-medium'),
                    cell(user.email, 'text-muted'),
                    cell(ROLE_LABELS[user.role] ?? user.role, 'whitespace-nowrap text-muted'),
                    actions,
                );
                return tr;
            }),
        );
    }

    openUserModal(user = null) {
        const form = $('user-modal-form');
        form.reset();
        $('modal-user-error').hidden = true;
        $('modal-user-id').value = user?.id ?? '';
        $('user-modal-title').textContent = user
            ? `Modifier « ${user.username} »`
            : 'Ajouter un utilisateur';
        $('save-user-btn').textContent = user ? 'Enregistrer' : 'Ajouter';
        $('modal-password-hint').hidden = !user;
        $('modal-user-password').required = !user;
        if (user) {
            $('modal-user-username').value = user.username;
            $('modal-user-email').value = user.email;
            $('modal-user-role').value = user.role;
        }
        $('user-modal').showModal();
    }

    async saveUser(e) {
        e.preventDefault();
        const id = $('modal-user-id').value;
        const body = {
            username: $('modal-user-username').value.trim(),
            email: $('modal-user-email').value.trim(),
            role: $('modal-user-role').value,
            password: $('modal-user-password').value,
        };
        const error = $('modal-user-error');
        error.hidden = true;
        await busy($('save-user-btn'), 'Enregistrement…', async () => {
            try {
                await apiJson(id ? `/api/users/${id}` : '/api/users', {
                    method: id ? 'PUT' : 'POST',
                    body,
                });
                $('user-modal').close();
                showToast(
                    id ? `« ${body.username} » est modifié.` : `« ${body.username} » est ajouté.`,
                    'success',
                );
                this.loadUsers();
            } catch (err) {
                error.textContent = err.message;
                error.hidden = false;
            }
        });
    }

    confirmDeleteUser(user) {
        openConfirmationModal({
            title: `Supprimer « ${user.username} » ?`,
            text: `${user.email} ne pourra plus se connecter à DockFlow.`,
            confirmLabel: 'Supprimer',
            tone: 'danger',
            onConfirm: async () => {
                try {
                    await apiJson(`/api/users/${user.id}`, { method: 'DELETE' });
                    showToast(`« ${user.username} » est supprimé.`, 'success');
                    this.loadUsers();
                } catch (error) {
                    showToast(error.message, 'error');
                }
            },
        });
    }

    // --- Own account deletion ---

    initDeleteAccount() {
        const dialog = $('delete-account-modal');
        const form = $('delete-account-form');
        const error = $('delete-account-error');

        $('delete-my-account-btn').addEventListener('click', () => {
            form.reset();
            error.hidden = true;
            dialog.showModal();
        });
        $('cancel-delete-modal-btn').addEventListener('click', () => dialog.close());
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            busy($('confirm-delete-account-btn'), 'Suppression…', async () => {
                try {
                    await deleteAccount($('delete-account-password').value);
                    clearToken();
                    window.location.href = 'login.html';
                } catch (err) {
                    error.textContent = err.message;
                    error.hidden = false;
                }
            });
        });
    }
}

if (getToken()) {
    new AccountPage();
} else {
    window.location.href = 'login.html';
}
