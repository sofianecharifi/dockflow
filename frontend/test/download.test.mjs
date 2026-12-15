import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toBase64 } from '../js/download.js';

test('a blob becomes base64 without a data-URL prefix', async () => {
    assert.equal(await toBase64(new Blob(['héllo'])), Buffer.from('héllo').toString('base64'));
    assert.equal(await toBase64(new Blob([])), '');
});

test('a blob larger than one slice keeps every byte', async () => {
    const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => i % 256);
    assert.equal(await toBase64(new Blob([bytes])), Buffer.from(bytes).toString('base64'));
});
