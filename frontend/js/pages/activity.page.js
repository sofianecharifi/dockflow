import '../theme.js';
import { activityDescription } from '../activity.js';
import { apiJson } from '../api/api.js';
import { clearToken, fetchUserProfile, getToken } from '../auth.store.js';
import { initHeader, setHeaderUser } from '../components/header.js';
import { showHttpsWarning } from '../components/https-warning.js';
import { initPullToRefresh } from '../components/pull-refresh.js';
import { showToast } from '../components/toast.js';
import { formatDay, formatTime } from '../format.js';

showHttpsWarning();

const PAGE_SIZE = 50;

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

class ActivityPage {
    constructor() {
        this.list = document.getElementById('activity-list');
        this.more = document.getElementById('load-more-btn');
        this.lastId = null;
        this.currentDay = null;
        this.currentList = null;

        initHeader();
        this.more.addEventListener('click', () => this.load());
        this.load();
        initPullToRefresh(() => this.load({ reset: true }));
        fetchUserProfile()
            .then(setHeaderUser)
            .catch((error) => {
                if (error.message === 'Session expirée') {
                    clearToken();
                    window.location.href = 'login.html';
                }
            });
    }

    /** The next page, or with `reset` the newest entries in place of the list. */
    async load({ reset = false } = {}) {
        const before = reset ? null : this.lastId;
        this.more.disabled = true;
        let entries;
        try {
            const query = before ? `?before=${before}` : '';
            entries = await apiJson(`/api/activity${query}`);
        } catch (error) {
            console.error('Activity load failed:', error);
            showToast('Le journal n’a pas pu être chargé.', 'error');
            this.more.disabled = false;
            return;
        }
        if (reset) {
            this.list.replaceChildren();
            this.currentDay = null;
            this.lastId = null;
        }
        if (!before && entries.length === 0) {
            this.list.append(
                element(
                    'p',
                    'py-10 text-center text-sm text-muted',
                    'Rien pour l’instant. Démarrer, arrêter ou mettre à jour un conteneur laisse une trace ici.',
                ),
            );
        }
        for (const entry of entries) this.append(entry);
        this.lastId = entries.at(-1)?.id ?? this.lastId;
        this.more.hidden = entries.length < PAGE_SIZE;
        this.more.disabled = false;
    }

    append(entry) {
        const day = formatDay(entry.createdAt);
        if (day !== this.currentDay) {
            this.currentDay = day;
            const section = element('section', 'border-b border-line py-5');
            section.append(element('h2', 'text-sm font-semibold', day));
            this.currentList = element('ol', 'mt-3 space-y-2.5');
            section.append(this.currentList);
            this.list.append(section);
        }

        const { verb, target, tone } = activityDescription(entry);
        const item = element('li', 'grid grid-cols-[3rem_minmax(0,1fr)] gap-3 text-sm');
        const time = element('time', 'num pt-px text-faint', formatTime(entry.createdAt));
        time.dateTime = new Date(entry.createdAt).toISOString();
        const sentence = element('p', 'min-w-0 leading-relaxed');
        const what = element('span', 'break-words font-mono text-[0.8125rem]', target);
        if (tone !== 'idle') what.dataset.tone = tone;
        what.classList.add('status');
        sentence.append(element('span', 'font-medium', entry.username), ` ${verb} `, what);
        item.append(time, sentence);
        this.currentList.append(item);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    if (!getToken()) {
        window.location.href = 'login.html';
        return;
    }
    new ActivityPage();
});
