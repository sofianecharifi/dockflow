const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { io } = require('socket.io-client');
const { startServer, setupAndLogin } = require('../helpers');

test('WebSockets', async (t) => {
    const request = await startServer();
    const admin = await setupAndLogin(request);

    function connect(auth) {
        const socket = io(request.origin, { auth, transports: ['websocket'], reconnection: false });
        t.after(() => socket.close());
        return socket;
    }

    await t.test('reject a connection without a valid token', async () => {
        for (const auth of [{}, { token: 'not-a-jwt' }]) {
            const [err] = await once(connect(auth), 'connect_error');
            assert.equal(err.message, 'Authentication error');
        }
    });

    await t.test('push host stats as soon as a client connects', async () => {
        const startedAt = Date.now();
        const [stats] = await once(connect({ token: admin.token }), 'system-stats');
        // Well under the 2 s broadcast interval: the first numbers do not wait for a tick.
        assert.ok(Date.now() - startedAt < 1000, `${Date.now() - startedAt} ms`);
        assert.equal(typeof stats.totalRam, 'number');
        assert.ok(stats.cpu === null || (stats.cpu >= 0 && stats.cpu <= 100));
    });

    await t.test('send the recent host samples on connect, so live charts start full', async () => {
        // The first connection above already made the server sample at least once.
        const [recent] = await once(connect({ token: admin.token }), 'system-recent');
        assert.ok(Array.isArray(recent) && recent.length >= 1);
        assert.ok('cpu' in recent[0] && 'ram' in recent[0] && 'disk' in recent[0]);
    });

    await t.test('refuse log requests for an invalid container id', async () => {
        const socket = connect({ token: admin.token });
        await once(socket, 'connect');
        socket.emit('request-logs', '../../info');
        const [log] = await once(socket, 'container-logs');
        assert.deepEqual(log, { type: 'stderr', text: 'Identifiant de conteneur invalide.' });
    });

    await t.test('survive terminal events sent with a null payload', async () => {
        const socket = connect({ token: admin.token });
        await once(socket, 'connect');
        socket.emit('terminal-resize', null);
        socket.emit('terminal-open', null);
        const [exit] = await once(socket, 'terminal-exit');
        assert.equal(exit.code, 'elevation-required');
    });
});
