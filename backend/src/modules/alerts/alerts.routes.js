const express = require('express');
const { requireAuth, requireAdmin } = require('../../middlewares/auth');
const activity = require('../activity/activity.service');
const alerts = require('./alerts.service');

const router = express.Router();

router.get('/', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(alerts.publicSettings(req.user.role === 'admin'));
});

router.put('/', requireAdmin, (req, res) => {
    const settings = alerts.saveSettings(req.body);
    activity.record(req.user.id, 'alerts.update', settings.enabled ? 'activées' : 'désactivées');
    res.json(alerts.publicSettings(true));
});

router.post('/test', requireAdmin, async (req, res) => {
    const url = req.body?.webhookUrl;
    await alerts.sendTest(typeof url === 'string' ? url.trim() : '');
    res.json({ message: 'Message de test envoyé.' });
});

module.exports = router;
