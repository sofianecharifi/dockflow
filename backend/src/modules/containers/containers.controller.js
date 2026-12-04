const containers = require('./containers.service');

async function list(req, res) {
    res.set('Cache-Control', 'no-store');
    res.json(await containers.list());
}

function action(run, message) {
    return async (req, res) => {
        await run(req.params.id);
        res.json({ message });
    };
}

async function downloadLogs(req, res) {
    await containers.streamLogs(req.params.id, res);
}

module.exports = {
    list,
    start: action(containers.start, 'Conteneur démarré.'),
    stop: action(containers.stop, 'Conteneur arrêté.'),
    restart: action(containers.restart, 'Conteneur redémarré.'),
    remove: action(containers.remove, 'Conteneur supprimé.'),
    pullAndRecreate: action(containers.pullAndRecreate, 'Image mise à jour, conteneur recréé.'),
    downloadLogs,
};
