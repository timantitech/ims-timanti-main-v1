// IMS -> Shopify stock sync (queue + worker + reconciliation)
const db = require('../../../supabase')
const config = require('../../config')
const shopify = require('../../lib/shopify')
const { assertNoUserErrors } = shopify
const gql = (...a) => shopify.gql(...a)
const { STATUS, SHOPIFY_AVAILABLE_STATUSES } = require('../../lib/status')

const now = () => new Date().toISOString()
const shouldSync = loc => config.sync.enabled && !!loc && config.sync.locations.includes(loc)
const countsTowardShopify = s => SHOPIFY_AVAILABLE_STATUSES.includes(s)

async function enqueue(sku, loc) {
  if (!sku || !loc) return
  const { error } = await db.from('sync_jobs').insert({ variant_sku: sku, location_id: loc, status: 'pending' })
  if (error && error.code !== '23505') console.error('enqueue sync failed:', error.message) // 23505 = already pending
}

// Called after every piece change: queue (sku, location) for both the old and the new state.
async function enqueueForChange(before, after) {
  const touches = (before && countsTowardShopify(before.status)) || (after && countsTowardShopify(after.status))
  if (!touches) return
  const keys = new Map()
  for (const p of [before, after]) {
    if (p && p.product_class === 'shopify_receipt') continue    // pieces created by Receive stock never drive the Shopify quantity
    if (p && shouldSync(p.location_id) && p.variant_sku) keys.set(`${p.variant_sku}@${p.location_id}`, p)
  }
  for (const p of keys.values()) await enqueue(p.variant_sku, p.location_id)
}

async function availableCount(sku, loc) {
  const { count, error } = await db.from('inventory_pieces').select('jewelcode', { count: 'exact', head: true })
    .eq('variant_sku', sku).eq('location_id', loc).neq('product_class', 'shopify_receipt').in('status', SHOPIFY_AVAILABLE_STATUSES)
  if (error) throw new Error(error.message)
  return count || 0
}

async function setQuantity(inventoryItemId, shopifyLocationId, quantity, ref, retried = false) {
  const { data } = await gql(
    `mutation($input: InventorySetQuantitiesInput!){
       inventorySetQuantities(input:$input){ inventoryAdjustmentGroup{ id } userErrors{ field message code } } }`,
    { input: { name: 'available', reason: 'correction', ignoreCompareQuantity: true,
      referenceDocumentUri: `gid://timanti-ims/Sync/${ref}`,
      quantities: [{ inventoryItemId, locationId: shopifyLocationId, quantity }] } })
  const errs = data.inventorySetQuantities.userErrors
  if (errs?.length && !retried && errs.some(e => /stocked|activate|not.*location/i.test(e.message))) {
    const act = await gql(
      `mutation($i: ID!, $l: ID!){ inventoryActivate(inventoryItemId:$i, locationId:$l){ userErrors{ field message } } }`,
      { i: inventoryItemId, l: shopifyLocationId })
    assertNoUserErrors(act.data.inventoryActivate.userErrors)
    return setQuantity(inventoryItemId, shopifyLocationId, quantity, ref, true)
  }
  assertNoUserErrors(errs)
}

async function resolveTargets(sku, loc) {
  const [{ data: variant }, { data: location }] = await Promise.all([
    db.from('shopify_variants').select('inventory_item_id').eq('sku', sku).limit(1).maybeSingle(),
    db.from('inventory_locations').select('shopify_location_id').eq('location_id', loc).maybeSingle()
  ])
  return { itemId: variant?.inventory_item_id, shopifyLoc: location?.shopify_location_id }
}

async function processJob(job) {
  const finish = (fields) => db.from('sync_jobs').update({ ...fields, updated_at: now() }).eq('id', job.id)
  try {
    if (!shouldSync(job.location_id)) return finish({ status: 'skipped', last_error: 'Location not enabled for sync' })
    const { itemId, shopifyLoc } = await resolveTargets(job.variant_sku, job.location_id)
    if (!itemId) return finish({ status: 'skipped', last_error: `No Shopify variant cached for SKU ${job.variant_sku} (run the catalogue import)` })
    if (!shopifyLoc) return finish({ status: 'skipped', last_error: `Location ${job.location_id} has no shopify_location_id` })
    const qty = await availableCount(job.variant_sku, job.location_id)   // always the latest truth
    await setQuantity(itemId, shopifyLoc, qty, job.id)
    return finish({ status: 'done', quantity_sent: qty, last_error: null })
  } catch (e) {
    const attempts = job.attempts + 1
    const dead = attempts >= config.sync.maxAttempts
    const delay = Math.min(15 * 60 * 1000, 5000 * 2 ** attempts)
    return finish({ status: dead ? 'failed' : 'pending', attempts, last_error: String(e.message).slice(0, 500),
      next_attempt_at: new Date(Date.now() + delay).toISOString() })
  }
}

