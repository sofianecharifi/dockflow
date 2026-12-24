const http = require('node:http');
const { Server } = require('socket.io');
const { createApp } = require('./app');
const { checkUpdates, startAlerts } = require('./modules/alerts/alerts.service');
const { corsOptions } = require('./config/cors');
const { startContainerMetrics } = require('./modules/containers/metrics.service');
const { startUpdateChecks } = require('./modules/containers/updates.service');
const { startHistory } = require('./modules/system/history.service');
const { initWebSockets } = require('./modules/websockets/socket');

/**
 * HTTP server with the Express app, the WebSockets and the background jobs (host and container
 * history, image update checks, alerts) attached, not yet listening. Closing the server stops them.
 */
function createServer() {
    const server = http.createServer(createApp());
    const io = new Server(server, { cors: corsOptions });
    const sockets = initWebSockets(io);
    const stopHistory = startHistory();
    const stopContainerMetrics = startContainerMetrics();
    const stopAlerts = startAlerts();
    const stopUpdateChecks = startUpdateChecks(() => {
        sockets.refreshStats();
        checkUpdates().catch((err) => console.error('Update alerts failed:', err.message));
    });
    server.on('close', () => {
        sockets.stop();
        stopHistory();
        stopContainerMetrics();
        stopUpdateChecks();
        stopAlerts();
    });
    // As PID 1 in its container, Node ignores SIGTERM: `docker stop` would wait 10 s, then kill it.
    // Requests under way (an image update) finish first.
    process.once('SIGTERM', () => io.close(() => process.exit()));
    return server;
}

module.exports = { createServer };
