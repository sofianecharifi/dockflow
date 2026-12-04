const express = require('express');
const { requireAdmin } = require('../../middlewares/auth');
const users = require('./users.controller');

const router = express.Router();

router.use(requireAdmin);

router.get('/', users.list);
router.post('/', users.create);
router.put('/:id', users.update);
router.delete('/:id', users.remove);

module.exports = router;
