// The theme chosen on this device, applied before the first paint: a classic script in <head>,
// placed after the stylesheet (to read --color-ink) and the theme-color meta. A page that
// changes the setting dispatches "themechange" on window to apply it again.
{
    const prefersDark = matchMedia('(prefers-color-scheme: dark)');

    // Before the light theme, "Fond noir" was the only setting: whoever touched it keeps a dark UI.
    if (localStorage.getItem('theme') === null) {
        const touched = localStorage.getItem('absolute_dark_mode') !== null;
        localStorage.setItem('theme', touched ? 'dark' : 'system');
    }

    const apply = () => {
        const choice = localStorage.getItem('theme');
        const system = prefersDark.matches ? 'dark' : 'light';
        const theme = choice === 'light' || choice === 'dark' ? choice : system;
        const root = document.documentElement;
        root.dataset.theme = theme;
        root.classList.toggle(
            'absolute-dark',
            theme === 'dark' && localStorage.getItem('absolute_dark_mode') === 'true',
        );
        // Browser UI and the Android status bar take the page background.
        document
            .querySelector('meta[name="theme-color"]')
            ?.setAttribute(
                'content',
                getComputedStyle(root).getPropertyValue('--color-ink').trim(),
            );
        // The Android app draws the page under the system bars (viewport-fit=cover), so only
        // their icons need the theme. Before WebView 140 Capacitor keeps the page between the
        // bars, on a background that follows the device: the icons then follow it too.
        const capacitor = globalThis.Capacitor;
        const webView = Number(/Chrome\/(\d+)/.exec(globalThis.navigator?.userAgent)?.[1]);
        if (capacitor?.isNativePlatform?.() && webView >= 140) {
            capacitor.Plugins.SystemBars?.setStyle({
                style: theme === 'dark' ? 'DARK' : 'LIGHT',
            }).catch(() => {});
        }
    };

    apply();
    prefersDark.addEventListener('change', apply);
    addEventListener('themechange', apply);
}
