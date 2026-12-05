// Twenty-four hours of host usage, one sample a minute, in SQLite so a restart keeps it.
const db = require('../../config/database');
const { cpuMeter, ramUsage, diskUsage, percent } = require('./system.service');

const SAMPLE_INTERVAL_MS = 60_000;
const KEEP_SECONDS = 24 * 60 * 60;

const insert = db.prepare(
    'INSERT OR REPLACE INTO host_metrics (ts, cpu, ram, disk) VALUES (?, ?, ?, ?)',
);
const prune = db.prepare('DELETE FROM host_metrics WHERE ts < ?');
const select = db.prepare('SELECT ts, cpu, ram, disk FROM host_metrics WHERE ts >= ? ORDER BY ts');

/** Starts sampling. The CPU value is the average over the minute, not an instant. */
function startHistory() {
    const cpu = cpuMeter();
    const sample = () => {
        const now = Math.floor(Date.now() / 1000);
        const ram = ramUsage();
        const disk = diskUsage();
        insert.run(now, cpu(), percent(ram.used, ram.total), percent(disk.used, disk.total));
        prune.run(now - KEEP_SECONDS);
    };
    const timer = setInterval(sample, SAMPLE_INTERVAL_MS).unref();
    return () => clearInterval(timer);
}

/** Samples of the last 24 hours as columns: { ts: [...], cpu: [...], ram: [...], disk: [...] }. */
function getHistory() {
    const rows = select.all(Math.floor(Date.now() / 1000) - KEEP_SECONDS);
    return {
        interval: SAMPLE_INTERVAL_MS / 1000,
        ts: rows.map((r) => r.ts),
        cpu: rows.map((r) => r.cpu),
        ram: rows.map((r) => r.ram),
        disk: rows.map((r) => r.disk),
    };
}

module.exports = { startHistory, getHistory };
