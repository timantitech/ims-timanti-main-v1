// Receive workflow against a mocked Shopify Admin API (no network): lookup by jewel code / SKU, details, Mumbai -> Bangalore move.
process.env.IMS_STAFF_API_KEY = 'staff-key'
process.env.IMS_ADMIN_API_KEY = 'admin-key'
process.env.IMS_TEST_ONLY = 'false'
process.env.SHOPIFY_STORE_DOMAIN = 'rx-shop.myshopify.com'
process.env.SHOPIFY_ACCESS_TOKEN = 'tok'
process.env.DISABLE_WORKERS = 'true'
const test = require('node:test')
const assert = require('node:assert')
const http = require('http')
const { useFakeDb } = require('./helpers')

const fake = useFakeDb({ inventory_locations: [] })
const MUM = 'gid://shopify/Location/1', BLR = 'gid://shopify/Location/2'
const V1 = 'gid://shopify/ProductVariant/101', V2 = 'gid://shopify/ProductVariant/102'
// the pretend Shopify store
const shop = {
  variants: {
    [V1]: { id: V1, sku: 'BG00044|Y|18|VS', barcode: null, jc: 'JC-5001', title: 'Gold bangle', price: '125000.00', item: 'gid://shopify/InventoryItem/11', stock: { [MUM]: 3 } },
    [V2]: { id: V2, sku: 'BG00044|W|18|VS', barcode: '8901', jc: 'JC-5002', title: 'White gold bangle', price: '131000.00', item: 'gid://shopify/InventoryItem/12', stock: { [MUM]: 1, [BLR]: 0 } }
  }, adjustCalls: [], rejectCompare: false
}
const slim = v => ({ id: v.id, sku: v.sku, barcode: v.barcode, title: v.title, displayName: 'Bangle - ' + v.title, price: v.price, inventoryQuantity: Object.values(v.stock).reduce((a, b) => a + b, 0),
  image: { url: 'https://img/' + v.id }, selectedOptions: [{ name: 'Metal', value: 'Gold' }], inventoryItem: { id: v.item }, jc: { value: v.jc },
  product: { id: 'gid://shopify/Product/1', title: 'Gold bangle', vendor: 'Timanti', productType: 'Bangle', status: 'ACTIVE', featuredMedia: null } })
const levels = v => ({ nodes: Object.entries(v.stock).map(([loc, n]) => ({ location: { id: loc, name: loc === MUM ? 'Mumbai HQ' : 'Bangalore HSR', isActive: true },
  quantities: [{ name: 'available', quantity: n }, { name: 'committed', quantity: 0 }, { name: 'on_hand', quantity: n }, { name: 'incoming', quantity: 0 }] })) })
