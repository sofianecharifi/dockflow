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
    const sockets = initWebSockets(new Server(server, { cors: corsOptions }));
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
    return server;
}

module.exports = { createServer };
