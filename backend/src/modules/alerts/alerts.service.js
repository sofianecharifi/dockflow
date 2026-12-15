// Discord alerts: a container that crashes, restarts in a loop or turns unhealthy, sustained
// high CPU or memory, and newly published images, posted to a Discord webhook.
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');
const db = require('../../config/database');
const { HttpError } = require('../../lib/http-error');
const containers = require('../containers/containers.service');
const { ramUsage } = require('../system/system.service');

const EVENT_TYPES = ['crash', 'restartLoop', 'unhealthy', 'resources', 'update'];
const DEFAULTS = {
    enabled: false,
    webhookUrl: '',
    events: { crash: true, restartLoop: true, unhealthy: true, resources: false, update: false },
    cpu: 90,
    ram: 90,
    minutes: 5,
};
const WEBHOOK_PATTERN =
    /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;

// The same alert for the same container at most once per COOLDOWN_MS.
const COOLDOWN_MS = 10 * 60_000;
const LOOP_WINDOW_MS = 5 * 60_000;
const LOOP_COUNT = 3;
// A die this soon after a kill (docker stop, DockFlow's Arrêter, compose down) was asked for.
// Docker waits 10 s by default before SIGKILL; Compose's stop_grace_period can be longer.
const STOP_GRACE_MS = 60_000;
const CHECK_INTERVAL_MS = 60_000;

const COLORS = { critical: 0xdc2626, warning: 0xf59e0b, info: 0x3b82f6 };

const selectSettings = db.prepare("SELECT value FROM server_config WHERE key = 'alerts'");
const upsertSettings = db.prepare(
    "INSERT INTO server_config (key, value) VALUES ('alerts', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
);

function isWebhookUrl(url) {
    return typeof url === 'string' && WEBHOOK_PATTERN.test(url);
}

function getSettings() {
    const row = selectSettings.get();
    const saved = row ? JSON.parse(row.value) : {};
    return { ...DEFAULTS, ...saved, events: { ...DEFAULTS.events, ...saved.events } };
}

/** What the page shows: the webhook URL is a secret, so only admins get it back. */
function publicSettings(isAdmin) {
    const settings = getSettings();
    return {
        ...settings,
        webhookUrl: isAdmin ? settings.webhookUrl : '',
        webhookSet: settings.webhookUrl !== '',
    };
}

function integer(value, min, max, message) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new HttpError(400, message);
    }
    return value;
}

/** Validates a full settings body, stores it and returns it. */
function saveSettings(body) {
    const input = body ?? {};
    const webhookUrl = typeof input.webhookUrl === 'string' ? input.webhookUrl.trim() : '';
    if (webhookUrl !== '' && !isWebhookUrl(webhookUrl)) {
        throw new HttpError(
            400,
            'URL de webhook invalide : elle doit commencer par https://discord.com/api/webhooks/.',
        );
    }
    if (input.enabled === true && webhookUrl === '') {
        throw new HttpError(400, 'Renseignez l’URL du webhook pour activer les alertes.');
    }
    const events = {};
    for (const type of EVENT_TYPES) events[type] = input.events?.[type] === true;
    const settings = {
        enabled: input.enabled === true,
        webhookUrl,
        events,
        cpu: integer(input.cpu, 1, 100, 'Le seuil processeur doit être entre 1 et 100 %.'),
        ram: integer(input.ram, 1, 100, 'Le seuil mémoire doit être entre 1 et 100 %.'),
        minutes: integer(input.minutes, 1, 60, 'La durée doit être entre 1 et 60 minutes.'),
    };
    upsertSettings.run(JSON.stringify(settings));
    return settings;
}

/** Posts a message to the webhook; on 429, waits as Discord asks and tries once more. */
async function post(url, payload, retried = false) {
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 429 && !retried) {
        const { retry_after: seconds = 1 } = await res.json().catch(() => ({}));
        await sleep(Math.min(Number(seconds) || 1, 10) * 1000);
        return post(url, payload, true);
    }
    if (!res.ok) {
        throw new Error(`Discord answered ${res.status}`);
    }
}

