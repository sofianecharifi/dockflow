// CPU, memory and disk of each running container, one sample a minute for 7 days, in SQLite.
const db = require('../../config/database');
const docker = require('../../lib/docker');
const containers = require('./containers.service');

const SAMPLE_INTERVAL_MS = 60_000;
const KEEP_SECONDS = 7 * 24 * 60 * 60;
// Points per chart: the samples are averaged into buckets wide enough to stay near this.
const RANGES = { '1h': 3600, '24h': 24 * 3600, '7d': KEEP_SECONDS };
const BUCKETS = { '1h': 60, '24h': 300, '7d': 1800 };

const insert = db.prepare(
    'INSERT OR REPLACE INTO container_metrics (name, ts, cpu, ram, disk) VALUES (?, ?, ?, ?, ?)',
);
const prune = db.prepare('DELETE FROM container_metrics WHERE ts < ?');

/**
 * CPU as a share of the whole machine (0–100, like the host chart), from two readings of
 * Docker's cumulative counters: null on a container's first sample.
 */
function cpuPercent(previous, current) {
    if (!previous) return null;
    const used = current.total - previous.total;
    const elapsed = current.system - previous.system;
    if (elapsed <= 0 || used < 0) return null;
    return Math.round((used / elapsed) * 1000) / 10;
}

async function sample(counters) {
    const now = Math.floor(Date.now() / 1000);
    const [list, sizes] = await Promise.all([containers.list(), containers.containerSizes()]);
    const running = list.filter((c) => c.state === 'running');
    const rows = await Promise.all(
        running.map(async (c) => {
            try {
                const stats = await docker.request(
                    'GET',
                    `/containers/${encodeURIComponent(c.id)}/stats`,
                    { query: { stream: 0, 'one-shot': 1 } },
                );
                const reading = {
                    total: stats.cpu_stats?.cpu_usage?.total_usage ?? 0,
                    system: stats.cpu_stats?.system_cpu_usage ?? 0,
                };
                const cpu = cpuPercent(counters.get(c.id), reading);
                counters.set(c.id, reading);
                return [
                    c.name,
                    now,
                    cpu,
                    docker.memoryUsed(stats.memory_stats),
                    sizes.get(c.id)?.sizeRw ?? null,
                ];
            } catch {
                return null; // Stopped between the list and the stats call.
            }
        }),
    );
    db.transaction(() => {
        for (const row of rows) if (row) insert.run(...row);
        prune.run(now - KEEP_SECONDS);
    })();
    // Containers gone since: their counters would only grow the map.
    const ids = new Set(running.map((c) => c.id));
    for (const id of counters.keys()) if (!ids.has(id)) counters.delete(id);
}

/** Starts sampling; returns a function that stops it. */
function startContainerMetrics() {
    const counters = new Map();
    let timer;
    // Chained, not setInterval: a slow Docker must not start a second sample over the first.
    const schedule = () => {
        timer = setTimeout(async () => {
            await sample(counters).catch((err) =>
                console.error('Container metrics failed:', err.message),
            );
            if (timer) schedule();
        }, SAMPLE_INTERVAL_MS).unref();
    };
    schedule();
    return () => {
        clearTimeout(timer);
        timer = null;
    };
}

/**
 * The history of every container over `range` ('1h', '24h' or '7d'), as columns on a shared
 * time axis: { interval, ts: [...], series: [{ name, cpu: [...], ram: [...], disk: [...] }] }.
 * A missing sample (container stopped) is null, so charts break the line there.
 */
function getContainerHistory(range) {
    const bucket = BUCKETS[range];
    const since = Math.floor(Date.now() / 1000) - RANGES[range];
    const rows = db
        .prepare(
            `SELECT name, ts - ts % ? AS t, AVG(cpu) AS cpu, AVG(ram) AS ram, MAX(disk) AS disk
             FROM container_metrics WHERE ts >= ? GROUP BY name, t HAVING t >= ? ORDER BY t`,
        )
        // The bucket holding `since` starts before it: left out, or it would draw off the chart.
        .all(bucket, since, since);
    const ts = [...new Set(rows.map((r) => r.t))].sort((a, b) => a - b);
    const index = new Map(ts.map((t, i) => [t, i]));
    const byName = new Map();
    for (const row of rows) {
        if (!byName.has(row.name)) {
            const empty = () => Array(ts.length).fill(null);
            byName.set(row.name, { name: row.name, cpu: empty(), ram: empty(), disk: empty() });
        }
        const series = byName.get(row.name);
        const i = index.get(row.t);
        series.cpu[i] = row.cpu === null ? null : Math.round(row.cpu * 10) / 10;
        series.ram[i] = row.ram === null ? null : Math.round(row.ram);
        series.disk[i] = row.disk;
    }
    return {
        interval: bucket,
        ts,
        series: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
}

module.exports = { RANGES, startContainerMetrics, getContainerHistory, cpuPercent };
