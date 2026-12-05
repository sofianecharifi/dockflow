import { findMatches, levelMatches, lineLevel, splitLines } from '../../logs.js';

// Enough history to search through, few enough nodes to stay fast on a phone.
const LINES_KEPT = 2000;
// A chunk ending mid-line waits this long for the rest before showing on its own.
const PARTIAL_LINE_MS = 250;
const LEVELS = { ERROR: 'error', WARN: 'warn', WARNING: 'warn', INFO: 'info' };
const TEXT_SIZES = [11, 12, 13, 14, 16];
const WRAP_KEY = 'dockflow_logs_wrap';
const SIZE_KEY = 'dockflow_logs_size';
const supportsHighlights = typeof CSS !== 'undefined' && 'highlights' in CSS;

/** A Range over [start, end) of a line's text, which can span the level spans. */
function rangeAt(line, start, end) {
    const range = new Range();
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let started = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!started && start < offset + node.length) {
            range.setStart(node, start - offset);
            started = true;
        }
        if (end <= offset + node.length) {
            range.setEnd(node, end - offset);
            break;
        }
        offset += node.length;
    }
    return range;
}

/**
 * The live logs of the logs dialog: one element per line, a level filter, a search that steps
 * through its matches, and following that pauses while the reader scrolls up.
 */