function embed({ title, description, severity, container }, now = Date.now()) {
    const fields = [{ name: 'Hôte', value: os.hostname(), inline: true }];
    if (container) fields.unshift({ name: 'Conteneur', value: container, inline: true });
    return {
        username: 'DockFlow',
        embeds: [
            {
                title,
                description,
                color: COLORS[severity],
                fields,
                timestamp: new Date(now).toISOString(),
            },
        ],
    };
}

/** Sends a test message, to `url` or the saved webhook. Throws an HttpError on failure. */
async function sendTest(url) {
    const target = url || getSettings().webhookUrl;
    if (!isWebhookUrl(target)) {
        throw new HttpError(400, 'Renseignez une URL de webhook Discord valide.');
    }
    try {
        await post(
            target,
            embed({
                title: 'Message de test',
                description: 'Les alertes DockFlow arriveront dans ce salon.',
                severity: 'info',
            }),
        );
    } catch (err) {
        console.error('Discord test message failed:', err.message);
        throw new HttpError(502, 'Discord a refusé le message. Vérifiez l’URL du webhook.');
    }
}

/** Whether `key` may alert now; if so, starts its cooldown. */
function cooldownPassed(lastSent, key, now, cooldownMs = COOLDOWN_MS) {
    if (now - (lastSent.get(key) ?? -Infinity) < cooldownMs) return false;
    lastSent.set(key, now);
    return true;
}

/**
 * Returns a function that turns one Docker event into the alerts it raises:
 * [{ type, setting, container, exitCode }]. Keeps the recent kills and dies it needs.
 */
function createEventTracker() {
    const stopping = new Map();
    const dies = new Map();
    return (event, now) => {
        const name = event.Actor?.Attributes?.name;
        if (!name) return [];
        const action = event.Action ?? event.status;
        if (action === 'kill') {
            stopping.set(name, now);
            return [];
        }
        if (action === 'oom') {
            return [{ type: 'oom', setting: 'crash', container: name }];
        }
        if (action === 'health_status: unhealthy') {
            return [{ type: 'unhealthy', setting: 'unhealthy', container: name }];
        }
        if (action !== 'die') return [];
        const asked = stopping.get(name);
        stopping.delete(name);
        if (asked !== undefined && now - asked < STOP_GRACE_MS) return [];
        const recent = (dies.get(name) ?? []).filter((t) => now - t < LOOP_WINDOW_MS);
        recent.push(now);
        dies.set(name, recent);
        const exitCode = event.Actor.Attributes.exitCode;
        const alerts = [];
        if (exitCode !== '0')
            alerts.push({ type: 'crash', setting: 'crash', container: name, exitCode });
        if (recent.length >= LOOP_COUNT) {
            alerts.push({ type: 'restartLoop', setting: 'restartLoop', container: name });
        }
        return alerts;
    };
}

const MESSAGES = {
    crash: (a) => ({
        title: 'Conteneur arrêté de façon inattendue',
        description: `« ${a.container} » s’est arrêté avec le code ${a.exitCode}.`,
        severity: 'critical',
    }),
    oom: (a) => ({
        title: 'Conteneur à court de mémoire',
        description: `« ${a.container} » a été tué faute de mémoire (OOM).`,
        severity: 'critical',
    }),
    restartLoop: (a) => ({
        title: 'Conteneur en boucle de redémarrage',
        description: `« ${a.container} » s’est arrêté ${LOOP_COUNT} fois en ${LOOP_WINDOW_MS / 60_000} minutes.`,
        severity: 'critical',
    }),
    unhealthy: (a) => ({
        title: 'Conteneur en mauvaise santé',
        description: `Le contrôle de santé de « ${a.container} » échoue.`,
        severity: 'warning',
    }),
    resources: (a) => ({
        title: a.measure === 'cpu' ? 'Processeur très sollicité' : 'Mémoire presque pleine',
        description: `${a.container ? `« ${a.container} » utilise` : 'L’hôte utilise'} ${a.value} % ${
            a.measure === 'cpu' ? 'du processeur' : 'de la mémoire'
        } depuis ${a.minutes} minutes (seuil : ${a.threshold} %).`,
        severity: 'warning',
    }),
    update: (a) => ({
        title: 'Mise à jour disponible',
        description: `Une nouvelle version de l’image ${a.image} est publiée pour « ${a.container} ».`,
        severity: 'info',
    }),
};