let running = false
async function tick() {
  if (running || !config.sync.enabled) return
  running = true
  try {
    // recover jobs stuck in "processing" (server crashed mid-job)
    await db.from('sync_jobs').update({ status: 'pending' }).eq('status', 'processing')
      .lt('updated_at', new Date(Date.now() - 5 * 60 * 1000).toISOString())
    const { data: due } = await db.from('sync_jobs').select('*').eq('status', 'pending')
      .lte('next_attempt_at', now()).order('next_attempt_at').limit(20)
    for (const j of due || []) {
      const { data: claimed } = await db.from('sync_jobs').update({ status: 'processing', updated_at: now() })
        .eq('id', j.id).eq('status', 'pending').select().maybeSingle()
      if (claimed) await processJob(claimed)
    }
  } catch (e) { console.error('sync tick failed:', e.message) } finally { running = false }
}
function startWorker() {
  if (!config.sync.enabled) return console.log('Shopify stock sync is OFF (SHOPIFY_SYNC_ENABLED != true)')
  console.log(`Shopify stock sync ON for locations: ${config.sync.locations.join(', ')}`)
  setInterval(tick, config.sync.intervalMs).unref()
}

// ---------- Reconciliation ----------
async function distinctSkus() {
  const skus = new Set()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('inventory_pieces').select('variant_sku').not('variant_sku', 'is', null).range(from, from + 999)
    if (error) throw new Error(error.message)
    data.forEach(r => skus.add(r.variant_sku))
    if (data.length < 1000) break
  }
  return [...skus]
}

async function reconcile({ fix = false } = {}) {
  const { data: locs } = await db.from('inventory_locations').select('location_id, shopify_location_id')
    .in('location_id', config.sync.locations)
  const mapped = (locs || []).filter(l => l.shopify_location_id)
  const skus = await distinctSkus()
  const variants = []
  for (let i = 0; i < skus.length; i += 200) {
    const { data } = await db.from('shopify_variants').select('sku, inventory_item_id').in('sku', skus.slice(i, i + 200))
    variants.push(...(data || []))
  }
  const itemBySku = new Map(variants.filter(v => v.inventory_item_id).map(v => [v.sku, v.inventory_item_id]))
  const unmatchedSkus = skus.filter(s => !itemBySku.has(s))

  const shopifyQty = new Map()   // `${itemId}@${locGid}` -> qty
  const items = [...new Set(itemBySku.values())]
  for (let i = 0; i < items.length; i += 50) {
    const { data } = await gql(
      `query($ids:[ID!]!){ nodes(ids:$ids){ ... on InventoryItem { id inventoryLevels(first:20){ nodes{
         location{ id } quantities(names:["available"]){ name quantity } } } } } }`, { ids: items.slice(i, i + 50) })
    for (const n of data.nodes || []) {
      for (const lvl of n?.inventoryLevels?.nodes || []) {
        shopifyQty.set(`${n.id}@${lvl.location.id}`, lvl.quantities?.[0]?.quantity ?? 0)
      }
    }
  }
  const mismatches = []
  for (const loc of mapped) {
    for (const [sku, itemId] of itemBySku) {
      const ims = await availableCount(sku, loc.location_id)
      const shop = shopifyQty.get(`${itemId}@${loc.shopify_location_id}`) ?? null
      if (shop === null && ims === 0) continue
      if (shop !== ims) {
        mismatches.push({ sku, location_id: loc.location_id, ims, shopify: shop })
        if (fix) await enqueue(sku, loc.location_id)
      }
    }
  }
  return { checked_locations: mapped.map(l => l.location_id), unmapped_locations: config.sync.locations.filter(c => !mapped.find(l => l.location_id === c)),
    skus_without_shopify_variant: unmatchedSkus.length, mismatches, queued: fix ? mismatches.length : 0 }
}

module.exports = { enqueue, enqueueForChange, availableCount, tick, startWorker, reconcile, processJob, shouldSync }
