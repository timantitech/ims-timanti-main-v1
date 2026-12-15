process.env.IMS_TEST_ONLY = 'false'   // these tests cover full live behaviour
process.env.IMS_STAFF_API_KEY = 'staff-key'
process.env.IMS_ADMIN_API_KEY = 'admin-key'
process.env.DISABLE_WORKERS = 'true'
const test = require('node:test')
const assert = require('node:assert')
const http = require('http')
const { useFakeDb, piece } = require('./helpers')

useFakeDb({ inventory_locations: [{ location_id: 'KA-TEST', location_name: 'Test', is_active: true }], inventory_pieces: [piece({ location_id: 'KA-TEST' })], inventory_stock_summary: [{ location_id: 'KA-TEST', status: 'available', pieces: 1 }] })
const app = require('../index')
let server, base
test.before(async () => { server = http.createServer(app); await new Promise(r => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}` })
test.after(() => server.close())
const call = async (m, p, key = 'admin-key') => { const r = await fetch(base + p, { method: m, headers: { 'x-ims-key': key, 'content-type': 'application/json' } }); return { status: r.status, body: await r.json() } }

test('dashboard returns counts for every status', async () => {
  const r = await call('GET', '/api/ims/dashboard', 'staff-key')
  assert.equal(r.status, 200); assert.equal(r.body.statuses.available, 1); assert.equal(r.body.total, 1); assert.equal(r.body.locations[0].location_id, 'KA-TEST')
})
test('setup check is admin only and reports failing Shopify without crashing', async () => {
  assert.equal((await call('GET', '/api/ims/diagnostics', 'staff-key')).status, 403)
  const r = await call('GET', '/api/ims/diagnostics')
  assert.equal(r.status, 200); assert.ok(r.body.checks.length > 10)
  assert.equal(r.body.checks.find(c => c.name === 'API connection').ok, false)
})
test('demo endpoints are gone and live Shopify view returns an error (not fake data) when Shopify is unreachable', async () => {
  assert.equal((await call('POST', '/api/ims/demo/seed')).status, 404)
  const r = await call('GET', '/api/ims/shopify/live', 'staff-key')
  assert.equal(r.status, 500); assert.equal(r.body.success, false)
})
test('live Shopify view returns what Shopify answers', async () => {
  const realFetch = global.fetch
  process.env.SHOPIFY_STORE_DOMAIN = 'x'
  const config = require('../src/config'); config.shopify.domain = 'live-shop.myshopify.com'; process.env.SHOPIFY_ACCESS_TOKEN = 'tok'
  global.fetch = async (url, opts) => {
    if (!String(url).includes('live-shop.myshopify.com')) return realFetch(url, opts)
    const { query } = JSON.parse(opts.body)
    const data = query.includes('ordersCount')
      ? { ordersCount: { count: 7 }, orders: { nodes: [{ name: '#1001', createdAt: new Date().toISOString() }] } }
      : { shop: { name: 'Real Shop', myshopifyDomain: 'live-shop.myshopify.com' }, productsCount: { count: 42 }, locations: { nodes: [{ id: 'gid://shopify/Location/1', name: 'HQ', isActive: true }] }, products: { nodes: [{ id: 'p1', title: 'Ring', status: 'ACTIVE', totalInventory: 3 }] } }
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    const r = await call('GET', '/api/ims/shopify/live?refresh=1', 'staff-key')
    assert.equal(r.status, 200); assert.equal(r.body.shop.name, 'Real Shop'); assert.equal(r.body.products_count, 42); assert.equal(r.body.orders_count, 7)
  } finally { global.fetch = realFetch }
})
test('UI files are served', async () => {
  for (const f of ['/ims/', '/ims/app.js', '/ims/styles.css']) assert.equal((await fetch(base + f)).status, 200)
})
