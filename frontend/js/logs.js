// Pure log logic: splitting chunks into lines, reading their level, finding search matches.
// No DOM, so it is unit-tested.

// The first level marker in the line wins: "WARN retry after error" is a warning.
const LEVEL_PATTERN =
    /\b(?:(error|err|fatal|critical|panic|exception|traceback)|(warn|warning))\b/i;

/**
 * Splits a chunk of output into lines. A chunk can end in the middle of a line: that part is
 * returned as `rest`, to prepend to the next chunk of the same stream.
 */
export function splitLines(text) {
    const lines = text.split('\n');
    const rest = lines.pop();
    return { lines: lines.map((line) => line.replace(/\r$/, '')), rest };
}

/** The level of a line: 'error', 'warn' or ''. A stderr line without a marker is an error. */
export function lineLevel(line, type) {
    const match = LEVEL_PATTERN.exec(line);
    if (match) return match[1] ? 'error' : 'warn';
    return type === 'stderr' ? 'error' : '';
}

/** Whether a line of this level passes the level filter ('all', 'error' or 'warn'). */
export function levelMatches(level, filter) {
    return filter === 'all' || level === filter;
}

/** Start offsets of the case-insensitive, non-overlapping occurrences of `query` in `text`. */
export function findMatches(text, query) {
    const starts = [];
    if (!query) return starts;
    const haystack = text.toLowerCase();
    const needle = query.toLowerCase();
    for (
        let i = haystack.indexOf(needle);
        i !== -1;
        i = haystack.indexOf(needle, i + needle.length)
    ) {
        starts.push(i);
    }
    return starts;
}
