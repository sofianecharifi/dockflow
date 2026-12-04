/** Wires a "Afficher / Masquer" button to a password field. */
export function bindPasswordToggle(inputId, buttonId) {
    const input = document.getElementById(inputId);
    const button = document.getElementById(buttonId);
    if (!input || !button) return;
    button.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        button.textContent = show ? 'Masquer' : 'Afficher';
        button.setAttribute('aria-pressed', String(show));
        input.focus();
    });
}
