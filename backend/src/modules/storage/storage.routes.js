const express = require('express');
const { HttpError } = require('../../lib/http-error');
const { isImageId, isVolumeName } = require('../../lib/validate');
const { requireAuth, requireAdmin } = require('../../middlewares/auth');
const activity = require('../activity/activity.service');
const storage = require('./storage.service');

const router = express.Router();

/** "320 Mo", "1,9 Go": sizes as the journal shows them. */
function formatSize(bytes) {
    const gigabytes = bytes / 1024 ** 3;
    return gigabytes >= 1
        ? `${gigabytes.toFixed(1).replace('.', ',')} Go`
        : `${Math.round(bytes / 1024 ** 2)} Mo`;
}

router.get('/', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ...(await storage.overview()), backupDir: storage.backupDir() });
});

router.delete('/images/:id', requireAdmin, async (req, res) => {
    if (!isImageId(req.params.id)) {
        throw new HttpError(400, 'Identifiant d’image invalide.');
    }
    const name = await storage.removeImage(req.params.id);
    activity.record(req.user.id, 'image.remove', name);
    res.json({ message: 'Image supprimée.' });
});

router.post('/images/prune', requireAdmin, async (req, res) => {
    const all = req.body?.all === true;
    const result = await storage.pruneImages({ all });
    activity.record(
        req.user.id,
        all ? 'image.prune-unused' : 'image.prune-dangling',
        `${result.removed} image(s), ${formatSize(result.reclaimed)}`,
    );
    res.json(result);
});

router.delete('/volumes/:name', requireAdmin, async (req, res) => {
    if (!isVolumeName(req.params.name)) {
        throw new HttpError(400, 'Nom de volume invalide.');
    }
    await storage.removeVolume(req.params.name);
    activity.record(req.user.id, 'volume.remove', req.params.name);
    res.json({ message: 'Volume supprimé.' });
});

// Writes to a host folder as root: admins only, and assertBackupDir keeps out system folders.
router.post('/volumes/:name/backup', requireAdmin, async (req, res) => {
    if (!isVolumeName(req.params.name)) {
        throw new HttpError(400, 'Nom de volume invalide.');
    }
    const dir = storage.assertBackupDir(req.body?.path);
    const result = await storage.backupVolume(req.params.name, dir);
    activity.record(req.user.id, 'volume.backup', `${req.params.name} vers ${result.file}`);
    res.json(result);
});

// Reads folder names anywhere on the host (system folders excepted): admins only.
router.get('/browse', requireAdmin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await storage.browse(req.query.path ?? '/'));
});

router.post('/build-cache/prune', requireAdmin, async (req, res) => {
    const result = await storage.pruneBuildCache();
    activity.record(req.user.id, 'build-cache.prune', formatSize(result.reclaimed));
    res.json(result);
});

module.exports = router;
