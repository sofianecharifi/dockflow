const assert = require('node:assert/strict');
const { test } = require('node:test');
const { isContainerId } = require('../../src/lib/validate');

test('isContainerId accepts Docker ids and names only', () => {
    for (const id of ['web', 'my_app.1', 'my-app', 'a1b2c3d4e5f6', 'a'.repeat(64)]) {
        assert.equal(isContainerId(id), true, id);
    }
    for (const id of ['', '..', '../info', 'a/b', 'a?b', '.hidden', '-x', 'a b', 42, null]) {
        assert.equal(isContainerId(id), false, String(id));
    }
});
