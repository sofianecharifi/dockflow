// Sparkline geometry, without the DOM so it is unit-tested.

/**
 * SVG path data for a 0–100 % series in a viewBox of 120×40. `points` are [x, value] with x
 * from 0 (left) to 1 (right); a null value, or a jump in x wider than `maxGap`, breaks the line.
 */
export function sparkPaths(points, maxGap = Number.POSITIVE_INFINITY) {
    const segments = [];
    let current = [];
    let previousX = null;
    for (const [x, value] of points) {
        if (
            value === null ||
            value === undefined ||
            (previousX !== null && x - previousX > maxGap)
        ) {
            if (current.length) segments.push(current);
            current = [];
        }
        if (value !== null && value !== undefined) current.push([x * 120, 39 - (value / 100) * 38]);
        previousX = x;
    }
    if (current.length) segments.push(current);

    const coords = (segment) => segment.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`);
    return {
        line: segments.map((s) => `M${coords(s).join('L')}`).join(''),
        area: segments
            .map(
                (s) =>
                    `M${s[0][0].toFixed(1)},40L${coords(s).join('L')}L${s.at(-1)[0].toFixed(1)},40Z`,
            )
            .join(''),
    };
}

const DAY_SECONDS = 24 * 60 * 60;
// Below this, a few minutes of samples would be stretched into a misleading wide curve.
const MIN_WINDOW_SECONDS = 30 * 60;

/**
 * The time window the day chart shows: the last 24 hours, or from the first sample when the
 * server has recorded less (a fresh install, or history just turned on). Times in seconds.
 */
export function historyWindow(timestamps, now) {
    const first = timestamps[0] ?? now;
    const span = Math.min(DAY_SECONDS, Math.max(MIN_WINDOW_SECONDS, now - first));
    return { start: now - span, span, complete: now - first >= DAY_SECONDS - 60 };
}

/** "45 min", "3 h", "3 h 20": how much history the chart covers. */
export function formatSpan(seconds) {
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} h ${String(rest).padStart(2, '0')}` : `${hours} h`;
}
