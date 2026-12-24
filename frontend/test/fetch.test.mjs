import assert from 'node:assert/strict';
import { test } from 'node:test';

const storage = new Map();
globalThis.sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
};
globalThis.localStorage = globalThis.sessionStorage;
globalThis.window = { location: { href: 'index.html' } };

const { fetchWithAuth } = await import('../js/api/fetch.js');

/** A server whose refresh answers `refreshStatus`, and which only accepts the token "new". */
function fakeServer(refreshStatus) {
    const calls = [];
    globalThis.fetch = async (url, options) => {
        calls.push(url);
        if (url.endsWith('/api/auth/refresh')) {
            return { ok: refreshStatus === 200, status: refreshStatus, json: async () => ({ token: 'new' }) };
        }
        return { status: options.headers.Authorization === 'Bearer new' ? 200 : 401 };
    };
    return calls;
}

test('an expired token is refreshed once, then every waiting request is retried', async () => {
    sessionStorage.setItem('df_session', 'old');
    const calls = fakeServer(200);
    const responses = await Promise.all([fetchWithAuth('/api/a'), fetchWithAuth('/api/b')]);
    assert.deepEqual(
        responses.map((r) => r.status),
        [200, 200],
    );
    assert.equal(calls.filter((url) => url.endsWith('/refresh')).length, 1);
    assert.equal(sessionStorage.getItem('df_session'), 'new');
});

test('a new tab, without a token, gets one from the session cookie', async () => {
    sessionStorage.removeItem('df_session');
    fakeServer(200);
    assert.equal((await fetchWithAuth('/api/a')).status, 200);
    assert.equal(sessionStorage.getItem('df_session'), 'new');
    assert.equal(window.location.href, 'index.html');
});

test('a session that cannot be refreshed answers 401 and goes to the login page', async () => {
    sessionStorage.setItem('df_session', 'old');
    fakeServer(401);
    const response = await fetchWithAuth('/api/a');
    assert.equal(response.status, 401);
    assert.equal(sessionStorage.getItem('df_session'), null);
    assert.equal(window.location.href, 'login.html');
});
