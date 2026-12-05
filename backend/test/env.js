// Preloaded in every test process (see the test script), before any module reads the config:
// each test file gets a fresh in-memory database, never the development one.
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';
