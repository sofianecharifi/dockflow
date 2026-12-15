const activity = require('../activity/activity.service');
const { HttpError } = require('../../lib/http-error');
const containers = require('./containers.service');
const { RANGES, getContainerHistory } = require('./metrics.service');

async function list(req, res) {
    res.set('Cache-Control', 'no-store');
    res.json(await containers.list());
}

async function details(req, res) {
    res.set('Cache-Control', 'no-store');
    res.json(await containers.details(req.params.id));
}

function history(req, res) {
    const range = req.query.range ?? '24h';
    if (!Object.hasOwn(RANGES, range)) {
        throw new HttpError(400, 'Période invalide : 1h, 24h ou 7d.');
    }
    res.set('Cache-Control', 'no-store');
    res.json(getContainerHistory(range));
}

function action(name, run, message) {
    return async (req, res) => {
        // Read first: a removed or recreated container no longer answers to its id.
        const target = await containers.nameOf(req.params.id);
        await run(req.params.id);
        activity.record(req.user.id, `container.${name}`, target);
        res.json({ message });
    };
}

/** Runs an action on a whole Compose project; the results say how each container went. */
function projectAction(name) {
    return async (req, res) => {
        const { project } = req.params;
        const results = await containers.projectAction(project, name);
        activity.record(req.user.id, `project.${name}`, project);
        res.json({ results });
    };
}

async function downloadLogs(req, res) {
    await containers.streamLogs(req.params.id, res);
}

module.exports = {
    list,
    details,
    history,
    start: action('start', containers.start, 'Conteneur démarré.'),
    stop: action('stop', containers.stop, 'Conteneur arrêté.'),
    restart: action('restart', containers.restart, 'Conteneur redémarré.'),
    remove: action('remove', containers.remove, 'Conteneur supprimé.'),
    pullAndRecreate: action(
        'pull',
        containers.pullAndRecreate,
        'Image mise à jour, conteneur recréé.',
    ),
    projectStart: projectAction('start'),
    projectStop: projectAction('stop'),
    projectRestart: projectAction('restart'),
    projectPull: projectAction('pull'),
    downloadLogs,
};
