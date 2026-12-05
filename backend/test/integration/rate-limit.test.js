const assert = require('node:assert/strict');
const { test } = require('node:test');
const { startServer } = require('../helpers');

test('login attempts are rate limited per IP', async () => {
    const request = await startServer();
    // A new address each time: five failures on one address would lock that account first.
    let n = 0;
    const attempt = () =>
        request('POST', '/auth/login', {
            body: { email: `x${n++}@example.com`, password: 'nope' },
        });

    for (let i = 0; i < 10; i++) {
        assert.equal((await attempt()).status, 401);
    }
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.equal(typeof blocked.body.message, 'string');
});
