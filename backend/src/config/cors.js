module.exports = {
    corsOptions: {
        origin: (origin, callback) => callback(null, origin || true),
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    },
};
