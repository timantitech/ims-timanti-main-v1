// The in-memory database now lives in src/demo so the demo mode can ship in the Docker image
module.exports = require('../src/demo/fakeDb')