const full = x => ({ ...slim(x), inventoryItem: { id: x.item, inventoryLevels: levels(x) } })
const realFetch = global.fetch
global.fetch = async (url, opts) => {
  if (!String(url).includes('rx-shop.myshopify.com')) return realFetch(url, opts)
  const { query, variables: v } = JSON.parse(opts.body)
  let data
  if (query.includes('productVariantsCount')) {   // product list
    const all = Object.values(shop.variants)
    const m = v.q && /sku:([A-Za-z0-9]+)\*/.exec(v.q)
    const hit = v.q ? all.filter(x => m && x.sku.startsWith(m[1])) : all
    data = { productVariants: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: hit.map(full) }, productVariantsCount: { count: hit.length } }
  } else if (query.includes('inventoryAdjustQuantities')) {
    shop.adjustCalls.push(v.input)
    if (shop.rejectCompare && v.input.changes.some(c => 'changeFromQuantity' in c)) return Response.json({ errors: [{ message: "Field 'changeFromQuantity' is not defined on InventoryChangeInput" }] })
    for (const c of v.input.changes) { const x = Object.values(shop.variants).find(z => z.item === c.inventoryItemId); x.stock[c.locationId] = (x.stock[c.locationId] || 0) + c.delta }
    data = { inventoryAdjustQuantities: { inventoryAdjustmentGroup: { id: 'gid://shopify/InventoryAdjustmentGroup/9' }, userErrors: [] } }
  } else if (query.includes('inventoryActivate')) {
    Object.values(shop.variants).find(z => z.item === v.i).stock[v.l] = 0; data = { inventoryActivate: { userErrors: [] } }
  } else if (query.includes('locations(first: 50)')) {
    data = { locations: { nodes: [{ id: MUM, name: 'Mumbai HQ', isActive: true, fulfillsOnlineOrders: true, address: { city: 'Mumbai' } }, { id: BLR, name: 'Bangalore HSR', isActive: true, fulfillsOnlineOrders: true, address: { city: 'Bengaluru' } }] } }
  } else if (query.includes('productVariant(id')) {
    const x = shop.variants[v.id]
    data = { productVariant: x ? { ...slim(x), compareAtPrice: null, taxable: true, createdAt: 'x', updatedAt: 'y', metafields: { nodes: [{ namespace: 'custom', key: 'gold_weight', type: 'number_decimal', value: '12.4' }] },
      inventoryItem: { id: x.item, tracked: true, inventoryLevels: levels(x) },
      product: { id: 'gid://shopify/Product/1', title: 'Gold bangle', handle: 'gold-bangle', vendor: 'Timanti', productType: 'Bangle', status: 'ACTIVE', tags: ['bangle'], descriptionHtml: '<p>Hand made</p>', onlineStoreUrl: null,
        options: [{ name: 'Metal', values: ['Gold'] }], variantsCount: { count: 2 }, featuredMedia: null, media: { nodes: [] }, metafields: { nodes: [] } } } : null }
  } else if (query.includes('nodes(ids')) {
    data = { nodes: v.ids.map(i => shop.variants[i] && full(shop.variants[i])) }
  } else if (query.includes('pageInfo')) {      // index
    data = { productVariants: { pageInfo: { hasNextPage: false }, nodes: Object.values(shop.variants).map(x => ({ id: x.id, sku: x.sku, barcode: x.barcode, jc: { value: x.jc } })) } }
  } else if (query.includes('productVariants(first: 100, query')) {   // sku search
    const m = /sku:([A-Za-z0-9]+)\*/.exec(v.q)
    data = { productVariants: { nodes: Object.values(shop.variants).filter(x => m && x.sku.startsWith(m[1])).map(slim) } }
  } else data = {}
  return Response.json({ data })
}
const app = require('../index')
let server, base
test.before(async () => { server = http.createServer(app); await new Promise(r => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}` })
test.after(() => server.close())
const call = async (m, p, body) => { const r = await fetch(base + p, { method: m, headers: { 'x-ims-key': 'staff-key', 'x-staff-name': 'Asha', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() } }

test('scanning a jewel code (custom.jewel_code) finds the Shopify variant', async () => {
  const r = await call('GET', '/api/ims/shopify/lookup?q=jc-5001')
  assert.equal(r.status, 200); assert.equal(r.body.matched_by, 'jewel_code'); assert.equal(r.body.matches.length, 1)
  assert.equal(r.body.matches[0].id, V1); assert.equal(r.body.matches[0].jewel_code, 'JC-5001')
})
test('a barcode scan finds the variant', async () => {
  const r = await call('GET', '/api/ims/shopify/lookup?q=8901')
  assert.equal(r.body.matched_by, 'barcode'); assert.equal(r.body.matches[0].id, V2)
})
test('searching a SKU like BG00044 lists every matching variant', async () => {
  const r = await call('GET', '/api/ims/shopify/lookup?q=BG00044')
  assert.equal(r.body.matched_by, 'sku'); assert.deepEqual(r.body.matches.map(m => m.id).sort(), [V1, V2])
})
test('unknown code returns no matches, not fake data', async () => {
  const r = await call('GET', '/api/ims/shopify/lookup?q=NOPE999')
  assert.equal(r.status, 200); assert.equal(r.body.matches.length, 0)
})
test('variant details carry product info, metafields and live inventory per location', async () => {
  const r = await call('GET', '/api/ims/shopify/variant?id=' + encodeURIComponent(V1))
  assert.equal(r.status, 200); assert.equal(r.body.product.title, 'Gold bangle'); assert.equal(r.body.variant.jewel_code, 'JC-5001')
  assert.equal(r.body.inventory.find(l => l.location_id === MUM).available, 3)
  assert.ok(r.body.variant.metafields.find(m => m.key === 'custom.gold_weight'))
})
test('locations endpoint suggests Mumbai as From and Bangalore as To', async () => {
  const r = await call('GET', '/api/ims/shopify/locations'); assert.equal(r.body.suggested.from, MUM); assert.equal(r.body.suggested.to, BLR)
})
test('confirming receipt moves stock Mumbai -> Bangalore in Shopify (and activates a location never stocked)', async () => {
  const r = await call('POST', '/api/ims/shopify/receive', { variant_id: V1, from_location_id: MUM, to_location_id: BLR, quantity: 1, request_id: 'req-1' })
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.from.before, 3); assert.equal(r.body.from.after, 2); assert.equal(r.body.to.before, 0); assert.equal(r.body.to.after, 1)
  assert.equal(shop.variants[V1].stock[MUM], 2); assert.equal(shop.variants[V1].stock[BLR], 1)
  const call1 = shop.adjustCalls.at(-1); assert.deepEqual(call1.changes.map(c => c.delta), [-1, 1]); assert.equal(call1.changes[0].changeFromQuantity, 3)
  assert.equal(fake.tables.shopify_receipts.length, 1); assert.equal(fake.tables.shopify_receipts[0].actor, 'Asha'); assert.equal(fake.tables.shopify_receipts[0].to_after, 1)
})
test('the same confirmation sent twice is applied once', async () => {
  const again = await call('POST', '/api/ims/shopify/receive', { variant_id: V1, from_location_id: MUM, to_location_id: BLR, quantity: 1, request_id: 'req-1' })
  assert.equal(again.status, 409); assert.equal(shop.variants[V1].stock[MUM], 2)
})
test('cannot move more than Shopify says is available', async () => {
  const r = await call('POST', '/api/ims/shopify/receive', { variant_id: V2, from_location_id: MUM, to_location_id: BLR, quantity: 5, request_id: 'req-2' })
  assert.equal(r.status, 409); assert.match(r.body.error, /Only 1 available/); assert.equal(shop.variants[V2].stock[MUM], 1)
})
test('falls back when the Shopify API version does not know changeFromQuantity', async () => {
  shop.rejectCompare = true
  const r = await call('POST', '/api/ims/shopify/receive', { variant_id: V2, from_location_id: MUM, to_location_id: BLR, quantity: 1, request_id: 'req-3' })
  shop.rejectCompare = false
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(shop.variants[V2].stock[BLR], 1); assert.equal(shop.variants[V2].stock[MUM], 0)
})
test('input checks', async () => {
  assert.equal((await call('POST', '/api/ims/shopify/receive', { variant_id: V1, from_location_id: MUM, to_location_id: MUM, quantity: 1, request_id: 'x' })).status, 400)
  assert.equal((await call('POST', '/api/ims/shopify/receive', { variant_id: V1, from_location_id: MUM, to_location_id: BLR, quantity: 1 })).status, 400)
  assert.equal((await call('POST', '/api/ims/shopify/receive', { variant_id: V1, from_location_id: MUM, to_location_id: BLR, quantity: 1.5, request_id: 'y' })).status, 400)
})

test('product list returns every variant from Shopify with jewel code, SKU and stock per location', async () => {
  const r = await call('GET', '/api/ims/shopify/products')
  assert.equal(r.status, 200); assert.equal(r.body.total, 2); assert.equal(r.body.source, 'shopify-admin-api')
  const row = r.body.rows.find(x => x.id === V2)
  assert.equal(row.jewel_code, 'JC-5002'); assert.equal(row.sku, 'BG00044|W|18|VS'); assert.equal(row.product.title, 'Gold bangle'); assert.ok(MUM in row.stock)
})
test('product list search by SKU and by jewel code', async () => {
  const a = await call('GET', '/api/ims/shopify/products?q=BG00044'); assert.equal(a.body.rows.length, 2)
  const b = await call('GET', '/api/ims/shopify/products?q=JC-5001'); assert.equal(b.body.rows[0].id, V1); assert.equal(b.body.rows[0].jewel_code, 'JC-5001')
  assert.equal(b.body.rows.length, 1)   // an exact jewel code shows only that variant, never codes that merely start the same
  const c = await call('GET', '/api/ims/shopify/products?q=JC-50'); assert.equal(c.status, 200)   // partial code: falls back to Shopify search, no error
})

test('confirming receipt can simply ADD stock at the chosen location (nothing taken from elsewhere)', async () => {
  const before = { mum: shop.variants[V2].stock[MUM], blr: shop.variants[V2].stock[BLR] }
  const r = await call('POST', '/api/ims/shopify/receive', { variant_id: V2, to_location_id: BLR, quantity: 3, request_id: 'req-add' })
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.from, null); assert.equal(r.body.added, 3)
  assert.equal(r.body.to.before, before.blr); assert.equal(r.body.to.after, before.blr + 3)
  assert.equal(shop.variants[V2].stock[MUM], before.mum)                       // other location untouched
  const c = shop.adjustCalls.at(-1); assert.equal(c.changes.length, 1); assert.equal(c.changes[0].delta, 3); assert.equal(c.name, 'available'); assert.equal(c.reason, 'received')
  assert.equal(fake.tables.shopify_receipts.at(-1).from_location_id, null)
})
test('add-stock needs a receiving location', async () => {
  assert.equal((await call('POST', '/api/ims/shopify/receive', { variant_id: V2, quantity: 1, request_id: 'req-nol' })).status, 400)
})

test('after an "Access denied" the server fetches a fresh token (scopes changed) and the call then works', async () => {
  const shopifyLib = require('../src/lib/shopify'); const config = require('../src/config')
  const saved = { id: config.shopify.clientId, secret: config.shopify.clientSecret }
  config.shopify.clientId = 'cid'; config.shopify.clientSecret = 'sec'
  let tokens = 0
  const prev = global.fetch
  global.fetch = async (url, opts) => {
    if (String(url).includes('/admin/oauth/access_token')) { tokens++; return Response.json({ access_token: 'tok' + tokens, scope: tokens === 1 ? 'read_analytics' : 'read_locations', expires_in: 86399 }) }
    if (String(url).includes('rx-shop.myshopify.com')) {
      const tok = opts.headers['X-Shopify-Access-Token']
      return Response.json(tok === 'tok1' ? { errors: [{ message: 'Access denied for locations field.' }] } : { data: { ok: true } })
    }
    return prev(url, opts)
  }
  try { const r = await shopifyLib.gql('{ locations(first:1){ nodes { id } } }'); assert.equal(r.data.ok, true); assert.equal(tokens, 2) }
  finally { global.fetch = prev; config.shopify.clientId = saved.id; config.shopify.clientSecret = saved.secret }
})

test('a scan still finds the jewel code when leading zeros differ (00151 vs 151 vs 000151)', async () => {
  const mod = require('../src/modules/shopify/receive')
  const old = shop.variants[V1].jc
  shop.variants[V1].jc = '00151'; mod._test.resetIndex()
  try {
    for (const scan of ['00151', '151', '000151']) {
      const r = await call('GET', '/api/ims/shopify/lookup?q=' + scan)
      assert.equal(r.body.matched_by, 'jewel_code', scan); assert.equal(r.body.matches.length, 1, scan); assert.equal(r.body.matches[0].id, V1, scan)
    }
  } finally { shop.variants[V1].jc = old; mod._test.resetIndex() }
})

test('barcode scan (mode=jewel_code) matches ONLY custom.jewel_code - not SKU or Shopify barcode', async () => {
  const ok = await call('GET', '/api/ims/shopify/lookup?mode=jewel_code&q=JC-5001'); assert.equal(ok.body.matches[0].id, V1); assert.equal(ok.body.matched_by, 'jewel_code')
  assert.equal((await call('GET', '/api/ims/shopify/lookup?mode=jewel_code&q=8901')).body.matches.length, 0)        // the Shopify barcode field value
  assert.equal((await call('GET', '/api/ims/shopify/lookup?mode=jewel_code&q=BG00044')).body.matches.length, 0)     // a SKU
  assert.equal((await call('GET', '/api/ims/shopify/lookup?mode=jewel_code&q=*jc-5001*')).body.matches[0].id, V1)   // Code 39 start/stop stars, lower case
})
test('SKU search (mode=sku) matches SKUs only', async () => {
  assert.equal((await call('GET', '/api/ims/shopify/lookup?mode=sku&q=BG00044')).body.matches.length, 2)
  assert.equal((await call('GET', '/api/ims/shopify/lookup?mode=sku&q=JC-5001')).body.matches.length, 0)
})
