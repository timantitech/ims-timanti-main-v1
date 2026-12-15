process.env.IMS_TEST_ONLY = 'false'   // these tests cover full live behaviour
process.env.IMS_STAFF_API_KEY = 'staff-key'
process.env.IMS_ADMIN_API_KEY = 'admin-key'
process.env.SHOPIFY_WEBHOOK_SECRET = 'whsec'
process.env.SHOPIFY_SYNC_ENABLED = 'true'
process.env.SYNC_LOCATIONS = 'MH-HQ,KA-TEST'
const test = require('node:test')
const assert = require('node:assert')
const crypto = require('crypto')
const http = require('http')
const { useFakeDb, piece } = require('./helpers')

const fake = useFakeDb({
  inventory_locations: [
    { location_id: 'MH-HQ', location_name: 'HQ', is_active: true, fulfils_online: true },
    { location_id: 'KA-HSR', location_name: 'HSR', is_active: true, fulfils_online: true },
    { location_id: 'KA-TEST', location_name: 'Test', is_active: true, fulfils_online: false }],
  inventory_pieces: [
    piece(),
    piece({ jewelcode: 'RG00048-002' }),
    piece({ jewelcode: 'TMP-ABC-1', status: 'pending_receipt', code_status: 'missing', gati_ref: 'G#1', location_id: null })]
})
const app = require('../index')
const codes = require('../src/lib/codes')

let server, base
test.before(async () => { server = http.createServer(app); await new Promise(r => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}` })
test.after(() => server.close())

const call = async (method, path, body, key = 'staff-key', extra = {}) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-ims-key': key, 'x-staff-name': 'tester', ...extra },
    body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json() }
}

test('code helpers', () => {
  assert.equal(codes.normalizeCode(' rg00048-001 '), 'RG00048-001')
  assert.equal(codes.validateJewelCode('RG00048-001'), null)
  assert.match(codes.validateJewelCode('TMP-X1'), /reserved/)
  assert.ok(codes.validateJewelCode('a'))
  assert.equal(codes.designFromSku('RG00048|PG|18|VVS'), 'RG00048')
})

test('auth: no key, wrong key, staff vs admin', async () => {
  assert.equal((await call('GET', '/api/ims/pieces', null, '')).status, 401)
  assert.equal((await call('GET', '/api/ims/pieces', null, 'nope')).status, 401)
  assert.equal((await call('GET', '/api/ims/pieces')).status, 200)
  assert.equal((await call('POST', '/api/ims/jewel-codes/assign', { jewelcode: 'TMP-ABC-1', new_code: 'RG1-001' }, 'staff-key')).status, 403)
})

test('scan resolves exact piece and offers actions', async () => {
  const r = await call('GET', '/api/ims/scan/rg00048-001')
  assert.equal(r.body.piece.jewelcode, 'RG00048-001')
  assert.deepEqual(r.body.actions, ['transfer', 'sell', 'buy_plan', 'repair', 'count'])   // Phase 4 adds buy plan, repair and stock count
  assert.equal((await call('GET', '/api/ims/scan/NOPE-1')).status, 404)
})

test('assign code: validates, blocks duplicates, writes history, then receive works', async () => {
  const dup = await call('POST', '/api/ims/jewel-codes/assign', { jewelcode: 'TMP-ABC-1', new_code: 'rg00048-001' }, 'admin-key')
  assert.equal(dup.status, 409)
  const bad = await call('POST', '/api/ims/jewel-codes/assign', { jewelcode: 'TMP-ABC-1', new_code: 'TMP-9' }, 'admin-key')
  assert.equal(bad.status, 400)
  // receiving before a code exists is refused
  assert.equal((await call('POST', '/api/ims/pieces/TMP-ABC-1/receive', { location_id: 'MH-HQ' })).status, 422)
  const ok = await call('POST', '/api/ims/jewel-codes/assign', { jewelcode: 'TMP-ABC-1', new_code: 'rg00077-001', reason: 'from tag' }, 'admin-key')
  assert.equal(ok.status, 200)
  assert.equal(ok.body.piece.jewelcode, 'RG00077-001')
  assert.equal(fake.tables.jewel_code_history.length, 1)
  assert.equal(fake.tables.jewel_code_history[0].actor, 'tester')
  const rec = await call('POST', '/api/ims/pieces/RG00077-001/receive', { location_id: 'KA-TEST' })
  assert.equal(rec.body.piece.status, 'available')
  assert.equal(rec.body.piece.location_id, 'KA-TEST')
})

test('gati import: dry run reports, real run creates TMP codes, re-run is idempotent', async () => {
  const rows = [
    { gati_id: 'G100', variant_sku: 'ER00010|YG|14|VS', jewelcode: 'ER00010-001', gross_wt_grams: '3.2' },
    { gati_id: 'G100', variant_sku: 'ER00010|YG|14|VS' },
    { gati_id: 'G101', variant_sku: 'ER00011|YG|14|VS', jewelcode: 'ER00010-001' },
    { variant_sku: '' }]
  const dry = await call('POST', '/api/ims/jewel-codes/import/gati', { rows, dry_run: true }, 'admin-key')
  assert.equal(dry.body.summary.created, 2); assert.equal(dry.body.summary.errors, 2)
  assert.equal(fake.tables.inventory_pieces.filter(p => p.gati_id === 'G100').length, 0)
  const real = await call('POST', '/api/ims/jewel-codes/import/gati', { rows, dry_run: false }, 'admin-key')
  assert.equal(real.body.summary.created, 2); assert.equal(real.body.summary.missing_codes, 1)
  assert.ok(fake.tables.inventory_pieces.some(p => p.jewelcode.startsWith('TMP-') && p.gati_id === 'G100'))
  const again = await call('POST', '/api/ims/jewel-codes/import/gati', { rows: rows.slice(0, 2), dry_run: false }, 'admin-key')
  assert.equal(again.body.summary.created, 0); assert.equal(again.body.summary.updated, 2)
})

test('transfer: scan out -> in_transit -> scan in updates destination and queues sync', async () => {
  const t = (await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR' })).body.transfer
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: 'RG00048-001' })).status, 201)
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: 'RG00048-001' })).status, 409)   // already reserved
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: 'RG00077-001' })).status, 409)   // wrong location (KA-TEST)
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/dispatch`)).status, 200)
  const p = fake.tables.inventory_pieces.find(x => x.jewelcode === 'RG00048-001')
  assert.equal(p.status, 'in_transit')
  const rcv = await call('POST', `/api/ims/transfers/${t.id}/receive`, { jewelcode: 'RG00048-001' })
  assert.equal(rcv.body.transfer.status, 'received')
  assert.equal(p.status, 'available'); assert.equal(p.location_id, 'KA-HSR')
  const jobs = fake.tables.sync_jobs || []
  assert.ok(jobs.some(j => j.location_id === 'MH-HQ' && j.variant_sku === 'RG00048|PG|18|VVS'), 'source location queued')
})

