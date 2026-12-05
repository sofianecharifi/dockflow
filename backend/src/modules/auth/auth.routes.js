const express = require('express');
const { requireAuth } = require('../../middlewares/auth');
const { rateLimit } = require('../../middlewares/rate-limit');
const auth = require('./auth.controller');

const router = express.Router();

const credentialsLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Trop de tentatives. Réessayez dans quelques minutes.',
});

router.get('/setup/status', auth.setupStatus);
router.post('/setup', credentialsLimit, auth.setup);
router.post('/login', credentialsLimit, auth.login);
router.post('/refresh', auth.refresh);
router.post('/logout', auth.logout);

router.get('/me', requireAuth, auth.getMe);
router.put('/profile', requireAuth, auth.updateMe);
router.put('/password', requireAuth, auth.changePassword);
router.post('/elevate', credentialsLimit, requireAuth, auth.elevate);
router.delete('/me', requireAuth, auth.deleteMe);
router.get('/sessions', requireAuth, auth.listSessions);
router.delete('/sessions', requireAuth, auth.revokeSession);
router.delete('/sessions/:id', requireAuth, auth.revokeSession);

module.exports = router;
