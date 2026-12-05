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
