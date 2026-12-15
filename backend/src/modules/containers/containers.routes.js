const express = require('express');
const { HttpError } = require('../../lib/http-error');
const { isContainerId, isProjectName } = require('../../lib/validate');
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

router.param('project', (req, res, next, project) => {
    if (!isProjectName(project)) {
        throw new HttpError(400, 'Nom de projet Compose invalide.');
    }
    next();
});

router.get('/', requireAuth, containers.list);
router.get('/history', requireAuth, containers.history);
router.get('/:id', requireAuth, containers.details);
router.get('/:id/logs/download', requireAuth, containers.downloadLogs);

// Before the /:id routes, so "projects" is never read as a container id.
router.post('/projects/:project/start', requireAdmin, containers.projectStart);
router.post('/projects/:project/stop', requireAdmin, containers.projectStop);
router.post('/projects/:project/restart', requireAdmin, containers.projectRestart);
router.post('/projects/:project/pull', requireAdmin, containers.projectPull);

router.post('/:id/start', requireAdmin, containers.start);
router.post('/:id/stop', requireAdmin, containers.stop);
router.post('/:id/restart', requireAdmin, containers.restart);
router.post('/:id/pull', requireAdmin, containers.pullAndRecreate);
router.delete('/:id', requireAdmin, containers.remove);

module.exports = router;
