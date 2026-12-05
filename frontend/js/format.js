// Turns Docker's English status strings and raw byte counts into the French the UI speaks.

const UNITS = {
    second: 's',
    seconds: 's',
    minute: 'min',
    minutes: 'min',
    hour: 'h',
    hours: 'h',
    day: 'j',
    days: 'j',
    week: 'sem.',
    weeks: 'sem.',
    month: 'mois',
    months: 'mois',
    year: 'an',
    years: 'ans',
};

/** "7 minutes" → "7 min", "About an hour" → "1 h", "Less than a second" → "moins d'1 s". */
export function formatDuration(text) {
    const value = text.trim().toLowerCase();
    if (value.startsWith('less than')) return 'moins d’1 s';
    const about = value.match(/^about an? (\w+)$/);
    if (about) return `1 ${UNITS[about[1]] ?? about[1]}`;
    const exact = value.match(/^(\d+) (\w+)$/);
    if (exact) return `${exact[1]} ${UNITS[exact[2]] ?? exact[2]}`;
    return text;
}

// Exit codes of a normal stop: 0, SIGTERM (143) and SIGKILL after the stop timeout (137).
const NORMAL_EXIT_CODES = new Set([0, 137, 143]);

/**
 * Describes a container's state for a person: { text, tone }, where tone is
 * run (running), warn (needs attention), fail (stopped on an error) or idle.
 */
export function describeStatus(state, status = '') {
    if (state === 'running') {
        const up = status.match(/^Up (.+?)(?: \((.+)\))?$/);
        const health = up?.[2];
        if (health === 'unhealthy') return { text: 'Actif, en mauvaise santé', tone: 'warn' };
        if (health === 'health: starting') return { text: 'Démarrage en cours', tone: 'warn' };
        return { text: up ? `Actif depuis ${formatDuration(up[1])}` : 'Actif', tone: 'run' };
    }
    if (state === 'exited') {
        const exited = status.match(/^Exited \((-?\d+)\) (.+) ago$/);
        if (!exited) return { text: 'Arrêté', tone: 'idle' };
        const code = Number(exited[1]);
        const since = formatDuration(exited[2]);
        return NORMAL_EXIT_CODES.has(code)
            ? { text: `Arrêté il y a ${since}`, tone: 'idle' }
            : { text: `Erreur (code ${code}) il y a ${since}`, tone: 'fail' };
    }
    const others = {
        created: { text: 'Jamais démarré', tone: 'idle' },
        paused: { text: 'En pause', tone: 'warn' },
        restarting: { text: 'Redémarre en boucle', tone: 'warn' },
        removing: { text: 'Suppression en cours', tone: 'idle' },
        dead: { text: 'Hors service', tone: 'fail' },
    };
    return others[state] ?? { text: state, tone: 'idle' };
}

const SIZE_UNITS = ['o', 'Ko', 'Mo', 'Go', 'To'];
const numberFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

/** 4300000 → "4,1 Mo". */
export function formatBytes(bytes) {
    if (!bytes) return '0 o';
    const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), SIZE_UNITS.length - 1);
    return `${numberFormat.format(bytes / 1024 ** exponent)} ${SIZE_UNITS[exponent]}`;
}

const timeFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
});

/** "14:02". */
export function formatTime(ms) {
    return timeFormat.format(ms);
}

/** "Aujourd’hui", "Hier", or "jeudi 3 décembre". */
export function formatDay(ms, now = Date.now()) {
    const day = (t) => new Date(t).toDateString();
    if (day(ms) === day(now)) return 'Aujourd’hui';
    if (day(ms) === day(now - 86_400_000)) return 'Hier';
    const text = dayFormat.format(ms);
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "il y a 3 jours", "il y a 2 mois": how old an image or a volume is. */
export function formatAge(ms, now = Date.now()) {
    const days = Math.floor((now - ms) / 86_400_000);
    if (days < 1) return 'aujourd’hui';
    if (days < 30) return `il y a ${days} jour${days > 1 ? 's' : ''}`;
    if (days < 365) return `il y a ${Math.floor(days / 30)} mois`;
    const years = Math.floor(days / 365);
    return `il y a ${years} an${years > 1 ? 's' : ''}`;
}
