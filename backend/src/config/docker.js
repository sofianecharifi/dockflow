const Docker = require('dockerode');

const socketPath = process.platform === 'win32' ? '//./pipe/docker_engine' : '/var/run/docker.sock';

module.exports = new Docker({ socketPath });
