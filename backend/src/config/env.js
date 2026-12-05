const path = require('node:path');

function list(value) {
    return (value ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}

// Express accepts true/false, a hop count or a list of trusted proxy addresses.
function trustProxy(value) {
    if (value === undefined || value === '' || value === 'false') return false;
    if (value === 'true') return true;
    return /^\d+$/.test(value) ? Number(value) : value;
}

module.exports = {
    port: Number(process.env.PORT) || 3000,
    nodeEnv: process.env.NODE_ENV || 'development',
    dbPath: process.env.DB_PATH || path.join(__dirname, '../../db/database.db'),
    corsOrigins: list(process.env.CORS_ORIGINS),
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    trustProxy: trustProxy(process.env.TRUST_PROXY),
    // The in-browser shell can be turned off entirely on hosts that must not offer it.
    terminalEnabled: process.env.TERMINAL_ENABLED !== 'false',
    // Set by the image build (Dockerfile): which commit is running, and when it was built.
    build: {
        commit: process.env.DOCKFLOW_COMMIT || null,
        builtAt: process.env.DOCKFLOW_BUILT_AT || null,
    },
    // Rootless Docker and Podman expose the same API on another socket.
    dockerSocketPath:
        process.env.DOCKER_SOCKET_PATH ||
        (process.platform === 'win32' ? '//./pipe/docker_engine' : '/var/run/docker.sock'),
};
