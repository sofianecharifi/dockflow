const express = require('express');
const { requireAuth } = require('../../middlewares/auth');
const auth = require('./auth.controller');

const router = express.Router();

router.get('/setup/status', auth.setupStatus);
router.post('/setup', auth.setup);
router.post('/login', auth.login);
router.post('/refresh', auth.refresh);
router.post('/logout', auth.logout);

router.get('/me', requireAuth, auth.getMe);
router.put('/profile', requireAuth, auth.updateMe);
router.put('/password', requireAuth, auth.changePassword);
router.delete('/me', requireAuth, auth.deleteMe);

module.exports = router;
