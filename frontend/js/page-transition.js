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
