const assert = require('node:assert/strict');
const { test } = require('node:test');
const { startServer, setupAndLogin } = require('../helpers');

// These checks run before any Docker call, so no Docker daemon is needed.
test('container routes', async (t) => {
    const request = await startServer();
    const admin = await setupAndLogin(request);

    await t.test('require authentication', async () => {
        assert.equal((await request('GET', '/containers')).status, 401);
        assert.equal((await request('POST', '/containers/web/start')).status, 401);
    });

    await t.test('reject ids that could escape the Docker API path', async () => {
        for (const id of ['..%2F..%2Finfo%3F', '.hidden', 'a%3Fb', 'a%20b']) {
            const res = await request('GET', `/containers/${id}/logs/download`, {
                token: admin.token,
            });
            assert.equal(res.status, 400, id);
        }
    });

    await t.test('reject project names that are not Compose names', async () => {
        for (const project of ['..%2F..', '.hidden', 'a%3Fb', 'a.b']) {
            const res = await request('POST', `/containers/projects/${project}/stop`, {
                token: admin.token,
            });
            assert.equal(res.status, 400, project);
        }
    });

    await t.test('reserve container actions to admins', async () => {
        const member = { email: 'm@example.com', username: 'm', password: 'member-pass' };
        await request('POST', '/users', { token: admin.token, body: { ...member, role: 'user' } });
        const login = await request('POST', '/auth/login', { body: member });

        for (const [method, path] of [
            ['POST', '/containers/web/start'],
            ['POST', '/containers/web/stop'],
            ['POST', '/containers/web/restart'],
            ['POST', '/containers/web/pull'],
            ['DELETE', '/containers/web'],
            ['POST', '/containers/projects/app/start'],
            ['POST', '/containers/projects/app/stop'],
            ['POST', '/containers/projects/app/restart'],
            ['POST', '/containers/projects/app/pull'],
        ]) {
            assert.equal((await request(method, path, { token: login.body.token })).status, 403);
        }
    });
});

test('report an unreachable Docker as a 503', async (t) => {
    const docker = require('../../src/lib/docker');
    t.mock.method(docker, 'request', async () => {
        throw Object.assign(new Error('connect ENOENT /var/run/docker.sock'), { code: 'ENOENT' });
    });
    const request = await startServer();
    const admin = await setupAndLogin(request);
    const res = await request('GET', '/containers', { token: admin.token });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'docker_unavailable');
});
