const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const { demuxLogs, memoryUsed } = require('../../src/lib/docker');

function frame(type, text) {
    const payload = Buffer.from(text);
    const header = Buffer.alloc(8);
    header[0] = type;
    header.writeUInt32BE(payload.length, 4);
    return Buffer.concat([header, payload]);
}

function collect(tty, chunks) {
    const res = new PassThrough();
    const received = [];
    demuxLogs(res, tty, (type, chunk) => received.push([type, chunk.toString()]));
    for (const chunk of chunks) {
        res.write(chunk);
    }
    return received;
}

test('demuxLogs splits multiplexed frames into stdout and stderr', () => {
    const data = Buffer.concat([frame(1, 'out line\n'), frame(2, 'err line\n')]);
    assert.deepEqual(collect(false, [data]), [
        ['stdout', 'out line\n'],
        ['stderr', 'err line\n'],
    ]);
});

test('demuxLogs reassembles a frame cut across network packets', () => {
    const data = frame(1, 'a fairly long log line');
    assert.deepEqual(
        collect(false, [data.subarray(0, 5), data.subarray(5, 12), data.subarray(12)]),
        [['stdout', 'a fairly long log line']],
    );
});

test('demuxLogs passes TTY output through as stdout', () => {
    assert.deepEqual(collect(true, ['raw \x1b[32mcolored\x1b[0m output']), [
        ['stdout', 'raw \x1b[32mcolored\x1b[0m output'],
    ]);
});

test('hasTag tells a bare repository from one with a tag or digest', () => {
    const { hasTag } = require('../../src/lib/docker');
    for (const image of ['nginx', 'library/nginx', 'localhost:5000/app', 'ghcr.io/a/b']) {
        assert.equal(hasTag(image), false, image);
    }
    for (const image of ['nginx:1.27', 'localhost:5000/app:v2', 'app@sha256:abc']) {
        assert.equal(hasTag(image), true, image);
    }
});

test('memoryUsed leaves out the file cache, like docker stats', () => {
    assert.equal(memoryUsed({ usage: 600, stats: { inactive_file: 580 } }), 20);
    // cgroup v1 reports both: only the total covers the child cgroups.
    const v1 = { inactive_file: 1, total_inactive_file: 500 };
    assert.equal(memoryUsed({ usage: 600, stats: v1 }), 100);
    assert.equal(memoryUsed({ usage: 600 }), 600);
    // A stopped container has no figures.
    assert.equal(memoryUsed({}), null);
    assert.equal(memoryUsed(undefined), null);
});
