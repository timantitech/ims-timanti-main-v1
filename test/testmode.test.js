// KA-TEST testing mode: real data is readable everywhere, but only test locations can be changed.
process.env.IMS_STAFF_API_KEY = 'staff-key'
process.env.IMS_ADMIN_API_KEY = 'admin-key'
process.env.IMS_TEST_ONLY = 'true'
process.env.SHOPIFY_WEBHOOK_SECRET = 'whsec'
process.env.SHOPIFY_STORE_DOMAIN = 'test-shop.myshopify.com'
process.env.SHOPIFY_ACCESS_TOKEN = 'tok'
process.env.DISABLE_WORKERS = 'true'
const test = require('node:test')
const assert = require('node:assert')
const http = require('http')
const crypto = require('crypto')
const { useFakeDb, piece } = require('./helpers')

const fake = useFakeDb({
  inventory_locations: [
    { location_id: 'MH-HQ', location_name: 'HQ', is_active: true, fulfils_online: true, is_test: false },
    { location_id: 'KA-HSR', location_name: 'HSR', is_active: true, fulfils_online: true, is_test: false },
    { location_id: 'KA-TEST', location_name: 'Test', is_active: true, fulfils_online: false, is_test: true },
    { location_id: 'KA-TEST-2', location_name: 'Test 2', is_active: true, fulfils_online: false, is_test: true }],
  inventory_pieces: [
    piece({ jewelcode: 'LIVE-001', location_id: 'MH-HQ' }),
    piece({ jewelcode: 'TEST-001', location_id: 'KA-TEST' }),
    piece({ jewelcode: 'TEST-002', location_id: 'KA-TEST' }),
    piece({ jewelcode: 'NEW-001', status: 'pending_receipt', location_id: null }),
    piece({ jewelcode: 'TMP-X-1', status: 'pending_receipt', code_status: 'missing', location_id: null, gati_ref: 'G9#001' })],
  shopify_variants: [{ sku: 'RG00048|PG|18|VVS', shopify_variant_id: 'gid://shopify/ProductVariant/1' }]
})
const realFetch = global.fetch
let shopifyCalls = 0
global.fetch = async (url, opts) => {
  if (!String(url).includes('test-shop.myshopify.com')) return realFetch(url, opts)
  shopifyCalls++
  const { query } = JSON.parse(opts.body)
  const data = query.includes('draftOrderCreate') ? { draftOrderCreate: { draftOrder: { id: 'gid://shopify/DraftOrder/9', name: '#D9' }, userErrors: [] } } : {}
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } })
}
const app = require('../index')
let server, base
test.before(async () => { server = http.createServer(app); await new Promise(r => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}` })
test.after(() => server.close())
const call = async (method, path, body, key = 'admin-key', headers = {}) => {
  const r = await realFetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-ims-key': key, 'x-staff-name': 'tester', ...headers }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json() }
}
const P = c => fake.tables.inventory_pieces.find(p => p.jewelcode === c)

test('reads show real data from every location', async () => {
  const r = await call('GET', '/api/ims/pieces?limit=50')
  assert.equal(r.body.total, 5)
  assert.equal((await call('GET', '/api/ims/me')).body.test_only, true)
})

test('live locations are locked: transfers, receive, code changes, edits', async () => {
  const t = await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR' })
  assert.equal(t.status, 403); assert.match(t.body.error, /KA-TEST testing mode/)
  assert.equal((await call('POST', '/api/ims/transfers', { from_location: 'KA-TEST', to_location: 'KA-HSR' })).status, 403)
  assert.equal((await call('POST', '/api/ims/pieces/NEW-001/receive', { location_id: 'MH-HQ' })).status, 403)
  assert.equal(P('NEW-001').status, 'pending_receipt')
  assert.equal((await call('POST', '/api/ims/jewel-codes/assign', { jewelcode: 'LIVE-001', new_code: 'LIVE-009' })).status, 403)
  assert.equal((await call('POST', '/api/ims/jewel-codes/verify', { jewelcode: 'LIVE-001' })).status, 403)
  assert.equal((await call('PATCH', '/api/ims/pieces/LIVE-001', { title: 'x' })).status, 403)
  assert.equal(P('LIVE-001').jewelcode, 'LIVE-001'); assert.notEqual(P('LIVE-001').title, 'x')
  const d = await call('POST', '/api/ims/sales/drafts/scan', { jewelcode: 'LIVE-001' }, 'staff-key')
  assert.equal(d.status, 403); assert.equal(P('LIVE-001').status, 'available')
})

test('test locations work end to end: receive, code, transfer KA-TEST -> KA-TEST-2 with customer hold', async () => {
  assert.equal((await call('POST', '/api/ims/pieces/NEW-001/receive', { location_id: 'KA-TEST' })).status, 200)
  assert.equal((await call('POST', '/api/ims/jewel-codes/assign', { jewelcode: 'TMP-X-1', new_code: 'RG00048-777' })).status, 200)
  const t = await call('POST', '/api/ims/transfers', { from_location: 'KA-TEST', to_location: 'KA-TEST-2', reason: 'customer_collection', customer_name: 'Test Customer' }, 'staff-key')
  assert.equal(t.status, 201)
  const id = t.body.transfer.id
  assert.equal((await call('POST', `/api/ims/transfers/${id}/items`, { jewelcode: 'TEST-001' }, 'staff-key')).status, 201)
  assert.equal((await call('POST', `/api/ims/transfers/${id}/dispatch`, null, 'staff-key')).status, 200)
  assert.equal((await call('POST', `/api/ims/transfers/${id}/receive`, { jewelcode: 'TEST-001' }, 'staff-key')).status, 200)
  assert.equal(P('TEST-001').status, 'hold'); assert.equal(P('TEST-001').location_id, 'KA-TEST-2')
})

test('draft orders: can be created for test pieces, but completing (a real order) is blocked', async () => {
  const d = await call('POST', '/api/ims/sales/drafts/scan', { jewelcode: 'TEST-002' }, 'staff-key')
  assert.equal(d.status, 200, JSON.stringify(d.body))
  const before = shopifyCalls
  const c = await call('POST', `/api/ims/sales/drafts/${d.body.draft_id}/complete`, {}, 'staff-key')
  assert.equal(c.status, 403); assert.match(c.body.error, /real Shopify order/)
  assert.equal(shopifyCalls, before, 'no Shopify call was made')
})

test('webhooks are acknowledged but ignored (live orders stay with the live app)', async () => {
  const body = JSON.stringify({ id: 777, name: '#777', line_items: [{ id: 1, sku: 'RG00048|PG|18|VVS', quantity: 1 }] })
  const sig = crypto.createHmac('sha256', 'whsec').update(body, 'utf8').digest('base64')
  const r = await realFetch(base + '/webhooks/shopify', { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': sig, 'x-shopify-topic': 'orders/paid', 'x-shopify-event-id': 'ev1' } })
  assert.equal(r.status, 200); assert.match((await r.json()).ignored, /IMS_TEST_ONLY/)
  assert.equal(P('LIVE-001').status, 'available')
  assert.ok(!(fake.tables.webhook_events || []).length)
})

test('location settings: Shopify ID can be set, test/online flags are locked', async () => {
  assert.equal((await call('PATCH', '/api/ims/locations/KA-TEST', { shopify_location_id: '123', fulfils_online: false })).status, 200)
  assert.equal((await call('PATCH', '/api/ims/locations/MH-HQ', { is_test: true })).status, 403)
  assert.equal((await call('PATCH', '/api/ims/locations/KA-TEST', { fulfils_online: true })).status, 403)
})

test('gati import never touches pieces at live locations', async () => {
  fake.tables.inventory_pieces.push(piece({ jewelcode: 'LIVE-002', location_id: 'MH-HQ', gati_ref: 'G7#001', gross_wt_grams: 1 }))
  const r = await call('POST', '/api/ims/jewel-codes/import/gati', { dry_run: false, rows: [
    { gati_ref: 'G7#001', variant_sku: 'RG00048|PG|18|VVS', gross_wt_grams: 9 },
    { gati_ref: 'G8#001', variant_sku: 'RG00048|PG|18|VVS', jewelcode: 'RG00048-888' }] })
  assert.equal(r.status, 200)
  assert.equal(P('LIVE-002').gross_wt_grams, 1, 'live piece unchanged')
  assert.equal(r.body.summary.created, 1); assert.equal(r.body.summary.errors, 1)
  const avail = await call('POST', '/api/ims/jewel-codes/import/gati', { dry_run: false, initial_status: 'available', default_location: 'MH-HQ', rows: [{ gati_ref: 'G6#001', variant_sku: 'RG00048|PG|18|VVS', jewelcode: 'RG00048-666' }] })
  assert.equal(avail.body.summary.created, 0)
})

test('old SIAS routes (no login, live stock) are switched off', async () => {
  for (const [m, path] of [['POST', '/orders/allocate'], ['POST', '/inventory/receive'], ['GET', '/admin/pending-orders'], ['POST', '/orders/dispatch']]) {
    const r = await realFetch(base + path, { method: m, headers: { 'content-type': 'application/json' }, body: m === 'POST' ? '{}' : undefined })
    assert.equal(r.status, 403, path)
  }
})
