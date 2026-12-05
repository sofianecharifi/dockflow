const express = require('express');
const { HttpError } = require('../../lib/http-error');
const { isContainerId } = require('../../lib/validate');
const { requireAuth, requireAdmin } = require('../../middlewares/auth');
const containers = require('./containers.controller');

const router = express.Router();

// Docker client libraries put the id in the URL path unescaped: '../' would reach other endpoints.
router.param('id', (req, res, next, id) => {
    if (!isContainerId(id)) {
        throw new HttpError(400, 'Identifiant de conteneur invalide.');
    }
    next();
});

router.get('/', requireAuth, containers.list);
router.get('/history', requireAuth, containers.history);
router.get('/:id', requireAuth, containers.details);
router.get('/:id/logs/download', requireAuth, containers.downloadLogs);

router.post('/:id/start', requireAdmin, containers.start);
router.post('/:id/stop', requireAdmin, containers.stop);
router.post('/:id/restart', requireAdmin, containers.restart);
router.post('/:id/pull', requireAdmin, containers.pullAndRecreate);
router.delete('/:id', requireAdmin, containers.remove);

module.exports = router;
