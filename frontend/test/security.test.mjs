import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isInsecureAddress } from '../js/security.js';

test('plain HTTP is insecure unless it stays on this machine', () => {
    assert.ok(isInsecureAddress('http://dockflow.example.com'));
    assert.ok(isInsecureAddress('http://192.168.1.20:3000'));
    assert.ok(!isInsecureAddress('https://dockflow.example.com'));
    assert.ok(!isInsecureAddress('http://localhost:3000'));
    assert.ok(!isInsecureAddress('http://127.0.0.1:3000'));
    assert.ok(!isInsecureAddress('http://[::1]:3000'));
    assert.ok(!isInsecureAddress(''));
});
