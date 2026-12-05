// Shell in a container, in a dialog. xterm.js (340 KB) is only downloaded the first time a
// terminal opens, so the dashboard does not pay for it.
//
// Opening one asks for the password again (the server checks it): a session left open on
// someone else's screen is not enough to get a root shell. The confirmation is kept in memory
// only, for as long as the server says it is valid (10 minutes).
import { apiJson } from '../../api/api.js';

const THEME = {
    background: '#0f172a',
    foreground: '#e2e8f0',
    cursor: '#93c5fd',
    selectionBackground: '#3b82f666',
    black: '#1e293b',
    brightBlack: '#64748b',
    red: '#f87171',
    green: '#34d399',
    yellow: '#fbbf24',
    blue: '#60a5fa',
    magenta: '#c084fc',
    cyan: '#22d3ee',
    white: '#e2e8f0',
};

let xtermModules = null;
function loadXterm() {
    xtermModules ??= Promise.all([
        import('../../vendor/xterm.mjs'),
        import('../../vendor/addon-fit.mjs'),
    ]);
    return xtermModules;
}

export class TerminalDialog {
    constructor(getSocket) {
        this.getSocket = getSocket;
        this.dialog = document.getElementById('terminal-modal');
        this.screen = document.getElementById('terminal-screen');
        this.reopenBtn = document.getElementById('terminal-reopen-btn');
        this.unlockForm = document.getElementById('terminal-unlock');
        this.elevation = null;
        this.terminal = null;
        this.fit = null;
        this.container = null;
        this.socket = null;
        if (!this.dialog) return;

        document
            .getElementById('close-terminal-btn')
            .addEventListener('click', () => this.dialog.close());
        this.dialog.addEventListener('close', () => this.disconnect());
        // Escape belongs to the shell (vim, less): the dialog closes with its button only.
        this.dialog.addEventListener('cancel', (event) => event.preventDefault());
        this.reopenBtn.addEventListener('click', () => this.launch());
        this.unlockForm.addEventListener('submit', (event) => {
            event.preventDefault();
            this.unlock();
        });
        this.resizeObserver = new ResizeObserver(() => this.resize());
    }

    get isOpen() {
        return this.dialog?.open ?? false;
    }

    hasElevation() {
        // A margin of 30 s: a confirmation about to expire would fail on the server.
        return this.elevation !== null && this.elevation.expiresAt - Date.now() > 30_000;
    }

    open(id, name) {
        if (!this.dialog) return;
        this.container = { id, name };
        document.getElementById('terminal-title').textContent = `Terminal de ${name}`;
        this.dialog.showModal();
        if (this.hasElevation()) {
            this.launch();
        } else {
            this.showUnlock();
        }
    }

    showUnlock(message = '') {
        this.disconnect();
        this.elevation = null;
        this.screen.hidden = true;
        this.reopenBtn.hidden = true;
        this.unlockForm.hidden = false;
        this.unlockForm.reset();
        const error = document.getElementById('terminal-unlock-error');
        error.textContent = message;
        error.hidden = !message;
        document.getElementById('terminal-password').focus();
    }

    async unlock() {
        const button = this.unlockForm.querySelector('button[type=submit]');
        const error = document.getElementById('terminal-unlock-error');
        button.disabled = true;
        error.hidden = true;
        try {
            const { token, expiresIn } = await apiJson('/api/auth/elevate', {
                method: 'POST',
                body: { password: document.getElementById('terminal-password').value },
            });
            this.elevation = { token, expiresAt: Date.now() + expiresIn * 1000 };
            this.unlockForm.reset();
            this.launch();
        } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
        } finally {
            button.disabled = false;
        }
    }

    async launch() {
        if (!this.hasElevation()) {
            this.showUnlock();
            return;
        }
        this.unlockForm.hidden = true;
        this.screen.hidden = false;

        if (!this.terminal) {
            this.screen.textContent = 'Chargement du terminal…';
            const [{ Terminal }, { FitAddon }] = await loadXterm();
            this.screen.textContent = '';
            this.terminal = new Terminal({
                theme: THEME,
                fontFamily: 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace',
                fontSize: 13,
                cursorBlink: true,
                scrollback: 5000,
            });
            this.fit = new FitAddon();
            this.terminal.loadAddon(this.fit);
            this.terminal.open(this.screen);
            this.terminal.onData((data) => this.socket?.emit('terminal-input', data));
            this.terminal.onResize(({ cols, rows }) =>
                this.socket?.emit('terminal-resize', { cols, rows }),
            );
            this.resizeObserver.observe(this.screen);
        }
        this.start();
    }

    start() {
        const socket = this.getSocket();
        if (!socket || !this.container) return;
        this.disconnect();
        this.socket = socket;
        this.reopenBtn.hidden = true;
        this.terminal.reset();
        this.fit.fit();

        this.onOutput = (text) => this.terminal.write(text);
        this.onExit = ({ code, message } = {}) => {
            if (code === 'elevation-required') {
                this.showUnlock('La confirmation a expiré : retapez votre mot de passe.');
                return;
            }
            this.terminal.write(`\r\n\x1b[90m${message ?? 'Session terminée.'}\x1b[0m\r\n`);
            this.reopenBtn.hidden = false;
            this.detach();
        };
        socket.on('terminal-output', this.onOutput);
        socket.on('terminal-exit', this.onExit);
        socket.emit('terminal-open', {
            id: this.container.id,
            cols: this.terminal.cols,
            rows: this.terminal.rows,
            elevation: this.elevation.token,
        });
        this.terminal.focus();
    }

    resize() {
        if (this.isOpen && this.fit) this.fit.fit();
    }

    detach() {
        this.socket?.off('terminal-output', this.onOutput);
        this.socket?.off('terminal-exit', this.onExit);
        this.socket = null;
    }

    disconnect() {
        this.socket?.emit('terminal-close');
        this.detach();
    }
}
