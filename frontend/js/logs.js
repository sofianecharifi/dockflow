// Pure log logic: splitting chunks into lines and filtering them. No DOM, so it is unit-tested.

const ERROR_PATTERN = /\b(ERROR|ERR|FATAL|CRITICAL|PANIC|Exception|Traceback)\b/;

/**
 * Splits a chunk of output into lines. A chunk can end in the middle of a line: that part is
 * returned as `rest`, to prepend to the next chunk of the same stream.
 */
export function splitLines(text) {
    const lines = text.split('\n');
    const rest = lines.pop();
    return { lines: lines.map((line) => line.replace(/\r$/, '')), rest };
}

/** Whether a line is an error: written to stderr, or carrying an error level. */
export function isErrorLine(line, type) {
    return type === 'stderr' || ERROR_PATTERN.test(line);
}

/** Whether a line passes the logs filters: the search text and "errors only". */
export function lineMatches(line, type, { query = '', errorsOnly = false } = {}) {
    if (errorsOnly && !isErrorLine(line, type)) return false;
    return !query || line.toLowerCase().includes(query.toLowerCase());
}
