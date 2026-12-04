const os = require('node:os');
const { createOSUtils } = require('node-os-utils');
const docker = require('../../config/docker');

const osUtils = createOSUtils({ cpu: { samplingInterval: 200, cacheTTL: 200 } });

/** Metrics that cannot be read are null, so the UI shows "unavailable" rather than 0 %. */
async function getStats() {
    const stats = {
        cpu: null,
        cpuModel: os.cpus()[0]?.model ?? 'Inconnu',
        ram: null,
        totalRam: null,
    };

    const cpu = await osUtils.cpu.usage();
    if (cpu?.success) {
        stats.cpu = Math.round(cpu.data);
    }

    const memory = await osUtils.memory.info();
    if (memory?.success && memory.data) {
        stats.ram = Math.round(memory.data.usagePercentage || 0);
    }

    try {
        stats.totalRam = (await docker.info()).MemTotal;
    } catch (err) {
        console.error('Cannot read total RAM from Docker:', err.message);
    }

    return stats;
}

module.exports = { getStats };
