import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCsv, dragSpan, indicesIn, keepZoom, tickStep } from '../js/metrics-chart.js';

test('tick steps match the three ranges and refine when zoomed', () => {
    assert.equal(tickStep(3600), 900);
    assert.equal(tickStep(86400), 6 * 3600);
    assert.equal(tickStep(7 * 86400), 86400);
    assert.equal(tickStep(20 * 60), 300);
    assert.equal(tickStep(5 * 60), 60);
});

test('a drag gives a sorted span inside the data, or nothing when too narrow', () => {
    assert.deepEqual(dragSpan(500, 200, 0, 1000, 120), [200, 500]);
    assert.deepEqual(dragSpan(-50, 300, 0, 1000, 120), [0, 300]);
    assert.deepEqual(dragSpan(800, 1400, 0, 1000, 120), [800, 1000]);
    assert.equal(dragSpan(200, 260, 0, 1000, 120), null);
    assert.equal(dragSpan(1100, 1300, 0, 1000, 120), null);
});

test('a zoom survives new data only while it stays inside', () => {
    assert.deepEqual(keepZoom([200, 500], 100, 1000), [200, 500]);
    assert.equal(keepZoom([200, 500], 300, 1000), null);
    assert.equal(keepZoom([200, 500], 0, 400), null);
    assert.equal(keepZoom(null, 0, 1000), null);
});

test('the CSV has one row per time in the span and one column per series and measure', () => {
    const ts = [0, 60, 120, 180];
    const series = [
        { name: 'web', cpu: [1, 2.5, null, 4], ram: [10, 20, null, 40], disk: [5, 5, null, 6] },
        { name: 'a,"b"', cpu: [0, 0, 0, 0], ram: [1, 1, 1, 1], disk: [2, 2, 2, 2] },
    ];
    assert.deepEqual(indicesIn(ts, 60, 120), [1, 2]);
    assert.equal(
        buildCsv(ts, series, 60, 120),
        'time,web cpu %,web ram bytes,web disk bytes,"a,""b"" cpu %","a,""b"" ram bytes","a,""b"" disk bytes"\r\n' +
            '1970-01-01T00:01:00.000Z,2.5,20,5,0,1,2\r\n' +
            '1970-01-01T00:02:00.000Z,,,,0,1,2\r\n',
    );
});
