import { lineMatches, splitLines } from '../../logs.js';

// Enough history to search through, few enough nodes to stay fast on a phone.
const LINES_KEPT = 2000;
// A chunk ending mid-line waits this long for the rest before showing on its own.
const PARTIAL_LINE_MS = 250;
const LEVELS = { ERROR: 'error', WARN: 'warn', WARNING: 'warn', INFO: 'info' };
const supportsHighlights = typeof CSS !== 'undefined' && 'highlights' in CSS;

/** The live logs of the logs dialog: one element per line, filtered and searchable. */
export class LogsView {
    constructor() {
        this.container = document.getElementById('logs-scroll-container');
        this.stream = document.getElementById('logs-stream');
        this.scrollBtn = document.getElementById('logs-scroll-bottom-btn');
        this.search = document.getElementById('logs-search');
        this.errorsSwitch = document.getElementById('logs-errors-only');
        this.count = document.getElementById('logs-count');
        this.filters = { query: '', errorsOnly: false };
        this.rest = { stdout: '', stderr: '' };
        this.flushTimer = null;
        if (!this.stream) return;

        this.scrollBtn.addEventListener('click', () => this.scrollToEnd());
        this.container.addEventListener('scroll', () => {
            if (!this.isScrolledUp()) this.scrollBtn.hidden = true;
        });
        this.search.addEventListener('input', () => {
            this.filters.query = this.search.value.trim();
            this.applyFilters();
        });
        this.errorsSwitch.addEventListener('click', () => {
            this.filters.errorsOnly = !this.filters.errorsOnly;
            this.errorsSwitch.setAttribute('aria-checked', String(this.filters.errorsOnly));
            this.applyFilters();
        });
    }

    /** Empties the view for a new container; the filters stay as the reader left them. */
    reset() {
        this.stream.textContent = '';
        this.rest = { stdout: '', stderr: '' };
        clearTimeout(this.flushTimer);
        this.updateCount();
    }

    isScrolledUp() {
        const c = this.container;
        return c.scrollHeight - c.clientHeight - c.scrollTop > 50;
    }

    scrollToEnd() {
        this.container.scrollTop = this.container.scrollHeight;
    }

    /** Adds a chunk of stdout or stderr, as whole lines. */
    append({ type, text }) {
        if (!this.stream) return;
        const key = type === 'stderr' ? 'stderr' : 'stdout';
        const { lines, rest } = splitLines(this.rest[key] + text);
        this.rest[key] = rest;
        this.addLines(lines, key);

        clearTimeout(this.flushTimer);
        if (this.rest.stdout || this.rest.stderr) {
            this.flushTimer = setTimeout(() => {
                for (const pending of ['stdout', 'stderr']) {
                    if (this.rest[pending]) this.addLines([this.rest[pending]], pending);
                    this.rest[pending] = '';
                }
            }, PARTIAL_LINE_MS);
        }
    }

    addLines(lines, type) {
        if (lines.length === 0) return;
        const wasScrolledUp = this.isScrolledUp();
        const fragment = document.createDocumentFragment();
        for (const text of lines) fragment.append(this.createLine(text, type));
        this.stream.append(fragment);
        while (this.stream.childElementCount > LINES_KEPT) {
            this.stream.firstElementChild.remove();
        }
        if (this.filters.query) this.highlight();
        this.updateCount();
        // Follow new lines unless the reader scrolled up to read older ones.
        if (wasScrolledUp) {
            this.scrollBtn.hidden = false;
        } else {
            this.scrollToEnd();
        }
    }

    createLine(text, type) {
        const line = document.createElement('span');
        line.className = 'log-line';
        line.dataset.type = type;
        if (type === 'stderr') line.classList.add('log-line-stderr');
        line.hidden = !lineMatches(text, type, this.filters);

        if (type === 'stderr') {
            line.textContent = text || ' ';
            return line;
        }
        for (const token of text.split(/(ERROR|WARNING|WARN|INFO)/g)) {
            if (LEVELS[token]) {
                const level = document.createElement('span');
                level.className = `log-level-${LEVELS[token]}`;
                level.textContent = token;
                line.append(level);
            } else if (token) {
                line.append(token);
            }
        }
        if (!text) line.textContent = ' ';
        return line;
    }

    applyFilters() {
        for (const line of this.stream.children) {
            line.hidden = !lineMatches(line.textContent, line.dataset.type, this.filters);
        }
        this.highlight();
        this.updateCount();
        this.scrollToEnd();
    }

    /** Marks the search text in the visible lines, with the CSS Custom Highlight API. */
    highlight() {
        if (!supportsHighlights) return;
        CSS.highlights.delete('log-match');
        const query = this.filters.query.toLowerCase();
        if (!query) return;
        const ranges = [];
        for (const line of this.stream.children) {
            if (line.hidden) continue;
            const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const text = node.data.toLowerCase();
                for (
                    let i = text.indexOf(query);
                    i !== -1;
                    i = text.indexOf(query, i + query.length)
                ) {
                    const range = new Range();
                    range.setStart(node, i);
                    range.setEnd(node, i + query.length);
                    ranges.push(range);
                }
            }
        }
        CSS.highlights.set('log-match', new Highlight(...ranges));
    }

    updateCount() {
        if (!this.count) return;
        const total = this.stream.childElementCount;
        const filtered = this.filters.query || this.filters.errorsOnly;
        if (!filtered) {
            this.count.textContent = '';
            return;
        }
        const visible = [...this.stream.children].filter((line) => !line.hidden).length;
        this.count.textContent = `${visible} ligne${visible > 1 ? 's' : ''} sur ${total}`;
    }
}
