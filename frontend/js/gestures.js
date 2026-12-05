// Touch gesture math for pull to refresh and row swipes. No DOM, so it is unit-tested.

/** How far a finger moves (px) before a gesture picks a direction. */
export const SLOP = 8;
/** A flick this fast (px/ms) decides a swipe whatever its distance. */
export const FLICK = 0.4;
/** Pull to refresh: the indicator comes down at most PULL_MAX px and arms at PULL_THRESHOLD. */
export const PULL_MAX = 120;
export const PULL_THRESHOLD = 56;

/** 'x' or 'y' once the finger has moved SLOP px, null before. */
export function lockDirection(dx, dy) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return null;
    return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
}

/** Rubber band: follows the finger at first, then slows down and never reaches `max`. */
export function resist(distance, max) {
    return distance <= 0 ? 0 : (max * distance) / (distance + max);
}

/** A row's offset for a finger at `offset`: 1:1 from closed (0) to open (-width), resisted beyond. */
export function swipeOffset(offset, width) {
    if (offset > 0) return resist(offset, 24);
    if (offset < -width) return -width - resist(-width - offset, 48);
    return offset;
}

/** Whether a released row snaps open: a flick decides, otherwise being past halfway. */
export function swipeOpens(offset, velocity, width) {
    if (Math.abs(velocity) >= FLICK) return velocity < 0;
    return offset < -width / 2;
}
