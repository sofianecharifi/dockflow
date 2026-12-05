// Behind a reverse proxy that terminates HTTPS, as with TRUST_PROXY=true.
process.env.TRUST_PROXY = 'true';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ADMIN, startServer, setupBody } = require('../helpers');

test('HTTPS through a trusted proxy', async () => {
    const request = await startServer();
    await request('POST', '/auth/setup', { body: setupBody() });

    const login = (proto) =>
        fetch(`${request.origin}/api/auth/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-forwarded-proto': proto },
            body: JSON.stringify(ADMIN),
        });

    const secure = await login('https');
    assert.match(secure.headers.get('set-cookie'), /;\s*Secure/i);
    assert.match(secure.headers.get('strict-transport-security'), /max-age=\d+/);

    const plain = await login('http');
    assert.doesNotMatch(plain.headers.get('set-cookie'), /;\s*Secure/i);
    assert.equal(plain.headers.get('strict-transport-security'), null);
});
