// Page changes cross-fade with a cross-document view transition (@view-transition in the CSS).
// The browser may skip one, for instance when the new page is still loading its scripts: the
// page then simply appears, and the skipped transition must not surface as an error.
// A classic script in <head>, so the listener exists before the page is revealed.
for (const type of ['pageswap', 'pagereveal']) {
    window.addEventListener(type, (event) => {
        event.viewTransition?.ready.catch(() => {});
        event.viewTransition?.finished.catch(() => {});
    });
}

// Android's back button closes what is open (a menu, then the top dialog) before leaving the
// page; on the first page it leaves the app. Capacitor's default would go back a page at once.
if (globalThis.Capacitor?.isNativePlatform?.()) {
    const { App } = globalThis.Capacitor.Plugins;
    App?.addListener('backButton', ({ canGoBack }) => {
        if (document.querySelector('.menu:not([data-closing])')) {
            // menu.js closes its menu on Escape.
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        } else if (document.querySelector('dialog[open]')) {
            [...document.querySelectorAll('dialog[open]')].at(-1).close();
        } else if (canGoBack) {
            history.back();
        } else {
            App.exitApp();
        }
    });
}
