class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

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
    console.error(err);
    return res.status(500).json({ message: 'Erreur interne du serveur.' });
}

module.exports = { HttpError, errorHandler };
