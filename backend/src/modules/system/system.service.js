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

// CPU usage is the busy share of CPU time since the previous call (the stats loop interval).
let previousCpu = cpuTimes();

function cpuUsage() {
    const current = cpuTimes();
    const idle = current.idle - previousCpu.idle;
    const total = current.total - previousCpu.total;
    previousCpu = current;
    return total > 0 ? Math.round(100 * (1 - idle / total)) : null;
}

/** Host CPU and RAM usage. A metric that cannot be read is null, so the UI can show it. */
function getStats() {
    const totalRam = os.totalmem();
    const usedRam = totalRam - os.freemem();
    return {
        hostname: os.hostname(),
        cpu: cpuUsage(),
        cpuModel: os.cpus()[0]?.model ?? 'Inconnu',
        ram: totalRam > 0 ? Math.round((100 * usedRam) / totalRam) : null,
        usedRam,
        totalRam,
    };
}

module.exports = { getStats };
