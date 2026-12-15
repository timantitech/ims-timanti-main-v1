// Tag barcodes: scanning the barcode printed on a tag finds the piece everywhere.
process.env.IMS_STAFF_API_KEY = 'staff-key'
process.env.IMS_ADMIN_API_KEY = 'admin-key'
process.env.DISABLE_WORKERS = 'true'
const test = require('node:test')
const assert = require('node:assert')
const http = require('http')
const { useFakeDb, piece } = require('./helpers')
const fake = useFakeDb({
  inventory_locations: [
    { location_id: 'KA-TEST', location_name: 'T', is_active: true, is_test: true },
    { location_id: 'KA-TEST-2', location_name: 'T2', is_active: true, is_test: true }],
  inventory_pieces: [
    piece({ jewelcode: 'RG00157-001', location_id: 'KA-TEST', certificate_no: 'IGI-5501' }),
    piece({ jewelcode: 'RG00157-002', location_id: 'KA-TEST' })]
})
const app = require('../index')
let server, base
test.before(async () => { server = http.createServer(app); await new Promise(r => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}` })
test.after(() => server.close())
const call = async (method, path, body, key = 'admin-key') => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-ims-key': key, 'x-staff-name': 't' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json() }
}

test('unknown barcode: 404 that shows exactly what was scanned', async () => {
  const r = await call('GET', '/api/ims/scan/' + encodeURIComponent('8901234500017'))
  assert.equal(r.status, 404); assert.match(r.body.error, /8901234500017/)
})

test('Code 39 * start/stop characters, spaces and lower case are ignored', async () => {
  assert.equal((await call('GET', '/api/ims/scan/' + encodeURIComponent('*rg00157-001*'))).body.piece.jewelcode, 'RG00157-001')
})

test('link a tag barcode (admin only), then scanning the tag finds the piece', async () => {
  assert.equal((await call('POST', '/api/ims/pieces/RG00157-001/barcode', { barcode: '8901234500017' }, 'staff-key')).status, 403)
  assert.equal((await call('POST', '/api/ims/pieces/RG00157-001/barcode', { barcode: '8901234500017' })).status, 200)
  assert.equal((await call('GET', '/api/ims/scan/8901234500017')).body.piece.jewelcode, 'RG00157-001')
  // same barcode cannot go on a second piece, and a jewel code cannot be used as a barcode
  assert.equal((await call('POST', '/api/ims/pieces/RG00157-002/barcode', { barcode: '8901234500017' })).status, 409)
  assert.equal((await call('POST', '/api/ims/pieces/RG00157-002/barcode', { barcode: 'RG00157-001' })).status, 409)
})

test('certificate number also works as a scan', async () => {
  assert.equal((await call('GET', '/api/ims/scan/IGI-5501')).body.piece.jewelcode, 'RG00157-001')
})

test('scanning the tag barcode works in transfers (scan out and scan in)', async () => {
  const t = (await call('POST', '/api/ims/transfers', { from_location: 'KA-TEST', to_location: 'KA-TEST-2' })).body.transfer
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: '8901234500017' })).status, 201)
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/dispatch`)).status, 200)
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/receive`, { jewelcode: '*8901234500017*' })).status, 200)
  assert.equal(fake.tables.inventory_pieces.find(p => p.jewelcode === 'RG00157-001').location_id, 'KA-TEST-2')
})
