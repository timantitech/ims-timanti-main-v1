process.env.IMS_TEST_ONLY = 'false'   // these tests cover full live behaviour
// Transfer reasons: customer collection puts the piece on hold for that customer; repair marks it repair.
process.env.IMS_STAFF_API_KEY = 'staff-key'
process.env.IMS_ADMIN_API_KEY = 'admin-key'
process.env.SHOPIFY_STORE_DOMAIN = 'test-shop.myshopify.com'
process.env.SHOPIFY_ACCESS_TOKEN = 'tok'
process.env.DISABLE_WORKERS = 'true'
const test = require('node:test')
const assert = require('node:assert')
const http = require('http')
const { useFakeDb, piece } = require('./helpers')

const fake = useFakeDb({
  inventory_locations: [
    { location_id: 'MH-HQ', location_name: 'HQ', is_active: true, fulfils_online: true },
    { location_id: 'KA-HSR', location_name: 'HSR', is_active: true, fulfils_online: true }],
  inventory_pieces: [
    piece({ jewelcode: 'C-001' }), piece({ jewelcode: 'C-002' }), piece({ jewelcode: 'R-001' }), piece({ jewelcode: 'S-001' })],
  shopify_variants: [{ sku: 'RG00048|PG|18|VVS', shopify_variant_id: 'gid://shopify/ProductVariant/1' }]
})

// Fake Shopify: only the draft-order calls these tests make
const realFetch = global.fetch
let draftSeq = 500
global.fetch = async (url, opts) => {
  if (!String(url).includes('test-shop.myshopify.com')) return realFetch(url, opts)
  const { query } = JSON.parse(opts.body)
  let data = {}
  if (query.includes('draftOrderCreate')) { const n = draftSeq++; data = { draftOrderCreate: { draftOrder: { id: `gid://shopify/DraftOrder/${n}`, name: `#D${n}` }, userErrors: [] } } }
  if (query.includes('draftOrderDelete')) data = { draftOrderDelete: { deletedId: 'x', userErrors: [] } }
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } })
}

const app = require('../index')
let server, base
test.before(async () => { server = http.createServer(app); await new Promise(r => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}` })
test.after(() => server.close())
const call = async (method, path, body, key = 'staff-key') => {
  const r = await realFetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-ims-key': key, 'x-staff-name': 'tester' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json() }
}
const P = code => fake.tables.inventory_pieces.find(x => x.jewelcode === code)
async function moveVia(body, code) {
  const t = await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR', ...body })
  assert.equal(t.status, 201, JSON.stringify(t.body))
  const id = t.body.transfer.id
  assert.equal((await call('POST', `/api/ims/transfers/${id}/items`, { jewelcode: code })).status, 201)
  assert.equal((await call('POST', `/api/ims/transfers/${id}/dispatch`)).status, 200)
  const r = await call('POST', `/api/ims/transfers/${id}/receive`, { jewelcode: code })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return t.body.transfer
}

test('create: validates reason and requires a customer name for collections', async () => {
  assert.equal((await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR', reason: 'party' })).status, 400)
  const noName = await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR', reason: 'customer_collection' })
  assert.equal(noName.status, 400); assert.match(noName.body.error, /customer name/)
  const plain = await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR' })
  assert.equal(plain.body.transfer.reason, 'stock_move')
})

test('stock move: piece arrives available (unchanged behaviour)', async () => {
  await moveVia({}, 'S-001')
  assert.equal(P('S-001').status, 'available'); assert.equal(P('S-001').location_id, 'KA-HSR')
})

test('customer collection: piece arrives ON HOLD for the customer, not for sale', async () => {
  const t = await moveVia({ reason: 'customer_collection', customer_name: 'Priya Sharma', order_ref: '#1301' }, 'C-001')
  assert.equal(t.customer_name, 'Priya Sharma')
  const p = P('C-001')
  assert.equal(p.status, 'hold'); assert.equal(p.location_id, 'KA-HSR')
  assert.equal(p.held_for, 'Priya Sharma'); assert.equal(p.held_order_ref, '#1301'); assert.ok(p.held_since)
  const scan = await call('GET', '/api/ims/scan/C-001')
  assert.deepEqual(scan.body.actions, ['sell', 'release', 'repair', 'count'])
  // cannot be put on another transfer while held
  const t2 = (await call('POST', '/api/ims/transfers', { from_location: 'KA-HSR', to_location: 'MH-HQ' })).body.transfer
  assert.equal((await call('POST', `/api/ims/transfers/${t2.id}/items`, { jewelcode: 'C-001' })).status, 409)
  const ev = fake.tables.inventory_events.filter(e => e.jewelcode === 'C-001').map(e => e.action)
  assert.ok(ev.includes('transfer_received_hold'))
})

test('held piece: sell to the customer, cancelling the draft puts it back on hold', async () => {
  const d = await call('POST', '/api/ims/sales/drafts/scan', { jewelcode: 'C-001' })
  assert.equal(d.status, 200, JSON.stringify(d.body))
  assert.equal(P('C-001').status, 'reserved')
  assert.equal((await call('POST', `/api/ims/sales/drafts/${d.body.draft_id}/cancel`)).status, 200)
  assert.equal(P('C-001').status, 'hold', 'goes back on hold, not on sale')
  assert.equal(P('C-001').held_for, 'Priya Sharma')
})

test('release hold: back to available and hold details cleared', async () => {
  const r = await call('POST', '/api/ims/pieces/C-001/release', { note: 'customer changed mind' })
  assert.equal(r.status, 200)
  const p = P('C-001')
  assert.equal(p.status, 'available'); assert.equal(p.held_for, null); assert.equal(p.held_order_ref, null)
  assert.ok(fake.tables.inventory_events.some(e => e.jewelcode === 'C-001' && e.action === 'hold_released'))
  assert.equal((await call('POST', '/api/ims/pieces/C-001/release')).status, 409)   // only hold / repair can be released
})

test('repair: piece arrives as repair with a repair job; closing the job makes it available', async () => {
  await moveVia({ reason: 'repair', repair_type: 'stone_loose', repair_details: 'loose stone', repair_vendor: 'Karigar A' }, 'R-001')
  assert.equal(P('R-001').status, 'repair')
  const job = fake.tables.repair_jobs.find(j => j.jewelcode === 'R-001')
  assert.ok(job, 'a repair job is opened on arrival'); assert.match(job.reason, /Stone loose/); assert.equal(job.vendor, 'Karigar A')
  assert.deepEqual((await call('GET', '/api/ims/scan/R-001')).body.actions, ['repair_job', 'count'])
  assert.equal((await call('POST', '/api/ims/pieces/R-001/release')).status, 409)     // goes back through the repair job
  assert.equal((await call('POST', `/api/ims/repairs/${job.id}/progress`, { status: 'returned', qc_passed: true })).status, 200)
  assert.equal((await call('POST', `/api/ims/repairs/${job.id}/close`)).status, 200)
  assert.equal(P('R-001').status, 'available')
  assert.ok(fake.tables.inventory_events.some(e => e.jewelcode === 'R-001' && e.action === 'repair_closed'))
})
