const path = require('node:path');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const express = require('express');
const morgan = require('morgan');
const { corsOptions } = require('./config/cors');
const { nodeEnv, trustProxy } = require('./config/env');
const { errorHandler, HttpError } = require('./lib/http-error');
const activityRoutes = require('./modules/activity/activity.routes');
const alertsRoutes = require('./modules/alerts/alerts.routes');
const authRoutes = require('./modules/auth/auth.routes');
const containersRoutes = require('./modules/containers/containers.routes');
const storageRoutes = require('./modules/storage/storage.routes');
const systemRoutes = require('./modules/system/system.routes');
const usersRoutes = require('./modules/users/users.routes');

const FRONTEND_DIR = path.join(__dirname, '../../frontend');

function createApp() {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', trustProxy);

    app.use(cors(corsOptions));
    if (nodeEnv !== 'test') {
        app.use(morgan(nodeEnv === 'production' ? 'tiny' : 'dev'));
    }
    app.use((req, res, next) => {
        // Only DockFlow's own files run, and no other site can frame it. Inline styles stay
        // allowed: the terminal (xterm) and the dashboard set them from script.
        res.set({
            'Content-Security-Policy':
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'no-referrer',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        });
        // Once DockFlow is reached over HTTPS, browsers must never fall back to plain HTTP.
        if (req.secure) {
            res.set('Strict-Transport-Security', 'max-age=15552000');
        }
        next();
    });
    app.use(express.json());
    app.use(cookieParser());

    app.use('/api/auth', authRoutes);
    app.use('/api/containers', containersRoutes);
    app.use('/api/users', usersRoutes);
    app.use('/api/storage', storageRoutes);
    app.use('/api/system', systemRoutes);
    app.use('/api/activity', activityRoutes);
    app.use('/api/alerts', alertsRoutes);
    app.use('/api', () => {
        throw new HttpError(404, 'Route introuvable.');
    });

    app.get('/', (req, res) => res.sendFile(path.join(FRONTEND_DIR, 'login.html')));
    app.use(express.static(FRONTEND_DIR, { index: false }));

    app.use(errorHandler);
    return app;
}

module.exports = { createApp };
