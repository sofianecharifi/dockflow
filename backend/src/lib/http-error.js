class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

// The Docker socket is missing, refuses connections or is not readable by DockFlow.
const DOCKER_DOWN = new Set(['ECONNREFUSED', 'ENOENT', 'EACCES', 'EPIPE']);

function errorHandler(err, req, res, next) {
    if (res.headersSent) {
        return next(err);
    }
    if (err instanceof HttpError) {
        return res.status(err.status).json({ message: err.message });
    }
    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ message: 'Corps de requête JSON invalide.' });
    }
    if (DOCKER_DOWN.has(err.code)) {
        return res.status(503).json({
            message: 'Docker ne répond pas. Vérifiez que le service Docker tourne sur le serveur.',
            code: 'docker_unavailable',
        });
    }
    console.error(err);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
}

module.exports = { HttpError, errorHandler };
