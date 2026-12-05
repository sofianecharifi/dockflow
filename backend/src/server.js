const http = require('node:http');
const { Server } = require('socket.io');
const { createApp } = require('./app');
const { corsOptions } = require('./config/cors');
const { startContainerMetrics } = require('./modules/containers/metrics.service');
const { startUpdateChecks } = require('./modules/containers/updates.service');
const { startHistory } = require('./modules/system/history.service');
const { initWebSockets } = require('./modules/websockets/socket');

/**
 * HTTP server with the Express app, the WebSockets and the background jobs (host and container
 * history, image update checks) attached, not yet listening. Closing the server stops them.
 */
function createServer() {
    const server = http.createServer(createApp());
    const sockets = initWebSockets(new Server(server, { cors: corsOptions }));
    const stopHistory = startHistory();
    const stopContainerMetrics = startContainerMetrics();
    const stopUpdateChecks = startUpdateChecks(sockets.refreshStats);
    server.on('close', () => {
        sockets.stop();
        stopHistory();
        stopContainerMetrics();
        stopUpdateChecks();
    });
    return server;
}

module.exports = { createServer };
