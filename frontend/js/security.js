// Whether a DockFlow address sends passwords and sessions in clear. No DOM: unit-tested.

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/;

/** True for an http:// address that leaves this machine (loopback traffic never does). */
export function isInsecureAddress(address) {
    let url;
    try {
        url = new URL(address);
    } catch {
        return false;
    }
    return url.protocol === 'http:' && !LOOPBACK.test(url.hostname);
}
