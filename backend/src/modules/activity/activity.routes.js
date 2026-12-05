const express = require('express');
const { requireAuth } = require('../../middlewares/auth');
const activity = require('./activity.service');

const router = express.Router();

router.get('/', requireAuth, (req, res) => {
    const before = Number.parseInt(req.query.before, 10);
    res.set('Cache-Control', 'no-store');
    res.json(activity.list({ before: Number.isSafeInteger(before) ? before : undefined }));
});

module.exports = router;
