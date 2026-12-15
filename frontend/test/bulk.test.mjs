import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bulkSummary, bulkTargets, projectTargets } from '../js/containers.js';

const containers = [
    { id: 'a', name: 'web', state: 'running' },
    { id: 'b', name: 'db', state: 'exited' },
    { id: 'c', name: 'cache', state: 'running' },
    { id: 'd', name: 'worker', state: 'created' },
];

test('a bulk action only targets the selected containers it applies to', () => {
    const selected = new Set(['a', 'b', 'd']);
    const names = (action) => bulkTargets(containers, selected, action).map((c) => c.name);
    assert.deepEqual(names('start'), ['db', 'worker']);
    assert.deepEqual(names('stop'), ['web']);
    assert.deepEqual(names('restart'), ['web']);
    assert.deepEqual(bulkTargets(containers, new Set(), 'stop'), []);
});

test('the bulk summary counts successes and lists each failure', () => {
    assert.equal(bulkSummary('restart', 3, []), '3 conteneurs redémarrés.');
    assert.equal(bulkSummary('stop', 1, []), '1 conteneur arrêté.');
    assert.equal(
        bulkSummary('start', 2, [{ name: 'db', message: 'Port déjà utilisé.' }]),
        '2 conteneurs démarrés. Échec pour « db » : Port déjà utilisé.',
    );
    assert.equal(
        bulkSummary('stop', 0, [
            { name: 'a', message: 'x' },
            { name: 'b', message: 'y' },
        ]),
        'Échec pour « a » : x ; « b » : y.',
    );
    assert.equal(bulkSummary('pull', 2, []), '2 conteneurs mis à jour.');
});

test('a project action targets the containers of that project it applies to', () => {
    const list = [
        { id: 'a', project: 'app', state: 'running', updateAvailable: true },
        { id: 'b', project: 'app', state: 'exited', updateAvailable: null },
        { id: 'c', project: 'other', state: 'running', updateAvailable: true },
        { id: 'd', project: null, state: 'exited' },
    ];
    const ids = (action) => projectTargets(list, 'app', action).map((c) => c.id);
    assert.deepEqual(ids('start'), ['b']);
    assert.deepEqual(ids('stop'), ['a']);
    assert.deepEqual(ids('restart'), ['a']);
    assert.deepEqual(ids('pull'), ['a']);
});
