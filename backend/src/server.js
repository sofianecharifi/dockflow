const http = require('node:http');
const { Server } = require('socket.io');
const { createApp } = require('./app');
const { corsOptions } = require('./config/cors');
const { initWebSockets } = require('./modules/websockets/socket');

/** HTTP server with the Express app and the WebSockets attached, not yet listening. */
function createServer() {
    const server = http.createServer(createApp());
    initWebSockets(new Server(server, { cors: corsOptions }));
    return server;
}

module.exports = { createServer };
