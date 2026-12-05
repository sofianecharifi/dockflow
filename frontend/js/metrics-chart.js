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

// From a minute to a day: 1h gets 15 min ticks, 24h gets 6 h, 7d gets days, a zoom in between.
const TICK_STEPS = [60, 300, 900, 1800, 3600, 3 * 3600, 6 * 3600, 86400];

/** Seconds between two x-axis ticks for a span: the finest step giving at most 7 ticks. */
export function tickStep(span) {
    return TICK_STEPS.find((step) => span / step <= 7) ?? TICK_STEPS.at(-1);
}

/**
 * Round times inside [start, end] for the x axis, in seconds, aligned on the local clock
 * (a day tick falls at local midnight).
 */
export function timeTicks(start, end) {
    const step = tickStep(end - start);
    const offset = new Date(start * 1000).getTimezoneOffset() * 60;
    const first = Math.ceil((start - offset) / step) * step + offset;
    const ticks = [];
    for (let t = first; t <= end; t += step) ticks.push(t);
    return ticks;
}

/**
 * The span dragged between times `a` and `b`, in either order, kept inside [start, end];
 * null when narrower than `minSpan` seconds (too few samples to draw a line).
 */
export function dragSpan(a, b, start, end, minSpan) {
    const from = Math.max(start, Math.min(a, b));
    const to = Math.min(end, Math.max(a, b));
    return to - from >= minSpan ? [from, to] : null;
}

/** The zoom to keep once new data covers [start, end]: unchanged if still inside, else none. */
export function keepZoom(zoom, start, end) {
    return zoom && zoom[0] >= start && zoom[1] <= end ? zoom : null;
}

/** Indices of the sorted `ts` inside [from, to]. */
export function indicesIn(ts, from, to) {
    const indices = [];
    for (let i = 0; i < ts.length; i++) if (ts[i] >= from && ts[i] <= to) indices.push(i);
    return indices;
}

const csvField = (text) => (/[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/**
 * One row per time inside [from, to]: ISO time, then CPU %, memory bytes and disk bytes of each
 * series. A missing sample is an empty cell.
 */
export function buildCsv(ts, series, from, to) {
    const header = [
        'time',
        ...series.flatMap((s) => [
            `${s.name} cpu %`,
            `${s.name} ram bytes`,
            `${s.name} disk bytes`,
        ]),
    ];
    const rows = indicesIn(ts, from, to).map((i) => [
        new Date(ts[i] * 1000).toISOString(),
        ...series.flatMap((s) => [s.cpu[i], s.ram[i], s.disk[i]].map((v) => v ?? '')),
    ]);
    const lines = [header, ...rows].map((row) => row.map((v) => csvField(String(v))).join(','));
    return `${lines.join('\r\n')}\r\n`;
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