export class LogsView {
    constructor() {
        this.container = document.getElementById('logs-scroll-container');
        this.stream = document.getElementById('logs-stream');
        this.scrollBtn = document.getElementById('logs-scroll-bottom-btn');
        this.search = document.getElementById('logs-search');
        this.count = document.getElementById('logs-count');
        this.prevBtn = document.getElementById('logs-prev');
        this.nextBtn = document.getElementById('logs-next');
        this.levelGroup = document.getElementById('logs-level');
        this.wrapBtn = document.getElementById('logs-wrap');
        this.smallerBtn = document.getElementById('logs-smaller');
        this.biggerBtn = document.getElementById('logs-bigger');
        this.query = '';
        this.level = 'all';
        // Search matches in document order, kept up to date line by line as the stream grows.
        this.matches = [];
        this.current = -1;
        this.unseen = 0;
        this.rest = { stdout: '', stderr: '' };
        this.flushTimer = null;
        if (!this.stream) return;

        if (supportsHighlights) {
            this.matchHighlight = new Highlight();
            this.currentHighlight = new Highlight();
            this.currentHighlight.priority = 1;
            CSS.highlights.set('log-match', this.matchHighlight);
            CSS.highlights.set('log-match-current', this.currentHighlight);
        }

        this.wrap = localStorage.getItem(WRAP_KEY) !== 'false';
        const size = Number(localStorage.getItem(SIZE_KEY));
        this.size = TEXT_SIZES.includes(size) ? size : 12;
        this.applyDisplay();

        this.scrollBtn.addEventListener('click', () => this.scrollToEnd());
        this.container.addEventListener('scroll', () => {
            if (!this.isScrolledUp()) this.setUnseen(0);
        });
        this.search.addEventListener('input', () => {
            this.query = this.search.value.trim();
            this.collectAllMatches();
        });
        this.search.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.step(event.shiftKey ? -1 : 1);
            } else if (event.key === 'Escape' && this.search.value) {
                // Clears the search instead of closing the dialog; a second Escape closes it.
                event.preventDefault();
                this.search.value = '';
                this.query = '';
                this.collectAllMatches();
            }
        });
        this.prevBtn.addEventListener('click', () => this.step(-1));
        this.nextBtn.addEventListener('click', () => this.step(1));
        this.levelGroup.addEventListener('click', (event) => {
            const button = event.target.closest('button[data-level]');
            if (!button) return;
            for (const other of this.levelGroup.querySelectorAll('button')) {
                other.setAttribute('aria-pressed', String(other === button));
            }
            this.level = button.dataset.level;
            this.applyLevel();
        });
        this.wrapBtn.addEventListener('click', () => {
            this.wrap = !this.wrap;
            localStorage.setItem(WRAP_KEY, String(this.wrap));
            this.applyDisplay();
        });
        this.smallerBtn.addEventListener('click', () => this.resize(-1));
        this.biggerBtn.addEventListener('click', () => this.resize(1));
    }

    /** Empties the view for a new container; the filters stay as the reader left them. */
    reset() {
        this.stream.textContent = '';
        this.rest = { stdout: '', stderr: '' };
        clearTimeout(this.flushTimer);
        this.collectAllMatches();
        this.setUnseen(0);
    }

    applyDisplay() {
        this.stream.dataset.wrap = String(this.wrap);
        this.stream.style.fontSize = `${this.size}px`;
        this.wrapBtn.setAttribute('aria-pressed', String(this.wrap));
        this.smallerBtn.disabled = this.size === TEXT_SIZES[0];
        this.biggerBtn.disabled = this.size === TEXT_SIZES.at(-1);
    }

    resize(direction) {
        const index = TEXT_SIZES.indexOf(this.size) + direction;
        this.size = TEXT_SIZES[Math.max(0, Math.min(TEXT_SIZES.length - 1, index))];
        localStorage.setItem(SIZE_KEY, String(this.size));
        this.applyDisplay();
    }

    isScrolledUp() {
        const c = this.container;
        return c.scrollHeight - c.clientHeight - c.scrollTop > 50;
    }

    scrollToEnd() {
        this.container.scrollTop = this.container.scrollHeight;
    }

    setUnseen(count) {
        this.unseen = count;
        this.scrollBtn.hidden = count === 0;
        this.scrollBtn.textContent = `↓ ${count} nouvelle${count > 1 ? 's' : ''} ligne${count > 1 ? 's' : ''}`;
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

    addLines(texts, type) {
        if (texts.length === 0) return;
        const following = !this.isScrolledUp();
        const lines = texts.map((text) => this.createLine(text, type));
        this.stream.append(...lines);
        while (this.stream.childElementCount > LINES_KEPT) {
            this.stream.firstElementChild.remove();
        }
        this.dropRemovedMatches();

        // Only the new lines are searched: the rest of the stream is left as it is.
        const shown = lines.filter((line) => !line.hidden);
        for (const line of shown) this.collectMatches(line);
        this.updateSearch();

        // Follow new lines unless the reader scrolled up to read older ones.
        if (following) this.scrollToEnd();
        else if (shown.length) this.setUnseen(this.unseen + shown.length);
    }

    createLine(text, type) {
        const line = document.createElement('span');
        line.className = 'log-line';
        line.dataset.type = type;
        line.dataset.level = lineLevel(text, type);
        if (type === 'stderr') line.classList.add('log-line-stderr');
        line.hidden = !levelMatches(line.dataset.level, this.level);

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

    applyLevel() {
        for (const line of this.stream.children) {
            line.hidden = !levelMatches(line.dataset.level, this.level);
        }
        if (this.query) this.collectAllMatches();
        else this.scrollToEnd();
        // Fewer lines may now fit without scrolling, and then no scroll event clears the count.
        if (!this.isScrolledUp()) this.setUnseen(0);
    }

    collectMatches(line) {
        for (const start of findMatches(line.textContent, this.query)) {
            const range = rangeAt(line, start, start + this.query.length);
            this.matches.push({ line, range });
            this.matchHighlight?.add(range);
        }
    }

    /** Searches every shown line again, then goes to the latest match. */
    collectAllMatches() {
        this.matches = [];
        this.matchHighlight?.clear();
        if (this.query) {
            for (const line of this.stream.children) {
                if (!line.hidden) this.collectMatches(line);
            }
        }
        this.current = this.matches.length - 1;
        this.showCurrent();
    }

    /** Forgets the matches of the oldest lines once they leave the stream. */
    dropRemovedMatches() {
        let removed = 0;
        while (removed < this.matches.length && !this.matches[removed].line.isConnected) removed++;
        if (removed === 0) return;
        for (const { range } of this.matches.splice(0, removed)) this.matchHighlight?.delete(range);
        this.current -= removed;
        if (this.current < 0) {
            this.current = -1;
            this.currentHighlight?.clear();
        }
    }

    step(direction) {
        const total = this.matches.length;
        if (total === 0) return;
        if (this.current === -1) this.current = direction > 0 ? 0 : total - 1;
        else this.current = (this.current + direction + total) % total;
        this.showCurrent();
    }

    showCurrent() {
        this.currentHighlight?.clear();
        this.updateSearch();
        const match = this.matches[this.current];
        if (!match) return;
        this.currentHighlight?.add(match.range);
        match.line.scrollIntoView({ block: 'center' });
        // Without wrapping, a match can sit far to the right of its line's start.
        const rect = match.range.getBoundingClientRect();
        const box = this.container.getBoundingClientRect();
        if (rect.right > box.right || rect.left < box.left) {
            this.container.scrollLeft += rect.left - box.left - box.width / 2;
        }
    }

    updateSearch() {
        const total = this.matches.length;
        this.prevBtn.disabled = total === 0;
        this.nextBtn.disabled = total === 0;
        if (!this.query) this.count.textContent = '';
        else if (total === 0) this.count.textContent = '0 / 0';
        else this.count.textContent = `${this.current === -1 ? '–' : this.current + 1} / ${total}`;
    }
}
