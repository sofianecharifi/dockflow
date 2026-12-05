const fs = require('node:fs');
const os = require('node:os');

function cpuTimes() {
    let idle = 0;
    let total = 0;
    for (const { times } of os.cpus()) {
        idle += times.idle;
        total += times.user + times.nice + times.sys + times.irq + times.idle;
    }
    return { idle, total };
}

/**
 * Returns a function giving the busy share of CPU time since its previous call. Each caller
 * keeps its own reference point: the live stats (every 2 s) and the history (every minute).
 */
function cpuMeter() {
    let previous = cpuTimes();
    return () => {
        const current = cpuTimes();
        const idle = current.idle - previous.idle;
        const total = current.total - previous.total;
        previous = current;
        return total > 0 ? Math.round(100 * (1 - idle / total)) : null;
    };
}

function percent(part, whole) {
    return whole > 0 ? Math.round((100 * part) / whole) : null;
}

function ramUsage() {
    const total = os.totalmem();
    return { used: total - os.freemem(), total };
}

/**
 * Disk usage of the filesystem DockFlow runs on. In a container that is the overlay root, which
 * lives on the disk holding Docker's data: the disk that fills up with images and logs.
 */
function diskUsage() {
    try {
        const { blocks, bfree, bavail, bsize } = fs.statfsSync('/');
        // Like df: blocks reserved for root count as neither used nor available.
        const used = (blocks - bfree) * bsize;
        return { used, total: used + bavail * bsize };
    } catch {
        return { used: 0, total: 0 };
    }
}

const liveCpu = cpuMeter();

/** Host CPU, RAM and disk usage. A metric that cannot be read is null, so the UI can show it. */
function getStats() {
    const ram = ramUsage();
    const disk = diskUsage();
    return {
        hostname: os.hostname(),
        cpu: liveCpu(),
        cpuModel: os.cpus()[0]?.model ?? 'Inconnu',
        ram: percent(ram.used, ram.total),
        usedRam: ram.used,
        totalRam: ram.total,
        disk: percent(disk.used, disk.total),
        usedDisk: disk.used,
        totalDisk: disk.total,
    };
}

module.exports = { getStats, cpuMeter, ramUsage, diskUsage, percent };
