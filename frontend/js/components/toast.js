// Short status messages at the bottom of the screen. `info` shows a spinner and stays until
// updated; success and error messages leave on their own.

const SPINNER =
    '<svg class="h-3.5 w-3.5 shrink-0 animate-spin text-muted" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".25" stroke-width="3"/><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';

function render(toast, message, type) {
    toast.replaceChildren();
    if (type === 'info') {
        toast.insertAdjacentHTML('afterbegin', SPINNER);
    } else {
        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.dataset.tone = type === 'error' ? 'fail' : 'run';
        toast.append(dot);
    }
    const text = document.createElement('span');
    text.textContent = message;
    toast.append(text);
    toast.classList.toggle('text-fail', type === 'error');
}

export function showToast(message, type = 'success', duration = 4000) {
    const container = document.getElementById('toast-container');
    if (!container) return null;

    const toast = document.createElement('div');
    toast.className =
        'toast pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-md border border-line-strong bg-panel px-3.5 py-2.5 text-sm shadow-lg shadow-black/40';
    render(toast, message, type);
    container.append(toast);

    let timeoutId;
    const close = () => {
        toast.setAttribute('data-closing', '');
        toast.addEventListener('animationend', () => toast.remove(), { once: true });
        setTimeout(() => toast.remove(), 250);
    };
    const schedule = (ms) => {
        clearTimeout(timeoutId);
        if (ms > 0) timeoutId = setTimeout(close, ms);
    };
    schedule(duration);

    return {
        close,
        update(newMessage, newType, newDuration = 4000) {
            render(toast, newMessage, newType);
            schedule(newDuration);
        },
    };
}
