const express = require('express');
const { requireAuth } = require('../../middlewares/auth');
const history = require('./history.service');

const router = express.Router();

router.get('/history', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(history.getHistory());
});

module.exports = router;
