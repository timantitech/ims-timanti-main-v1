// The KA-TEST lock must be ON when the variable is missing, so a forgotten setting can never unlock live stores.
delete process.env.IMS_TEST_ONLY
const test = require('node:test')
const assert = require('node:assert')
test('KA-TEST testing mode is on by default', () => {
  assert.equal(require('../src/config').testOnly, true)
})
