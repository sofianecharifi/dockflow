import assert from 'node:assert/strict';
import { test } from 'node:test';

// The module reaches the API client, which reads `window` when it loads.
globalThis.window = { location: { href: 'storage.html' } };
const { childPath, pathCrumbs } = await import('../js/components/folder-browser.js');

test('breadcrumbs lead from the root to the folder', () => {
    assert.deepEqual(pathCrumbs('/'), [['/', '/']]);
    assert.deepEqual(pathCrumbs('/var/backups'), [
        ['/', '/'],
        ['var', '/var'],
        ['backups', '/var/backups'],
    ]);
});

test('a new folder is one plain name under the current one', () => {
    assert.equal(childPath('/', 'backups'), '/backups');
    assert.equal(childPath('/var', ' nightly '), '/var/nightly');
    for (const bad of ['', ' ', '.', '..', 'a/b', 'a:b', 'a\nb']) {
        assert.equal(childPath('/var', bad), null, JSON.stringify(bad));
    }
});
