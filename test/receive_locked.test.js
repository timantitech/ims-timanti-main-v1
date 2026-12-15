// KA-TEST testing mode must refuse to move live Shopify stock
process.env.IMS_STAFF_API_KEY = 'staff-key'; process.env.IMS_ADMIN_API_KEY = 'admin-key'; process.env.IMS_TEST_ONLY = 'true'
process.env.SHOPIFY_STORE_DOMAIN = 'rx-shop.myshopify.com'; process.env.SHOPIFY_ACCESS_TOKEN = 'tok'; process.env.DISABLE_WORKERS = 'true'
const test = require('node:test'), assert = require('node:assert'), http = require('http')
const { useFakeDb } = require('./helpers')
useFakeDb({ inventory_locations: [{ location_id: 'MH-HQ', is_test: false, shopify_location_id: 'gid://shopify/Location/1' }] })
const app = require('../index')
test('receive is blocked in KA-TEST mode', async () => {
  const s = http.createServer(app); await new Promise(r => s.listen(0, r))
  const r = await fetch(`http://127.0.0.1:${s.address().port}/api/ims/shopify/receive`, { method: 'POST', headers: { 'x-ims-key': 'staff-key', 'content-type': 'application/json' },
    body: JSON.stringify({ variant_id: 'gid://shopify/ProductVariant/1', from_location_id: 'gid://shopify/Location/1', to_location_id: 'gid://shopify/Location/2', quantity: 1, request_id: 'z' }) })
  assert.equal(r.status, 403); assert.match((await r.json()).error, /IMS_TEST_ONLY=false/); s.close()
})
