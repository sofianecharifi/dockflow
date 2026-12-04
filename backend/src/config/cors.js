const { corsOrigins } = require('./env');

// Origins used by the Tauri desktop app and the Capacitor mobile apps.
// The web UI is served by this server, so it is same-origin and needs no entry.
const APP_ORIGINS = [
    'tauri://localhost',
    'http://tauri.localhost',
    'https://tauri.localhost',
    'capacitor://localhost',
    'http://localhost',
    'https://localhost',
];

const allowedOrigins = new Set([...APP_ORIGINS, ...corsOrigins]);

module.exports = {
    corsOptions: {
        origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)),
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    },
};
