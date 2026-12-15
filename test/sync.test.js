process.env.IMS_TEST_ONLY = 'false'   // these tests cover full live behaviour
process.env.SHOPIFY_SYNC_ENABLED = 'true'
process.env.SYNC_LOCATIONS = 'MH-HQ'
const test = require('node:test')
const assert = require('node:assert')
const { useFakeDb, piece } = require('./helpers')

const fake = useFakeDb({
  inventory_locations: [{ location_id: 'MH-HQ', shopify_location_id: 'gid://shopify/Location/1' }, { location_id: 'KA-HSR' }],
  shopify_variants: [{ sku: 'RG00048|PG|18|VVS', inventory_item_id: 'gid://shopify/InventoryItem/7' }],
  inventory_pieces: [piece(), piece({ jewelcode: 'RG00048-002' }), piece({ jewelcode: 'RG00048-003', status: 'allocated' }), piece({ jewelcode: 'RG00048-004', location_id: 'KA-HSR' })]
})
const shopify = require('../src/lib/shopify')
const sync = require('../src/modules/shopify/sync')

test('sync sends the absolute count of AVAILABLE pieces at that location only', async () => {
  const calls = []
  shopify.gql = async (q, v) => { calls.push(v); return { data: { inventorySetQuantities: { userErrors: [] } } } }
  await sync.enqueue('RG00048|PG|18|VVS', 'MH-HQ')
  await sync.enqueue('RG00048|PG|18|VVS', 'MH-HQ')             // duplicate pending job is ignored
  assert.equal(fake.tables.sync_jobs.length, 1)
  await sync.tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].input.quantities[0].quantity, 2)       // 2 available at HQ; allocated + other location excluded
  assert.equal(calls[0].input.ignoreCompareQuantity, true)
  assert.equal(fake.tables.sync_jobs[0].status, 'done')
})

test('sync skips (does not fail) when the SKU or location is not mapped, and retries on Shopify errors', async () => {
  await sync.enqueue('UNKNOWN|X', 'MH-HQ')
  await sync.tick()
  assert.equal(fake.tables.sync_jobs.find(j => j.variant_sku === 'UNKNOWN|X').status, 'skipped')
  shopify.gql = async () => { throw new Error('boom') }
  await sync.enqueue('RG00048|PG|18|VVS', 'MH-HQ')
  await sync.tick()
  const j = fake.tables.sync_jobs.filter(x => x.variant_sku === 'RG00048|PG|18|VVS').pop()
  assert.equal(j.status, 'pending'); assert.equal(j.attempts, 1); assert.match(j.last_error, /boom/)
})

test('locations outside SYNC_LOCATIONS never queue', async () => {
  const before = fake.tables.sync_jobs.length
  await sync.enqueueForChange({ ...piece(), location_id: 'KA-HSR' }, { ...piece(), status: 'allocated', location_id: 'KA-HSR' })
  assert.equal(fake.tables.sync_jobs.length, before)
})
