import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    lockDirection,
    PULL_MAX,
    PULL_THRESHOLD,
    resist,
    swipeOffset,
    swipeOpens,
} from '../js/gestures.js';

test('a gesture picks a direction only after a few pixels', () => {
    assert.equal(lockDirection(3, -4), null);
    assert.equal(lockDirection(-12, 5), 'x');
    assert.equal(lockDirection(4, 9), 'y');
    assert.equal(lockDirection(9, 9), 'y');
});

test('the rubber band follows the finger at first and never passes its limit', () => {
    assert.equal(resist(-30, PULL_MAX), 0);
    assert.ok(resist(10, PULL_MAX) > 9);
    assert.ok(resist(10_000, PULL_MAX) < PULL_MAX);
    assert.ok(resist(200, PULL_MAX) > resist(100, PULL_MAX));
    // A deliberate pull arms the refresh, a small one does not.
    assert.ok(resist(140, PULL_MAX) >= PULL_THRESHOLD);
    assert.ok(resist(60, PULL_MAX) < PULL_THRESHOLD);
});

test('a row tracks the finger 1:1 between closed and open, and resists beyond', () => {
    assert.equal(swipeOffset(-50, 160), -50);
    assert.equal(swipeOffset(-160, 160), -160);
    assert.ok(swipeOffset(40, 160) > 0 && swipeOffset(40, 160) < 24);
    assert.ok(swipeOffset(-260, 160) < -160 && swipeOffset(-260, 160) > -208);
});

test('a released row snaps by velocity first, then by distance', () => {
    assert.equal(swipeOpens(-100, 0, 160), true);
    assert.equal(swipeOpens(-60, 0, 160), false);
    assert.equal(swipeOpens(-30, -0.8, 160), true);
    assert.equal(swipeOpens(-150, 0.8, 160), false);
});
