// The browser tab tells, from another tab, that containers are failing: a count in the title
// and a red dot on the icon. The web front end has no favicon of its own, so the icon only
// exists while something fails; removing it gives the browser's default back.

const ALERT_ICON = `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -2.5 25 25"><path fill="#3b82f6" d="M2.5 20A2.5 2.5 0 0 1 0 17.5v-15A2.5 2.5 0 0 1 2.5 0h20A2.5 2.5 0 0 1 25 2.5v15a2.5 2.5 0 0 1-2.5 2.5h-20Zm0-2.5h20V5h-20v12.5Zm4.375-1.25-1.75-1.75 3.22-3.25-3.25-3.25 1.78-1.75 5 5-5 5Zm5.625 0v-2.5H20v2.5h-7.5Z"/><circle cx="19.5" cy="4" r="5.5" fill="#f87171" stroke="#0f172a" stroke-width="2"/></svg>',
)}`;
const BASE_TITLE = document.title;
let shown = 0;

export function showFailingCount(count) {
    if (count === shown) return;
    shown = count;
    document.title = count ? `(${count} ⚠) ${BASE_TITLE}` : BASE_TITLE;
    document.getElementById('alert-icon')?.remove();
    if (!count) return;
    const icon = document.createElement('link');
    icon.id = 'alert-icon';
    icon.rel = 'icon';
    icon.href = ALERT_ICON;
    document.head.append(icon);
}
