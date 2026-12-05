import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activityDescription } from '../js/activity.js';
import { containerMatches, groupByProject, isFailing, matchesQuickFilter } from '../js/containers.js';
import { formatAge, formatDay } from '../js/format.js';
import { findMatches, levelMatches, lineLevel, splitLines } from '../js/logs.js';
import { formatSpan, historyWindow, sparkPaths } from '../js/sparkline.js';

const web = { name: 'shop-web-1', image: 'nginx:1.27', project: 'shop', state: 'running' };
const db = { name: 'shop-db-1', image: 'postgres:17', project: 'shop', state: 'exited' };
const lone = { name: 'portainer', image: 'portainer/portainer-ce', project: null, state: 'running' };
const blog = { name: 'blog-1', image: 'ghost:5', project: 'blog', state: 'running' };

test('the search matches the name, the image and the Compose project', () => {
    assert.ok(containerMatches(web, 'WEB'));
    assert.ok(containerMatches(db, 'postgres'));
    assert.ok(containerMatches(db, 'shop'));
    assert.ok(containerMatches(lone, '  '));
    assert.ok(!containerMatches(lone, 'shop'));
});

test('containers are grouped by project, running first, loose containers last', () => {
    const groups = groupByProject([lone, db, blog, web]);
    assert.deepEqual(
        groups.map((g) => [g.project, g.containers.map((c) => c.name)]),
        [
            ['blog', ['blog-1']],
            ['shop', ['shop-web-1', 'shop-db-1']],
            [null, ['portainer']],
        ],
    );
});

test('favourites form a first group, and the sort applies inside each group', () => {
    const big = { ...web, name: 'shop-big', ramUsage: 900 };
    const small = { ...web, name: 'shop-a', ramUsage: 100 };
    const groups = groupByProject([lone, db, blog, big, small], {
        favorites: new Set(['portainer', 'blog-1']),
        sort: 'ram',
    });
    assert.deepEqual(
        groups.map((g) => [g.project, g.containers.map((c) => c.name)]),
        [
            ['Favoris', ['blog-1', 'portainer']],
            ['shop', ['shop-big', 'shop-a', 'shop-db-1']],
        ],
    );
    assert.deepEqual(
        groupByProject([web, db, small], { sort: 'name' })[0].containers.map((c) => c.name),
        ['shop-a', 'shop-db-1', 'shop-web-1'],
    );
});

test('quick filters: running, stopped, update available, unhealthy', () => {
    const sick = { ...web, status: 'Up 3 hours (unhealthy)' };
    const fine = { ...web, status: 'Up 3 hours (healthy)', updateAvailable: true };
    assert.ok(matchesQuickFilter(db, 'all'));
    assert.ok(matchesQuickFilter(web, 'running') && !matchesQuickFilter(db, 'running'));
    assert.ok(matchesQuickFilter(db, 'stopped') && !matchesQuickFilter(web, 'stopped'));
    assert.ok(matchesQuickFilter(fine, 'update') && !matchesQuickFilter(sick, 'update'));
    assert.ok(matchesQuickFilter(sick, 'unhealthy') && !matchesQuickFilter(fine, 'unhealthy'));
});

test('log chunks are split into lines, keeping an unfinished one for later', () => {
    assert.deepEqual(splitLines('a\r\nb\nhalf'), { lines: ['a', 'b'], rest: 'half' });
    assert.deepEqual(splitLines('done\n'), { lines: ['done'], rest: '' });
});

test('log levels: the first marker wins, stderr counts as an error', () => {
    assert.equal(lineLevel('anything', 'stderr'), 'error');
    assert.equal(lineLevel('2026-12-05 ERROR db down', 'stdout'), 'error');
    assert.equal(lineLevel('{"level":"error","msg":"x"}', 'stdout'), 'error');
    assert.equal(lineLevel('panic: runtime error', 'stdout'), 'error');
    assert.equal(lineLevel('Traceback (most recent call last)', 'stdout'), 'error');
    assert.equal(lineLevel('[warning] disk at 91%', 'stdout'), 'warn');
    assert.equal(lineLevel('WARN retry after error', 'stdout'), 'warn');
    assert.equal(lineLevel('WARN slow 5', 'stderr'), 'warn');
    assert.equal(lineLevel('INFO terror movie, warnings: 0', 'stdout'), '');
    assert.ok(levelMatches('', 'all'));
    assert.ok(levelMatches('warn', 'warn'));
    assert.ok(!levelMatches('error', 'warn'));
});

test('log search finds every occurrence, case-insensitively', () => {
    assert.deepEqual(findMatches('Api GET /api/x', 'API'), [0, 9]);
    assert.deepEqual(findMatches('aaaa', 'aa'), [0, 2]);
    assert.deepEqual(findMatches('abc', ''), []);
});

test('journal entries read as a sentence, removals in red', () => {
    assert.deepEqual(activityDescription({ action: 'container.stop', target: 'web' }), {
        verb: 'a arrêté',
        target: 'web',
        tone: 'idle',
    });
    assert.equal(activityDescription({ action: 'volume.remove', target: 'data' }).tone, 'fail');
    assert.equal(activityDescription({ action: 'unknown', target: '' }).verb, 'unknown');
});

test('days and ages are written for a person', () => {
    const now = new Date(2026, 11, 5, 15).getTime();
    assert.equal(formatDay(now - 3_600_000, now), 'Aujourd’hui');
    assert.equal(formatDay(now - 86_400_000, now), 'Hier');
    assert.equal(formatDay(new Date(2026, 11, 3, 9).getTime(), now), 'Jeudi 3 décembre');
    assert.equal(formatAge(now - 2 * 86_400_000, now), 'il y a 2 jours');
    assert.equal(formatAge(now - 90 * 86_400_000, now), 'il y a 3 mois');
    assert.equal(formatAge(now - 800 * 86_400_000, now), 'il y a 2 ans');
});