test('two concurrent scans of one piece: exactly one wins', async () => {
  const t = (await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-TEST' })).body.transfer
  const t2 = (await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-TEST' })).body.transfer
  const [a, b] = await Promise.all([
    call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: 'RG00048-002' }),
    call('POST', `/api/ims/transfers/${t2.id}/items`, { jewelcode: 'RG00048-002' })])
  assert.deepEqual([a.status, b.status].sort(), [201, 409])
})

test('webhook: bad signature rejected; paid order allocates, duplicate event ignored; no stock -> MTO', async () => {
  const send = async (topic, payload, id, secret = 'whsec') => {
    const raw = JSON.stringify(payload)
    const sig = crypto.createHmac('sha256', secret).update(raw).digest('base64')
    const r = await fetch(base + '/webhooks/shopify', { method: 'POST', headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': sig, 'x-shopify-topic': topic, 'x-shopify-event-id': id }, body: raw })
    await new Promise(r => setTimeout(r, 50))
    return r.status
  }
  const order = { id: 9001, name: '#9001', line_items: [{ id: 1, sku: 'RG00048|PG|18|VVS', title: 'Ring', quantity: 1 }, { id: 2, sku: 'XX1|PG|18|VVS', title: 'Nope', quantity: 1 }] }
  assert.equal(await send('orders/paid', order, 'e1', 'wrong'), 401)
  // make a piece available at HQ for the first line
  fake.tables.inventory_pieces.push(piece({ jewelcode: 'RG00048-009' }))
  assert.equal(await send('orders/paid', order, 'e2'), 200)
  const allocated = fake.tables.inventory_pieces.find(p => p.order_id === '9001')
  assert.ok(allocated && allocated.status === 'allocated')
  assert.equal(fake.tables.mto_orders.length, 1)
  assert.equal(fake.tables.mto_orders[0].variant_sku, 'XX1|PG|18|VVS')
  assert.equal(await send('orders/paid', order, 'e2'), 200)            // same event id again
  assert.equal(fake.tables.mto_orders.length, 1)
  assert.equal(fake.tables.webhook_events.find(e => e.event_id === 'e2').status, 'done')
  // fulfilment marks the exact piece sold
  await send('fulfillments/create', { id: 5, order_id: 9001, line_items: [{ id: 1, sku: 'RG00048|PG|18|VVS', quantity: 1 }] }, 'e3')
  assert.equal(allocated.status, 'sold')
})
