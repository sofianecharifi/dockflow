import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeStatus, formatBytes, formatDuration } from '../js/format.js';

test('formatDuration translates Docker durations', () => {
    assert.equal(formatDuration('7 seconds'), '7 s');
    assert.equal(formatDuration('2 hours'), '2 h');
    assert.equal(formatDuration('About a minute'), '1 min');
    assert.equal(formatDuration('About an hour'), '1 h');
    assert.equal(formatDuration('3 weeks'), '3 sem.');
    assert.equal(formatDuration('Less than a second'), 'moins d’1 s');
});

test('describeStatus tells running, healthy and unhealthy containers apart', () => {
    assert.deepEqual(describeStatus('running', 'Up 7 minutes'), {
        text: 'Actif depuis 7 min',
        tone: 'run',
    });
    assert.deepEqual(describeStatus('running', 'Up 2 days (healthy)'), {
        text: 'Actif depuis 2 j',
        tone: 'run',
    });
    assert.equal(describeStatus('running', 'Up 5 seconds (unhealthy)').tone, 'warn');
    assert.equal(describeStatus('running', 'Up 1 second (health: starting)').tone, 'warn');
});

test('describeStatus only flags a stop as an error for an abnormal exit code', () => {
    assert.deepEqual(describeStatus('exited', 'Exited (0) 2 hours ago'), {
        text: 'Arrêté il y a 2 h',
        tone: 'idle',
    });
    // docker stop: SIGTERM, or SIGKILL after the timeout.
    assert.equal(describeStatus('exited', 'Exited (143) 1 minute ago').tone, 'idle');
    assert.equal(describeStatus('exited', 'Exited (137) 1 minute ago').tone, 'idle');
    assert.deepEqual(describeStatus('exited', 'Exited (1) About an hour ago'), {
        text: 'Erreur (code 1) il y a 1 h',
        tone: 'fail',
    });
    assert.deepEqual(describeStatus('created', 'Created'), {
        text: 'Jamais démarré',
        tone: 'idle',
    });
    assert.equal(describeStatus('restarting', 'Restarting (1) 3 seconds ago').tone, 'warn');
});

test('formatBytes uses French units and decimal comma', () => {
    assert.equal(formatBytes(0), '0 o');
    assert.equal(formatBytes(4096), '4 Ko');
    assert.equal(formatBytes(4.1 * 1024 ** 2), '4,1 Mo');
    assert.equal(formatBytes(15.7 * 1024 ** 3), '15,7 Go');
});
