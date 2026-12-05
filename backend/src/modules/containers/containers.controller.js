const activity = require('../activity/activity.service');
const containers = require('./containers.service');

async function list(req, res) {
    res.set('Cache-Control', 'no-store');
    res.json(await containers.list());
}

async function details(req, res) {
    res.set('Cache-Control', 'no-store');
    res.json(await containers.details(req.params.id));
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

async function downloadLogs(req, res) {
    await containers.streamLogs(req.params.id, res);
}

module.exports = {
    list,
    details,
    start: action('start', containers.start, 'Conteneur démarré.'),
    stop: action('stop', containers.stop, 'Conteneur arrêté.'),
    restart: action('restart', containers.restart, 'Conteneur redémarré.'),
    remove: action('remove', containers.remove, 'Conteneur supprimé.'),
    pullAndRecreate: action(
        'pull',
        containers.pullAndRecreate,
        'Image mise à jour, conteneur recréé.',
    ),
    downloadLogs,
};
