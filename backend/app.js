const http = require('node:http');
const { Server } = require('socket.io');
const { createApp } = require('./src/app');
const { corsOptions } = require('./src/config/cors');
const { port } = require('./src/config/env');
const { initWebSockets } = require('./src/modules/websockets/socket');

const server = http.createServer(createApp());
initWebSockets(new Server(server, { cors: corsOptions }));

server.listen(port, () => {
    console.info(`DockFlow listening on http://localhost:${port}`);
});
