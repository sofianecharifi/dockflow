const express = require('express');
const { requireAuth, requireAdmin } = require('../../middlewares/auth');
const containers = require('./containers.controller');

const router = express.Router();

router.get('/', requireAuth, containers.list);
router.get('/:id/logs/download', requireAuth, containers.downloadLogs);

router.post('/:id/start', requireAdmin, containers.start);
router.post('/:id/stop', requireAdmin, containers.stop);
router.post('/:id/restart', requireAdmin, containers.restart);
router.post('/:id/pull', requireAdmin, containers.pullAndRecreate);
router.delete('/:id', requireAdmin, containers.remove);

module.exports = router;
