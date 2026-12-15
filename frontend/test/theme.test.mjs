import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../js/theme.js', import.meta.url), 'utf8');

/** Runs theme.js against a fake page; returns what it set and a way to fire events. */
function load(stored, systemDark, globals = {}) {
    const storage = new Map(Object.entries(stored));
    const listeners = {};
    const classes = new Set();
    const root = {
        dataset: {},
        classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    };
    const meta = { setAttribute: (_, value) => (meta.content = value) };
    const media = { matches: systemDark, addEventListener: (_, f) => (listeners.media = f) };
    vm.runInNewContext(source, {
        localStorage: {
            getItem: (k) => storage.get(k) ?? null,
            setItem: (k, v) => storage.set(k, String(v)),
        },
        matchMedia: () => media,
        addEventListener: (type, f) => (listeners[type] = f),
        getComputedStyle: () => ({ getPropertyValue: () => ' #0f172a' }),
        document: { documentElement: root, querySelector: () => meta },
        ...globals,
    });
    return { storage, root, classes, meta, media, listeners };
}

test('a first visit follows the system', () => {
    const page = load({}, false);
    assert.equal(page.storage.get('theme'), 'system');
    assert.equal(page.root.dataset.theme, 'light');
    assert.equal(page.meta.content, '#0f172a');
});

test('whoever touched "Fond noir" before keeps a dark interface', () => {
    for (const black of ['true', 'false']) {
        const page = load({ absolute_dark_mode: black }, false);
        assert.equal(page.storage.get('theme'), 'dark');
        assert.equal(page.root.dataset.theme, 'dark');
        assert.equal(page.classes.has('absolute-dark'), black === 'true');
    }
});

test('black only applies in the dark theme', () => {
    const page = load({ theme: 'light', absolute_dark_mode: 'true' }, true);
    assert.equal(page.root.dataset.theme, 'light');
    assert.ok(!page.classes.has('absolute-dark'));
});

test('the system theme follows its changes, and the setting applies again on themechange', () => {
    const page = load({ theme: 'system' }, false);
    page.media.matches = true;
    page.listeners.media();
    assert.equal(page.root.dataset.theme, 'dark');
    page.storage.set('theme', 'light');
    page.listeners.themechange();
    assert.equal(page.root.dataset.theme, 'light');
});

/** The Android app's Capacitor, recording the system bar styles asked for. */
function android(chrome) {
    const styles = [];
    return {
        styles,
        globals: {
            navigator: { userAgent: `Mozilla/5.0 (Linux; Android 15; wv) Chrome/${chrome}.0.0.0` },
            Capacitor: {
                isNativePlatform: () => true,
                Plugins: { SystemBars: { setStyle: async ({ style }) => styles.push(style) } },
            },
        },
    };
}

test('in the Android app the system bar icons follow the theme', () => {
    const app = android(142);
    const page = load({ theme: 'light' }, true, app.globals);
    page.storage.set('theme', 'dark');
    page.listeners.themechange();
    assert.deepEqual(app.styles, ['LIGHT', 'DARK']);
});

test('before WebView 140 the system bars keep following the device', () => {
    const app = android(139);
    load({ theme: 'dark' }, false, app.globals);
    assert.deepEqual(app.styles, []);
});
