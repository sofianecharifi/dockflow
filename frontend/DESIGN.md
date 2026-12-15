# DockFlow interface

A dashboard for one Docker host, used daily, often for a few seconds at a time: check that
everything runs, restart one thing, read a log. The interface stays quiet and dense; motion only
explains what changed. This file is the reference for any new screen.

## Colour

Slate-navy ink, one blue for actions and focus, green for "running". Red is for real failures and
destructive actions only; a container stopped on purpose is grey, not red.

| Token          | Dark      | Light     | Use                                            |
| -------------- | --------- | --------- | ---------------------------------------------- |
| `ink`          | `#0f172a` | `#ffffff` | Page background                                |
| `sunken`       | `#0b1220` | `#eef2f6` | Inputs, log wells                              |
| `panel`        | `#151f32` | `#f5f7fa` | Host band, table headers, drawers, dialogs     |
| `raised`       | `#1e293b` | `#e6ebf1` | Hover, selected segment                        |
| `line`         | `#223049` | `#e2e8f0` | Hairlines between rows                         |
| `line-strong`  | `#334155` | `#cbd5e1` | Control borders                                |
| `fg`           | `#e2e8f0` | `#0f172a` | Text, three levels only…                       |
| `muted`        | `#94a3b8` | `#475569` | …secondary text                                |
| `faint`        | `#64748b` | `#5b6b80` | …labels, hints                                 |
| `accent`       | `#3b82f6` | `#2563eb` | Primary buttons, focus ring, current page      |
| `accent-text`  | `#93c5fd` | `#1d4ed8` | Accent used as text                            |
| `run`          | `#34d399` | `#047857` | Running                                        |
| `warn`         | `#fbbf24` | `#8f5704` | Restarting, paused, high usage                 |
| `fail`         | `#f87171` | `#b91c1c` | Exited with an error                           |

Themes: the Compte page offers Système (the default: follows the device), Clair and Sombre.
`js/theme.js`, a classic script in every page's `<head>`, sets `data-theme` on `<html>` before
the first paint, plus `color-scheme` and the `theme-color` meta. A theme only overrides the
tokens: components never test the theme, and new colours go in as tokens. In the light theme
every text token keeps at least 4.5:1 on all four surfaces. The terminal stays dark in both
themes, like a terminal.

In the Android app the page runs under the status and navigation bars (`viewport-fit=cover`, the
header and the tab bar pad themselves with `env(safe-area-inset-*)`), so the bars take the page
background; `theme.js` sets their icons light or dark with the theme.

The "Fond noir" setting swaps the four surfaces for true black in the dark theme only; nothing
else changes.

## Type

IBM Plex Sans for the interface and IBM Plex Mono for what is typed or read by machines (image
names, ids, ports, logs). Both are self-hosted (`fonts/`, SIL Open Font License), so the app looks
the same offline and in the Android app.

Scale: 12 · 13 · 14 (body) · 16 · 20 (page title) · 28 (host figures on the login screen only).
Weights 400, 500, 600. Numbers that change live use tabular figures (`.num`). No uppercase labels.

## Layout

- Desktop: header with the four sections, the command palette trigger (`Ctrl K`) and the account.
- Phone and Android app: a slim top bar and a bottom tab bar for the four sections, so the thumb
  reaches them; the palette is the search icon.
- Containers are rows, not cards: name and image, state, ports, memory, disk, actions. A row opens
  the container's panel (side drawer on desktop, bottom sheet on a phone) with everything Docker
  knows about it that a person needs: ports, networks, mounts, variable names, restart policy.

## Charts

The Ressources page overlays up to eight containers per chart, one chart per measure (CPU,
memory, disk) on a shared time axis: never two scales on one chart. Series colours, in picking
order, checked for colour-blind separation on the ink surface (`--color-series-1…8`):
`#338ced #e76624 #00a888 #d28e05 #e24d8b #0aac23 #9887ef #eb6263`. On the light theme the 4th
and 7th are darkened to `#b07804` and `#8a78e8` so every line keeps 3:1 against white. A container keeps its colour
while selected. Hovering one chart shows the crosshair on all three and every value at that
minute; the table under the charts gives the same figures without hovering.

With a mouse or a pen, dragging sideways on a chart draws a translucent accent band on all three;
on release they all zoom to that span, the y axes fitting what is visible. "Réinitialiser le zoom"
(or a double-click on a chart) returns to the whole range; a refresh or a range change keeps the
zoom while it lies inside the new data. On touch, a sideways drag reads values and a tap pins the
tooltip until a tap elsewhere, so there is no drag zoom. "Exporter" saves what is on screen (the
selected containers over the zoomed span) as a CSV table or as a PNG of the three charts on the
page background, with a title and a colour legend. In the Android app, whose WebView cannot save
downloads, every export (and the logs download) opens the share sheet instead (`js/download.js`).

## Motion

Tokens: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, durations 120 ms (hover, press), 200 ms
(menus, dialogs, toasts), 320 ms (drawers, page change).

Motion answers an action and shows what changed:

- dialogs and menus grow from where they were opened, and shrink back on close;
- the drawer slides in from the edge it belongs to;
- the selected segment of a switch slides to its new place;
- a container being started or stopped pulses its state dot instead of greying the row;
- rows that leave the list collapse; filtered rows move with a view transition;
- moving between pages: the old page fades out, the new one rises into place under a header that
  stays put, and the current-section marker slides to its new place;
- the first list after the skeleton settles in row by row; the panel's details replace their
  skeleton block by block; a container that changed state fades in its new actions.

On touch screens, gestures follow the finger and settle with the same curve:

- pulling a page down from its top brings a round indicator down with resistance; past the
  threshold it turns blue, and on release it spins while the page reloads its data (never from a
  dialog or a panel that scrolls on its own);
- swiping a container row left slides it over Redémarrer and Arrêter (Démarrer when stopped),
  for accounts that may act; a flick or half the way opens it, one row at a time, and any tap
  elsewhere closes it. The same actions stay in the row's menu and the panel.

Live host figures slide from one value to the next (450 ms), and the live history lines glide
left by one sample over the 2 s between pushes, so the band moves continuously instead of
jumping. Per-container figures in the list just change: dozens of rows moving every 2 s would be
noise.

One orchestrated moment, once per session: when the dashboard first loads, the host figures
count up, the history lines draw from left to right, and the state dots of running containers
light up from top to bottom, like a rack powering on. Under a second, never blocks input, and
skipped entirely with `prefers-reduced-motion`.

## Words

French, plain verbs, sentence case. A button says what happens ("Arrêter", not "Valider"), and the
toast that follows reuses the verb ("« web » est arrêté."). An empty or failed screen says what
happened and what to do next.
