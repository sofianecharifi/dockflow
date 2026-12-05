const { port } = require('./src/config/env');
const { currentSetupCode } = require('./src/modules/auth/auth.service');
const { createServer } = require('./src/server');

createServer().listen(port, () => {
    console.info(`DockFlow listening on http://localhost:${port}`);
    const code = currentSetupCode();
    if (code) {
        console.info(`No account yet. Setup code for the administrator account: ${code}`);
    }
});
