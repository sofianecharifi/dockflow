// A session's device in words, from its User-Agent. No DOM, so it is unit-tested.

const BROWSERS = [
    [/EdgA?\//, 'Edge'],
    [/OPR\//, 'Opera'],
    [/Firefox\//, 'Firefox'],
    [/Chrome\//, 'Chrome'],
    [/Safari\//, 'Safari'],
];
const SYSTEMS = [
    [/Android/, 'Android'],
    [/iPhone|iPad/, 'iOS'],
    [/Windows/, 'Windows'],
    [/Mac OS X/, 'macOS'],
    [/CrOS/, 'ChromeOS'],
    [/Linux/, 'Linux'],
];

/** "Chrome sur Windows", "Application Android", or the client's name for scripts and tools. */
export function describeDevice(userAgent) {
    if (!userAgent) return 'Appareil inconnu';
    // The Android app runs in a WebView, which marks itself with "; wv)".
    if (/Android/.test(userAgent) && /; wv\)/.test(userAgent)) return 'Application Android';
    const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
    const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
    if (browser && system) return `${browser} sur ${system}`;
    return browser ?? system ?? userAgent.split(/[\s/]/)[0];
}