/**
 * Containers and host above the CPU or RAM threshold for every sample of the last
 * `minutes` minutes: [{ key, container (null for the host), measure, value, threshold }].
 */
function findBreaches(settings, nowSeconds = Math.floor(Date.now() / 1000)) {
    // Samples come once a minute: half a minute of slack so the window holds `minutes` of them.
    const since = nowSeconds - settings.minutes * 60 - 30;
    const host = db
        .prepare(
            'SELECT COUNT(*) AS n, MIN(cpu) AS cpu, MIN(ram) AS ram FROM host_metrics WHERE ts > ?',
        )
        .get(since);
    const rows = db
        .prepare(
            `SELECT name, COUNT(*) AS n, MIN(cpu) AS cpu, MIN(ram) AS ram
             FROM container_metrics WHERE ts > ? GROUP BY name`,
        )
        .all(since);
    const total = ramUsage().total;
    const candidates = [{ ...host, name: null }];
    for (const row of rows) {
        // Container memory is in bytes: as a share of the host's, like the host's own.
        const ram = row.ram === null ? null : Math.round((100 * row.ram) / total);
        candidates.push({ ...row, ram });
    }
    const breaches = [];
    for (const c of candidates) {
        if (c.n < settings.minutes) continue;
        for (const measure of ['cpu', 'ram']) {
            if (c[measure] !== null && c[measure] >= settings[measure]) {
                breaches.push({
                    key: `${c.name ?? ''}:${measure}`,
                    container: c.name,
                    measure,
                    value: Math.round(c[measure]),
                    threshold: settings[measure],
                    minutes: settings.minutes,
                });
            }
        }
    }
    return breaches;
}

const lastSent = new Map();
// Resources and updates alert when they start, not every minute while they last.
let breached = new Set();
let outdated = new Set();

/** Posts an alert if alerts and its type are on and its cooldown has passed. */
function notify(alert, now = Date.now()) {
    const settings = getSettings();
    if (!settings.enabled || !settings.events[alert.setting ?? alert.type]) return;
    // An OOM kill is followed by a die: both share the crash cooldown, so one message.
    const key = `${alert.setting ?? alert.type}:${alert.key ?? alert.container}`;
    if (!cooldownPassed(lastSent, key, now)) return;
    post(
        settings.webhookUrl,
        embed({ ...MESSAGES[alert.type](alert), container: alert.container }, now),
    ).catch((err) => console.error('Discord alert failed:', err.message));
}

function checkResources() {
    const settings = getSettings();
    if (!settings.enabled || !settings.events.resources) {
        breached = new Set();
        return;
    }
    const breaches = findBreaches(settings);
    for (const b of breaches) {
        if (!breached.has(b.key)) notify({ ...b, type: 'resources' });
    }
    breached = new Set(breaches.map((b) => b.key));
}

/** Called after each image update check: alerts for containers newly behind their image. */
async function checkUpdates() {
    const settings = getSettings();
    if (!settings.enabled || !settings.events.update) return;
    const list = await containers.list();
    const now = new Set();
    for (const c of list.filter((c) => c.updateAvailable)) {
        const key = `${c.name}@${c.image}`;
        now.add(key);
        if (!outdated.has(key)) notify({ type: 'update', key, container: c.name, image: c.image });
    }
    outdated = now;
}

/** Listens to Docker events and checks resources every minute. Returns a function that stops. */
function startAlerts() {
    const track = createEventTracker();
    // Never throws: it runs inside the shared event stream's reader.
    const onEvent = (event) => {
        try {
            for (const alert of track(event, Date.now())) notify(alert);
        } catch (err) {
            console.error('Container alerts failed:', err.message);
        }
    };
    containers.containerEvents.on('event', onEvent);
    const timer = setInterval(() => {
        try {
            checkResources();
        } catch (err) {
            console.error('Resource alerts failed:', err.message);
        }
    }, CHECK_INTERVAL_MS).unref();
    return () => {
        clearInterval(timer);
        containers.containerEvents.off('event', onEvent);
    };
}

module.exports = {
    isWebhookUrl,
    getSettings,
    publicSettings,
    saveSettings,
    post,
    sendTest,
    cooldownPassed,
    createEventTracker,
    findBreaches,
    checkUpdates,
    startAlerts,
};