test('sparklines break on missing samples and on gaps in time', () => {
    const { line } = sparkPaths([
        [0, 0],
        [0.25, 100],
        [0.5, null],
        [0.75, 50],
        [1, 50],
    ]);
    assert.equal(line, 'M0.0,39.0L30.0,1.0M90.0,20.0L120.0,20.0');
    const gap = sparkPaths(
        [
            [0, 10],
            [0.1, 10],
            [0.9, 10],
        ],
        0.2,
    );
    assert.equal(gap.line.split('M').length - 1, 2);
});

test('the day chart spans the recorded history when it is shorter than 24 hours', () => {
    const now = 100_000;
    // 90 minutes recorded: the chart covers those 90 minutes, not 24 hours.
    assert.deepEqual(historyWindow([now - 5400, now - 60], now), {
        start: now - 5400,
        span: 5400,
        complete: false,
    });
    // A few minutes are shown on a 30-minute axis rather than stretched across the chart.
    assert.equal(historyWindow([now - 120], now).span, 1800);
    // A full day keeps the 24-hour axis.
    assert.deepEqual(historyWindow([now - 86_400], now), {
        start: now - 86_400,
        span: 86_400,
        complete: true,
    });
    assert.equal(historyWindow([], now).span, 1800);
});

test('formatSpan says how much history is shown', () => {
    assert.equal(formatSpan(45 * 60), '45 min');
    assert.equal(formatSpan(3 * 3600), '3 h');
    assert.equal(formatSpan(3 * 3600 + 5 * 60), '3 h 05');
});

test('ports read as published → internal, and link only when reachable', async () => {
    const { portHref, portLabel } = await import('../js/containers.js');
    assert.equal(portLabel({ public: 8080, private: 80, type: 'tcp' }), '8080 → 80');
    assert.equal(portLabel({ public: null, private: 5432, type: 'tcp' }), '5432');
    assert.equal(portLabel({ public: 53, private: 53, type: 'udp' }), '53 → 53/udp');
    assert.equal(portHref({ public: 8080, private: 80, type: 'tcp' }, 'nas.local'), 'http://nas.local:8080/');
    assert.equal(portHref({ public: 443, private: 443, type: 'tcp' }, '10.0.0.2'), 'https://10.0.0.2:443/');
    assert.equal(portHref({ public: 8080, private: 80, type: 'tcp' }, '::1'), 'http://[::1]:8080/');
    assert.equal(portHref({ public: null, private: 80, type: 'tcp' }, 'nas.local'), null);
    assert.equal(portHref({ public: 53, private: 53, type: 'udp' }, 'nas.local'), null);
});

test('the palette ranks name prefixes first and ignores accents', async () => {
    const { rankItems } = await import('../js/search.js');
    const items = [{ label: 'web-front' }, { label: 'api' , search: 'web' }, { label: 'Arrêtés' }];
    assert.deepEqual(rankItems(items, 'web').map((i) => i.label), ['web-front', 'api']);
    assert.deepEqual(rankItems(items, 'arrete').map((i) => i.label), ['Arrêtés']);
});

test('resources charts: round axis tops, clock-aligned ticks, nearest sample, broken lines', async () => {
    const { linePath, nearestIndex, niceCeil, timeTicks } = await import('../js/metrics-chart.js');
    assert.equal(niceCeil(0), 1);
    assert.equal(niceCeil(3.2), 5);
    assert.equal(niceCeil(18), 20);
    assert.equal(niceCeil(2.5e9), 2.5e9);
    assert.equal(niceCeil(260e6), 500e6);

    const hour = timeTicks(1000 * 900 + 60, 1000 * 900 + 3660);
    assert.equal(hour.length, 4);
    assert.ok(hour.every((t) => t % 900 === 0));

    assert.equal(nearestIndex([], 5), -1);
    assert.equal(nearestIndex([0, 60, 120], 80), 1);
    assert.equal(nearestIndex([0, 60, 120], 100), 2);
    assert.equal(nearestIndex([0, 60, 120], 500), 2);

    const x = (i) => i * 10;
    const y = (v) => v;
    assert.equal(linePath([0, 60, 120], [1, 2, 3], x, y, 120), 'M0.0,1.0L10.0,2.0L20.0,3.0');
    assert.equal(linePath([0, 60, 120], [1, null, 3], x, y, 120), 'M0.0,1.0h1.5M20.0,3.0h1.5');
    assert.equal(linePath([0, 60, 600, 660], [1, 2, 3, 4], x, y, 120), 'M0.0,1.0L10.0,2.0M20.0,3.0L30.0,4.0');
});

test('failing containers: error exits, dead, restart loops and unhealthy ones', () => {
    const failing = (state, status) => isFailing({ state, status });
    assert.ok(failing('exited', 'Exited (3) 2 minutes ago'));
    assert.ok(failing('dead', ''));
    assert.ok(failing('restarting', 'Restarting (1) 5 seconds ago'));
    assert.ok(failing('running', 'Up 3 hours (unhealthy)'));
    assert.ok(!failing('running', 'Up 3 hours (healthy)'));
    assert.ok(!failing('running', 'Up 10 seconds (health: starting)'));
    assert.ok(!failing('exited', 'Exited (0) 1 hour ago'));
    assert.ok(!failing('exited', 'Exited (137) 1 hour ago'));
    assert.ok(!failing('paused', 'Up 2 hours (Paused)'));
    assert.ok(!failing('created', 'Created'));
});
