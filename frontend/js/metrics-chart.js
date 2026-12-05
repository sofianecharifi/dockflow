// Geometry of the resources charts, without the DOM so it is unit-tested.

/** The smallest 1, 2, 2.5 or 5 × 10ⁿ at or above `value`: a round top for the y axis. */
export function niceCeil(value) {
    if (!(value > 0)) return 1;
    const power = 10 ** Math.floor(Math.log10(value));
    const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value * (1 - 1e-9));
    return step * power;
}

/** niceCeil in binary units, so byte axes read "500 Mo", not "476,8 Mo". */
export function niceBytes(value) {
    if (!(value > 0)) return 1024;
    const unit = 1024 ** Math.max(0, Math.floor(Math.log(value) / Math.log(1024)));
    return niceCeil(value / unit) * unit;
}

const TICK_STEPS = { '1h': 15 * 60, '24h': 6 * 3600, '7d': 24 * 3600 };

/**
 * Round times inside [start, end] for the x axis, in seconds: every 15 min, 6 h or day,
 * aligned on the local clock (a day tick falls at local midnight).
 */
export function timeTicks(start, end, range) {
    const step = TICK_STEPS[range];
    const offset = new Date(start * 1000).getTimezoneOffset() * 60;
    const first = Math.ceil((start - offset) / step) * step + offset;
    const ticks = [];
    for (let t = first; t <= end; t += step) ticks.push(t);
    return ticks;
}

/** Index of the time in the sorted `ts` closest to `t`, or -1 when `ts` is empty. */
export function nearestIndex(ts, t) {
    if (!ts.length) return -1;
    let low = 0;
    let high = ts.length - 1;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (ts[mid] < t) low = mid + 1;
        else high = mid;
    }
    return low > 0 && t - ts[low - 1] < ts[low] - t ? low - 1 : low;
}

/**
 * SVG path data for one series: `x(i)` and `y(value)` give pixels; a null value, or a hole
 * wider than `maxGap` seconds in `ts`, breaks the line. A lone point becomes a short dash.
 */
export function linePath(ts, values, x, y, maxGap) {
    let d = '';
    let open = false;
    for (let i = 0; i < values.length; i++) {
        const value = values[i];
        if (value === null || value === undefined) {
            open = false;
            continue;
        }
        const broken = open && ts[i] - ts[i - 1] > maxGap;
        const point = `${x(i).toFixed(1)},${y(value).toFixed(1)}`;
        d += open && !broken ? `L${point}` : `M${point}`;
        const next = values[i + 1];
        if (!open || broken) {
            const lone = next === null || next === undefined || ts[i + 1] - ts[i] > maxGap;
            if (lone) d += `h1.5`;
        }
        open = true;
    }
    return d;
}
