const { port } = require('./src/config/env');
const { createServer } = require('./src/server');

createServer().listen(port, () => {
    console.info(`DockFlow listening on http://localhost:${port}`);
});
