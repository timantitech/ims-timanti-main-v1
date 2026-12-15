// "Receive at Bangalore" workflow, 100% on live Shopify data (no database copy of products is used):
//   1. GET  /shopify/lookup?q=   scan a barcode / jewel code (variant metafield custom.jewel_code) or type a SKU such as BG00044
//   2. GET  /shopify/variant?id= full product + variant details + inventory at every Shopify location
//   3. POST /shopify/receive     staff confirm the piece arrived: the quantity is ADDED to the chosen Shopify location
//                                (optionally also taken from another location, e.g. Mumbai -> Bangalore)
const express = require('express')
const db = require('../../../supabase')
const config = require('../../config')
const shopify = require('../../lib/shopify')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { normalizeCode, toGid, designFromSku } = require('../../lib/codes')
const { auth } = require('../../lib/auth')

const router = express.Router()
const gql = (...a) => shopify.gql(...a)
const now = () => new Date().toISOString()

// ------------------------------------------------------------------ queries
const SUMMARY = `id sku barcode title displayName price inventoryQuantity image { url }
  selectedOptions { name value } inventoryItem { id }
  product { id title vendor productType status featuredMedia { preview { image { url } } } }
  jc: metafield(namespace: $ns, key: $k) { value }`

const SEARCH_Q = `query($q: String!, $ns: String!, $k: String!) { productVariants(first: 100, query: $q) { nodes { ${SUMMARY} } } }`

const INDEX_Q = `query($cursor: String, $ns: String!, $k: String!) {
  productVariants(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor }
    nodes { id sku barcode jc: metafield(namespace: $ns, key: $k) { value } } } }`

// Gati ID (custom.gati_id) is a PRODUCT-level metafield: it is the number inside the printed tag barcode
const GATI_Q = `query($cursor: String, $gns: String!, $gk: String!) {
  products(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id g: metafield(namespace: $gns, key: $gk) { value } } } }`
const PRODUCT_VARIANTS_Q = `query($p: [ID!]!) { nodes(ids: $p) { ... on Product { id variants(first: 100) { nodes { id } } } } }`
const gatiVars = () => ({ gns: config.shopify.gatiMetafield.namespace, gk: config.shopify.gatiMetafield.key })

const DETAIL_Q = `query($id: ID!, $ns: String!, $k: String!) {
  productVariant(id: $id) {
    id sku barcode title displayName price compareAtPrice taxable createdAt updatedAt
    selectedOptions { name value }
    image { url altText }
    jc: metafield(namespace: $ns, key: $k) { value }
    metafields(first: 40) { nodes { namespace key type value } }
    inventoryItem { id tracked inventoryLevels(first: 50) { nodes {
      location { id name isActive }
      quantities(names: ["available", "committed", "on_hand", "incoming"]) { name quantity } } } }
    product { id title handle vendor productType status tags descriptionHtml onlineStoreUrl
      options { name values }
      variantsCount { count }
      featuredMedia { preview { image { url } } }
      media(first: 8) { nodes { preview { image { url altText } } } }
      metafields(first: 40) { nodes { namespace key type value } } } } }`

const LOCATIONS_Q = `{ locations(first: 50) { nodes { id name isActive fulfillsOnlineOrders address { city province } } } }`

const mfVars = () => ({ ns: config.shopify.jewelMetafield.namespace, k: config.shopify.jewelMetafield.key })
const stripHtml = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const levelQty = (lvl, name) => (lvl.quantities || []).find(q => q.name === name)?.quantity ?? 0

// ------------------------------------------------------------------ in-memory index of live Shopify variants
// Shopify cannot search variants by a metafield value, so the jewel codes are read from Shopify itself and kept in memory
// for a few minutes. A miss re-reads Shopify (at most every 30 s) so a variant created a minute ago is still found.
const INDEX_TTL = 5 * 60 * 1000, MISS_REFRESH = 30 * 1000
let index = null, indexLoading = null
const keyOf = s => normalizeCode(s)
// digits-only codes compare without leading zeros, so a scan of 151 or 000151 still finds the code 00151
const numKey = s => { const c = normalizeCode(s); return /^\d+$/.test(c) && c.replace(/^0+/, '') ? c.replace(/^0+/, '') : null }

async function buildIndex() {
  const byCode = new Map(), byCodeNum = new Map(), byBarcode = new Map(), bySku = new Map(), byGati = new Map(), codeInfo = new Map()
  const push = (m, k, id) => { if (!k) return; const a = m.get(k) || []; if (!a.includes(id)) a.push(id); m.set(k, a) }
  let cursor = null, total = 0
  for (;;) {
    const { data } = await gql(INDEX_Q, { ...mfVars(), cursor })
    for (const v of data.productVariants.nodes) {
      total++
      push(byCode, keyOf(v.jc?.value), v.id)
      if (keyOf(v.jc?.value)) { const k = keyOf(v.jc.value), e = codeInfo.get(k) || { code: String(v.jc.value).trim(), variants: 0, skus: [] }; e.variants++; if (e.skus.length < 3 && v.sku) e.skus.push(v.sku); codeInfo.set(k, e) }
      push(byCodeNum, numKey(v.jc?.value), v.id)
      push(byBarcode, keyOf(v.barcode), v.id)
      push(bySku, keyOf(v.sku), v.id)
    }
    if (!data.productVariants.pageInfo.hasNextPage) break
    cursor = data.productVariants.pageInfo.endCursor
  }
  try {   // product-level Gati ID -> product ids (cheap: one small row per product)
    let c = null
    for (;;) {
      const { data } = await gql(GATI_Q, { cursor: c, ...gatiVars() })
      const pr = data?.products; if (!pr) break
      for (const n of pr.nodes) push(byGati, keyOf(n.g?.value), n.id)
      if (!pr.pageInfo.hasNextPage) break
      c = pr.pageInfo.endCursor
    }
  } catch (e) { console.warn('[receive] could not read product Gati IDs:', e.message) }
  return { at: Date.now(), total, byCode, byCodeNum, byBarcode, bySku, byGati, codeInfo }
}
function rebuildIndex() {
  indexLoading = indexLoading || buildIndex().then(i => { index = i; return i }).finally(() => { indexLoading = null })
  return indexLoading
}
// Speed: an old copy is returned at once and refreshed in the background (only the very first read waits).
// A lookup that missed (force) still waits for a fresh read, so a variant created a minute ago is found.
async function getIndex(force = false) {
  if (!index) return rebuildIndex()
  if (force && Date.now() - index.at > MISS_REFRESH) return rebuildIndex()
  if (Date.now() - index.at > INDEX_TTL) rebuildIndex().catch(e => console.warn('[receive] background index refresh failed:', e.message))
  return index
}
const resetIndex = () => { index = null }

// ------------------------------------------------------------------ lookup
const slim = v => ({
  id: v.id, sku: v.sku || null, barcode: v.barcode || null, jewel_code: v.jc?.value || null, title: v.displayName || v.title,
  price: v.price, options: (v.selectedOptions || []).filter(o => o.name !== 'Title'),
  image: v.image?.url || v.product?.featuredMedia?.preview?.image?.url || null,
  product: { id: v.product?.id, title: v.product?.title, vendor: v.product?.vendor, type: v.product?.productType, status: v.product?.status },
  total_inventory: v.inventoryQuantity ?? null
})

async function summariesByIds(ids) {
  if (!ids.length) return []
  const out = []     // a design can have 100+ variants sharing one jewel code: read them all, 100 per request
  for (let i = 0; i < ids.length && i < 500; i += 100) {
    const { data } = await gql(`query($ids: [ID!]!, $ns: String!, $k: String!) { nodes(ids: $ids) { ... on ProductVariant { ${SUMMARY} } } }`, { ids: ids.slice(i, i + 100), ...mfVars() })
    out.push(...(data.nodes || []).filter(Boolean).map(slim))
  }
  return out
}

// every variant of the products whose Gati ID (custom.gati_id, the tag barcode) matches
async function variantsOfGati(idx, code) {
  const pids = idx.byGati?.get(code); if (!pids?.length) return null
  const { data } = await gql(PRODUCT_VARIANTS_Q, { p: pids.slice(0, 20) })
  const ids = (data?.nodes || []).filter(Boolean).flatMap(n => n.variants.nodes.map(v => v.id))
  return ids.length ? ids : null
}

// mode "jewel_code": what a barcode scan sends - matches ONLY the variant metafield custom.jewel_code
// mode "sku":        typed SKU search (exact SKU, or every SKU that starts with it such as BG00001)
// mode "auto":       the top search box - jewel code first, then barcode / SKU
async function lookup(raw, mode = 'auto') {
  let text = String(raw ?? '').trim()
  if (/^https?:\/\//i.test(text)) text = text.split(/[?#]/)[0].split('/').filter(Boolean).pop() || ''
  const q = text.replace(/\*/g, '').trim()
  if (!q) throw new HttpError(400, 'Scan a barcode or type a SKU / jewel code')
  const code = normalizeCode(q)

  let idx = await getIndex(false)
  const num = numKey(code)
  if (mode === 'jewel_code') {
    const byCode = () => idx.byCode.get(code) || (num && idx.byCodeNum.get(num)) || null
    let ids = byCode()
    if (!ids) { idx = await getIndex(true); ids = byCode() }
    if (ids) return { matched_by: 'jewel_code', matches: await summariesByIds(ids) }
    const g = await variantsOfGati(idx, code)    // the printed tag barcode holds the Gati ID (product-level custom.gati_id)
    return { matched_by: g ? 'gati_id' : null, matches: g ? await summariesByIds(g) : [] }
  }

  // 1. exact jewel code (variant metafield), barcode or SKU, from live Shopify
  const exact = () => (mode === 'sku' ? idx.bySku.get(code) : idx.byCode.get(code) || idx.byBarcode.get(code) || idx.bySku.get(code) || (num && idx.byCodeNum.get(num)))
  let ids = exact()
  if (!ids) { idx = await getIndex(true); ids = exact() }
  if (!ids && mode !== 'sku') { const g = await variantsOfGati(idx, code); if (g) return { matched_by: 'gati_id', matches: await summariesByIds(g) } }
  if (ids) {
    const how = mode === 'sku' ? 'sku' : idx.byCode.get(code) || (!idx.byBarcode.get(code) && !idx.bySku.get(code) && num && idx.byCodeNum.get(num)) ? 'jewel_code' : idx.byBarcode.get(code) ? 'barcode' : 'sku'
    return { matched_by: how, matches: await summariesByIds(ids) }
  }

  // 2. SKU / design code such as BG00044 -> every variant whose SKU starts with it (live Shopify search)
  const safe = /^[A-Za-z0-9._\/-]+$/.test(q)
  const query = safe ? `sku:${q}*` : `sku:"${q.replace(/["\\]/g, '')}"`
  const { data } = await gql(SEARCH_Q, { q: query, ...mfVars() })
  let matches = data.productVariants.nodes.map(slim)
  if (matches.length) return { matched_by: 'sku', matches }

  // 3. SKU prefix from the live index (covers case differences and SKUs Shopify's search tokenises differently)
  const hits = [...idx.bySku.entries()].filter(([k]) => k.startsWith(code)).flatMap(([, v]) => v)
  if (hits.length) return { matched_by: 'sku', matches: await summariesByIds([...new Set(hits)]) }
  return { matched_by: null, matches: [] }
}

router.get('/lookup', asyncHandler(async (req, res) => {
  const mode = ['jewel_code', 'sku'].includes(req.query.mode) ? req.query.mode : 'auto'
  const r = await lookup(req.query.q, mode)
  let diag
  if (!r.matches.length) {   // explain a miss: what Shopify actually returned for the jewel code metafield
    const idx = await getIndex(false), q = normalizeCode(String(req.query.q || ''))
    const codes = [...idx.byCode.keys()]
    diag = { metafield: `${mfVars().ns}.${mfVars().k}`, variants_read: idx.total, variants_with_code: [...idx.byCode.values()].reduce((a, v) => a + v.length, 0), distinct_codes: codes.length, gati_ids: idx.byGati?.size || 0, gati_field: `${gatiVars().gns}.${gatiVars().gk}`,
      sample_codes: codes.slice(0, 8), similar: q ? codes.filter(c => c !== q && (c.includes(q) || q.includes(c))).slice(0, 8) : [], read_at: new Date(idx.at).toISOString() }
  }
  res.json({ success: true, query: String(req.query.q || '').trim(), ...r, diag, source: 'shopify-admin-api', fetched_at: now() })
}))

// ------------------------------------------------------------------ live product list (every variant in Shopify)
const LIST_FIELDS = `id sku barcode title displayName price inventoryQuantity image { url } selectedOptions { name value }
  product { id title vendor productType status featuredMedia { preview { image { url } } } }
  jc: metafield(namespace: $ns, key: $k) { value }
  inventoryItem { id inventoryLevels(first: 25) { nodes { location { id } quantities(names: ["available"]) { name quantity } } } }`
const LIST_Q = `query($first: Int!, $after: String, $q: String, $ns: String!, $k: String!) {
  productVariants(first: $first, after: $after, query: $q) { pageInfo { hasNextPage endCursor } nodes { ${LIST_FIELDS} } }
  productVariantsCount(query: $q, limit: null) { count } }`
const BYID_Q = `query($ids: [ID!]!, $ns: String!, $k: String!) { nodes(ids: $ids) { ... on ProductVariant { ${LIST_FIELDS} } } }`

const rowOf = v => ({ ...slim(v), stock: Object.fromEntries((v.inventoryItem?.inventoryLevels?.nodes || []).map(l => [l.location.id, levelQty(l, 'available')])) })

router.get('/products', asyncHandler(async (req, res) => {
  const first = Math.min(Math.max(parseInt(req.query.size, 10) || 50, 1), 100)
  const text = String(req.query.q || '').replace(/\*/g, '').trim()
  const after = req.query.cursor ? String(req.query.cursor) : null
  let query = null, pinned = [], exactOnly = false
  if (text) {
    const code = normalizeCode(text)
    if (!after) {   // jewel codes / barcodes cannot be searched in Shopify directly: use the live index, first page only
      let idx = await getIndex(false)
      const find = () => { const ids = new Set(); for (const m of [idx.byCode, idx.byBarcode]) { if (m.get(code)) m.get(code).forEach(i => ids.add(i)) } return ids }
      let ids = find()
      if (!ids.size) { idx = await getIndex(true); ids = find() }
      if (ids.size) {   // an exact jewel code / barcode wins: show only those variants, never codes that merely start with the same digits
        const all = [...ids]; exactOnly = true
        for (let i = 0; i < all.length && i < 500; i += 100) {
          const { data } = await gql(BYID_Q, { ids: all.slice(i, i + 100), ...mfVars() })
          pinned.push(...(data.nodes || []).filter(Boolean).map(rowOf))
        }
      }
    }
    const safe = /^[A-Za-z0-9._\/-]+$/.test(text)
    query = safe ? `sku:${text}* OR barcode:${text} OR ${text}` : /\s/.test(text) && !/[|"\\]/.test(text) ? text : `sku:"${text.replace(/["\\]/g, '')}"`
  }
  if (exactOnly) return res.json({ success: true, rows: pinned, total: pinned.length, has_next: false, next_cursor: null, source: 'shopify-admin-api', fetched_at: now() })
  const { data } = await gql(LIST_Q, { first, after, q: query, ...mfVars() })
  const seen = new Set(pinned.map(r => r.id))
  const rows = [...pinned, ...data.productVariants.nodes.map(rowOf).filter(r => !seen.has(r.id))]
  res.json({ success: true, rows, total: Math.max(data.productVariantsCount?.count ?? 0, rows.length), has_next: data.productVariants.pageInfo.hasNextPage,
    next_cursor: data.productVariants.pageInfo.endCursor, source: 'shopify-admin-api', fetched_at: now() })
}))

// ------------------------------------------------------------------ details
async function loadDetail(id) {
  const { data } = await gql(DETAIL_Q, { id: toGid('ProductVariant', id), ...mfVars() })
  const v = data.productVariant
  if (!v) throw new HttpError(404, 'That variant no longer exists in Shopify')
  const mf = list => (list?.nodes || []).map(m => ({ key: `${m.namespace}.${m.key}`, type: m.type, value: m.value }))
  const levels = (v.inventoryItem?.inventoryLevels?.nodes || []).map(l => ({
    location_id: l.location.id, location_name: l.location.name, active: l.location.isActive,
    available: levelQty(l, 'available'), committed: levelQty(l, 'committed'), on_hand: levelQty(l, 'on_hand'), incoming: levelQty(l, 'incoming') }))
  return {
    variant: { id: v.id, sku: v.sku || null, barcode: v.barcode || null, jewel_code: v.jc?.value || null, title: v.displayName || v.title, price: v.price, compare_at_price: v.compareAtPrice,
      options: v.selectedOptions || [], image: v.image?.url || null, created_at: v.createdAt, updated_at: v.updatedAt, metafields: mf(v.metafields),
      inventory_item_id: v.inventoryItem?.id, tracked: v.inventoryItem?.tracked },
    product: { id: v.product.id, title: v.product.title, handle: v.product.handle, vendor: v.product.vendor, type: v.product.productType, status: v.product.status,
      tags: v.product.tags || [], description: stripHtml(v.product.descriptionHtml), url: v.product.onlineStoreUrl, options: v.product.options || [],
      variants_count: v.product.variantsCount?.count ?? null,
      images: (v.product.media?.nodes || []).map(m => m.preview?.image?.url).filter(Boolean), metafields: mf(v.product.metafields) },
    inventory: levels
  }
}

router.get('/variant', asyncHandler(async (req, res) => {
  if (!req.query.id) throw new HttpError(400, 'id is required')
  res.json({ success: true, ...(await loadDetail(req.query.id)), source: 'shopify-admin-api', fetched_at: now() })
}))

// ------------------------------------------------------------------ locations
// Every jewel code currently in Shopify (custom.jewel_code on variants), with live counts. Read-only.
router.get('/jewel-codes', asyncHandler(async (req, res) => {
  const idx = await getIndex(req.query.refresh === '1')
  const q = String(req.query.q || '').trim().toLowerCase(), limit = Math.min(parseInt(req.query.limit) || 100, 300), offset = Math.max(parseInt(req.query.offset) || 0, 0)
  let rows = [...(idx.codeInfo || new Map()).values()]
  if (q) rows = rows.filter(r => r.code.toLowerCase().includes(q) || r.skus.some(x => x.toLowerCase().includes(q)))
  rows.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
  const withCode = [...(idx.codeInfo || new Map()).values()].reduce((a, r) => a + r.variants, 0)
  res.json({ success: true, variants_total: idx.total, variants_with_code: withCode, variants_without_code: idx.total - withCode, distinct_codes: (idx.codeInfo || new Map()).size,
    gati_products: idx.byGati?.size || 0, total: rows.length, rows: rows.slice(offset, offset + limit), has_next: offset + limit < rows.length,
    metafield: `${mfVars().ns}.${mfVars().k}`, read_at: new Date(idx.at).toISOString(), source: 'shopify-admin-api' })
}))

router.get('/locations', asyncHandler(async (req, res) => {
  const { data } = await gql(LOCATIONS_Q)
  const locations = data.locations.nodes.filter(l => l.isActive).map(l => ({ id: l.id, name: l.name, city: l.address?.city || null, fulfils_online: l.fulfillsOnlineOrders }))
  const pick = (setting, re) => {
    if (setting) { const s = setting.toLowerCase(); return locations.find(l => l.id === setting || l.name.toLowerCase().includes(s))?.id || null }
    return locations.find(l => re.test(`${l.name} ${l.city || ''}`))?.id || null
  }
  res.json({ success: true, locations, suggested: {
    from: pick(config.receive.from, /mumbai|bombay|\bhq\b/i),
    to: pick(config.receive.to, /bangalore|bengaluru|\bhsr\b/i) } })
}))

// ------------------------------------------------------------------ stock per Shopify location (read-only)
const QTY = 'quantities(names: ["available", "committed", "on_hand"]) { name quantity }'
const LOC_TOTALS_Q = `query($id: ID!, $cursor: String) { location(id: $id) { inventoryLevels(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { ${QTY} } } } }`
const LOC_ITEMS_Q = `query($id: ID!, $cursor: String, $ns: String!, $k: String!) { location(id: $id) { inventoryLevels(first: 50, after: $cursor) { pageInfo { hasNextPage endCursor }
  nodes { ${QTY} item { id variant { id sku title product { title } jc: metafield(namespace: $ns, key: $k) { value } } } } } } }`
const qtyOf = (nodes, name) => (nodes || []).find(q => q.name === name)?.quantity || 0
let locCache = null, locLoading = null
const LOC_TTL = 120e3
// Speed: same as the index - the last totals are returned at once and refreshed in the background.
async function locationTotals(force) {
  const reload = () => (locLoading = locLoading || readLocationTotals().finally(() => { locLoading = null }))
  if (!locCache || force) return reload()
  if (Date.now() - locCache.at > LOC_TTL) reload().catch(e => console.warn('[receive] background stock refresh failed:', e.message))
  return locCache
}
async function readLocationTotals() {
  const { data } = await gql(LOCATIONS_Q)
  const locs = data.locations.nodes.filter(l => l.isActive)
  const { data: mapped } = await db.from('inventory_locations').select('location_id, shopify_location_id')
  const imsBy = new Map((mapped || []).filter(m => m.shopify_location_id).map(m => [m.shopify_location_id, m.location_id]))
  const out = await Promise.all(locs.map(async l => {
    const t = { id: l.id, name: l.name, city: l.address?.city || null, ims_location: imsBy.get(l.id) || null, available: 0, committed: 0, on_hand: 0, variants_stocked: 0, variants_tracked: 0 }
    let cursor = null
    for (let page = 0; page < 200; page++) {      // 250 variants per request
      const { data: d } = await gql(LOC_TOTALS_Q, { id: l.id, cursor })
      const lv = d.location?.inventoryLevels; if (!lv) break
      for (const n of lv.nodes) { const a = qtyOf(n.quantities, 'available'); t.available += a; t.committed += qtyOf(n.quantities, 'committed'); t.on_hand += qtyOf(n.quantities, 'on_hand'); t.variants_tracked++; if (a > 0 || qtyOf(n.quantities, 'on_hand') > 0) t.variants_stocked++ }
      if (!lv.pageInfo.hasNextPage) break
      cursor = lv.pageInfo.endCursor
    }
    return t
  }))
  locCache = { at: Date.now(), locations: out }
  return locCache
}
router.get('/location-stock', asyncHandler(async (req, res) => {
  const c = await locationTotals(req.query.refresh === '1')
  res.json({ success: true, locations: c.locations, read_at: new Date(c.at).toISOString(), source: 'shopify-admin-api' })
}))
// the variants that have stock at one location (zero rows are skipped), 50 per page; ?q= filters by jewel code / SKU / product
router.get('/location-items', asyncHandler(async (req, res) => {
  const id = String(req.query.location_id || ''); if (!/^gid:\/\/shopify\/Location\/\d+$/.test(id)) throw new HttpError(400, 'location_id is required')
  const q = String(req.query.q || '').trim().toLowerCase()      // optional search by jewel code, SKU or product name
  let cursor = req.query.cursor || null, rows = [], hasNext = false
  for (let page = 0; page < 8 && rows.length < 50; page++) {
    const { data } = await gql(LOC_ITEMS_Q, { id, cursor, ...mfVars() })
    const lv = data.location?.inventoryLevels; if (!lv) break
    for (const n of lv.nodes) {
      const r = { available: qtyOf(n.quantities, 'available'), committed: qtyOf(n.quantities, 'committed'), on_hand: qtyOf(n.quantities, 'on_hand') }
      if (!r.available && !r.committed && !r.on_hand) continue
      const v = n.item?.variant
      if (q && ![v?.jc?.value, v?.sku, v?.product?.title, v?.title].join(' ').toLowerCase().includes(q)) continue
      rows.push({ variant_id: v?.id || null, sku: v?.sku || null, variant: v?.title || null, product: v?.product?.title || null, jewel_code: v?.jc?.value || null, ...r })
    }
    hasNext = lv.pageInfo.hasNextPage; cursor = lv.pageInfo.endCursor
    if (!hasNext) break
  }
  res.json({ success: true, rows, has_next: hasNext, cursor: hasNext ? cursor : null })
}))

// ------------------------------------------------------------------ IMS copy of Shopify stock (table shopify_location_stock, migration 006)
// Shopify stays the source of truth. These rows only store the numbers Shopify itself reported, per variant per location.
const STOCK_T = 'shopify_location_stock', STOCK_KEY = 'shopify_variant_id,shopify_location_id'
async function imsLocationMap() {
  const { data } = await db.from('inventory_locations').select('location_id, shopify_location_id')
  return new Map((data || []).filter(m => m.shopify_location_id).map(m => [m.shopify_location_id, m.location_id]))
}
async function mirrorVariant(variant, product, levels) {   // after a receive: save what Shopify now says for this variant at every location
  const imsBy = await imsLocationMap(), at = now()
  const rows = levels.filter(l => l.active !== false).map(l => ({ shopify_variant_id: variant.id, shopify_location_id: l.location_id, location_name: l.location_name, ims_location_id: imsBy.get(l.location_id) || null,
    sku: variant.sku, jewel_code: variant.jewel_code, product_title: product.title, variant_title: variant.title, available: l.available, committed: l.committed, on_hand: l.on_hand, updated_at: at }))
  if (!rows.length) return false
  const { error } = await db.from(STOCK_T).upsert(rows, { onConflict: STOCK_KEY })
  if (error) { console.warn(`${STOCK_T} not available (run db/migrations/006):`, error.message); return false }
  return true
}
const LOC_SYNC_Q = `query($id: ID!, $cursor: String, $ns: String!, $k: String!) { location(id: $id) { inventoryLevels(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor }
  nodes { ${QTY} item { variant { id sku title product { title } jc: metafield(namespace: $ns, key: $k) { value } } } } } } }`
// Every received unit also becomes one row in the IMS pieces table (inventory_pieces), status "available", at the IMS location mapped to the Shopify location.
// product_class "shopify_receipt" marks these rows: the Shopify stock sync (sync.js) ignores them, so they can never overwrite the real Shopify quantity.
async function recordReceivedPieces(variant, product, toShopifyLocId, quantity, actor) {
  const imsLoc = (await imsLocationMap()).get(toShopifyLocId) || null
  const base = normalizeCode(variant.jewel_code) || designFromSku(variant.sku) || String(variant.sku || 'ITEM')
  const { data: ex, error: e1 } = await db.from('inventory_pieces').select('jewelcode').like('jewelcode', `${base}-%`)
  if (e1) throw new Error(e1.message)
  let next = (ex || []).reduce((m, r) => Math.max(m, Number(/-(\d+)$/.exec(r.jewelcode)?.[1] || 0)), 0)
  const at = now(), rows = []
  for (let i = 0; i < quantity; i++) rows.push({ jewelcode: `${base}-${String(++next).padStart(3, '0')}`, variant_sku: variant.sku || null, variant_price: Number(variant.price) || 0,
    location_id: imsLoc, status: 'available', product_class: 'shopify_receipt', class_physical: true, code_status: 'verified', design_code: designFromSku(variant.sku) || null,
    shopify_product_id: product?.id || null, shopify_variant_id: variant.id, received_at: at, received_by: actor || null, created_at: at, updated_at: at })
  const { error } = await db.from('inventory_pieces').insert(rows)
  if (error) throw new Error(error.message)
  await db.from('inventory_events').insert(rows.map(r => ({ jewelcode: r.jewelcode, action: 'receive', source: 'shopify-receive', metadata: { actor: actor || null, shopify_location_id: toShopifyLocId }, timestamp: at })))   // history; best effort
  return { created: rows.length, ims_location: imsLoc, first: rows[0].jewelcode, last: rows.at(-1).jewelcode }
}

// What the IMS database holds (table shopify_location_stock): totals per location, plus a searchable list of variants. Filled by every confirmed receive and by "Save to IMS database".
router.get('/ims-stock', asyncHandler(async (req, res) => {
  const lim = Math.min(Math.max(parseInt(req.query.limit ?? 50, 10) || 0, 0), 200), off = Math.max(parseInt(req.query.offset, 10) || 0, 0)
  const loc = String(req.query.location_id || ''), q = String(req.query.q || '').trim().toLowerCase()
  let all = [], from = 0
  for (;;) {                                  // read the table in pages of 1000
    const { data, error } = await db.from(STOCK_T).select('*').range(from, from + 999)
    if (error) throw new HttpError(409, `The IMS stock table is not ready. Run db/migrations/006_shopify_location_stock.sql in the Supabase SQL editor. (${error.message})`)
    all = all.concat(data || []); if (!data || data.length < 1000) break; from += 1000
  }
  const totals = new Map()
  for (const r of all) { const t = totals.get(r.shopify_location_id) || { id: r.shopify_location_id, name: r.location_name, ims_location: r.ims_location_id, available: 0, committed: 0, on_hand: 0, variants: 0 }
    t.available += r.available || 0; t.committed += r.committed || 0; t.on_hand += r.on_hand || 0; if ((r.available || 0) > 0 || (r.on_hand || 0) > 0) t.variants++; totals.set(r.shopify_location_id, t) }
  const onlyStock = req.query.stock === '1'      // ?stock=1: hide variants with nothing in stock at that location
  const hit = all.filter(r => (!loc || r.shopify_location_id === loc) && (!onlyStock || (r.available || 0) > 0 || (r.on_hand || 0) > 0 || (r.committed || 0) > 0) && (!q || [r.jewel_code, r.sku, r.product_title, r.variant_title].join(' ').toLowerCase().includes(q)))
    .sort((a, z) => String(z.updated_at || '').localeCompare(String(a.updated_at || '')))
  const rows = lim ? hit.slice(off, off + lim) : []
  res.json({ success: true, locations: [...totals.values()], rows, total: hit.length, has_next: off + rows.length < hit.length, rows_in_table: all.length, source: 'ims-database' })
}))

// Admin button: copy the current Shopify stock of every variant at every active location into the table
router.post('/location-stock/sync', auth('admin'), asyncHandler(async (req, res) => {
  const { data } = await gql(LOCATIONS_Q), locs = data.locations.nodes.filter(l => l.isActive), imsBy = await imsLocationMap(), started = now()
  let saved = 0; const per = []
  for (const l of locs) {
    let cursor = null, n = 0
    for (let page = 0; page < 400; page++) {
      const { data: d } = await gql(LOC_SYNC_Q, { id: l.id, cursor, ...mfVars() })
      const lv = d.location?.inventoryLevels; if (!lv) break
      const rows = lv.nodes.filter(x => x.item?.variant?.id).map(x => { const v = x.item.variant; return { shopify_variant_id: v.id, shopify_location_id: l.id, location_name: l.name, ims_location_id: imsBy.get(l.id) || null,
        sku: v.sku || null, jewel_code: v.jc?.value || null, product_title: v.product?.title || null, variant_title: v.title || null,
        available: qtyOf(x.quantities, 'available'), committed: qtyOf(x.quantities, 'committed'), on_hand: qtyOf(x.quantities, 'on_hand'), updated_at: now() } })
      if (rows.length) {
        const { error } = await db.from(STOCK_T).upsert(rows, { onConflict: STOCK_KEY })
        if (error) throw new HttpError(409, `The table ${STOCK_T} is missing or not writable. Run db/migrations/006_shopify_location_stock.sql in the Supabase SQL editor first. (${error.message})`)
        n += rows.length
      }
      if (!lv.pageInfo.hasNextPage) break
      cursor = lv.pageInfo.endCursor
    }
    await db.from(STOCK_T).delete().eq('shopify_location_id', l.id).lt('updated_at', started)    // variants no longer stocked at this location
    per.push({ location: l.name, rows: n }); saved += n
  }
  res.json({ success: true, saved, locations: per, saved_at: now() })
}))

// ------------------------------------------------------------------ receive (add stock at a location, optionally taking it from another)
const recent = new Map()    // request_id -> time, so a double click is blocked even when the audit table is missing
const claimed = id => { for (const [k, t] of recent) if (Date.now() - t > 3600e3) recent.delete(k); if (recent.has(id)) return false; recent.set(id, Date.now()); return true }

// KA-TEST testing mode: only Shopify locations mapped to test locations in inventory_locations may be changed.
async function assertAllowed(ids) {
  if (!config.testOnly) return
  const { data, error } = await db.from('inventory_locations').select('shopify_location_id').eq('is_test', true)
  if (error) throw new Error(error.message)
  const ok = new Set((data || []).map(l => l.shopify_location_id).filter(Boolean))
  if (ids.some(id => !ok.has(id))) {
    throw new HttpError(403, 'KA-TEST testing mode is ON, so live Shopify stock cannot be changed. To add real stock in Shopify, set IMS_TEST_ONLY=false in Render > Environment and redeploy.')
  }
}

async function adjust(variant, fromLvl, toLvl, qty, ref, withCompare = true) {
  const ch = (lvl, delta) => ({ inventoryItemId: variant.inventory_item_id, locationId: lvl.location_id, delta, ...(withCompare ? { changeFromQuantity: lvl.available } : {}) })
  const changes = fromLvl ? [ch(fromLvl, -qty), ch(toLvl, qty)] : [ch(toLvl, qty)]
  const { data } = await gql(
    `mutation($input: InventoryAdjustQuantitiesInput!){ inventoryAdjustQuantities(input: $input){
       inventoryAdjustmentGroup{ id createdAt } userErrors{ field message code } } }`,
    { input: { name: 'available', reason: fromLvl ? 'movement_received' : 'received', referenceDocumentUri: `gid://timanti-ims/Receive/${ref}`, changes } })
  return data.inventoryAdjustQuantities
}

router.post('/receive', asyncHandler(async (req, res) => {
  const { variant_id, from_location_id, to_location_id } = req.body
  const quantity = Number(req.body.quantity ?? 1)
  const requestId = String(req.body.request_id || '').trim()
  if (!variant_id || !to_location_id) throw new HttpError(400, 'variant_id and to_location_id (the location receiving the stock) are required')
  if (!requestId) throw new HttpError(400, 'request_id is required (prevents the same confirmation being applied twice)')
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) throw new HttpError(400, 'Quantity must be a whole number from 1 to 1000')
  if (from_location_id && from_location_id === to_location_id) throw new HttpError(400, 'The location to take stock from must be different from the receiving location')
  await assertAllowed([to_location_id, from_location_id].filter(Boolean))
  if (!claimed(requestId)) throw new HttpError(409, 'This confirmation was already submitted')

  try {
    const d = await loadDetail(variant_id)
    if (!d.variant.inventory_item_id) throw new HttpError(409, 'This variant has no inventory item in Shopify')
    if (d.variant.tracked === false) throw new HttpError(409, 'Inventory tracking is switched off for this product in Shopify, so there is no stock to move. Turn on "Track quantity" first.')
    let from = null
    if (from_location_id) {   // optional: also take the quantity out of another location (e.g. Mumbai)
      from = d.inventory.find(l => l.location_id === from_location_id)
      if (!from) throw new HttpError(409, 'This product is not stocked at the location you are taking it from in Shopify')
      if (from.available < quantity) throw new HttpError(409, `Only ${from.available} available at ${from.location_name} in Shopify - cannot take ${quantity}`)
    }
    let to = d.inventory.find(l => l.location_id === to_location_id)
    if (!to) {    // first stock at this location: start tracking it there at 0
      const act = await gql(`mutation($i: ID!, $l: ID!){ inventoryActivate(inventoryItemId: $i, locationId: $l){ userErrors{ field message } } }`,
        { i: d.variant.inventory_item_id, l: to_location_id })
      shopify.assertNoUserErrors(act.data.inventoryActivate.userErrors)
      to = { location_id: to_location_id, location_name: null, available: 0 }
    }

    // audit row first: its unique request_id blocks duplicates across restarts. If the table is not created yet we carry on.
    const { data: locs } = await gql(LOCATIONS_Q)
    const nameOf = id => locs.locations.nodes.find(l => l.id === id)?.name || null
    const row = { request_id: requestId, shopify_variant_id: d.variant.id, sku: d.variant.sku, jewel_code: d.variant.jewel_code, product_title: d.product.title,
      from_location_id: from_location_id || null, from_location_name: from_location_id ? nameOf(from_location_id) : null, to_location_id, to_location_name: nameOf(to_location_id), quantity,
      from_before: from ? from.available : null, to_before: to.available, actor: req.actor }
    const ins = await db.from('shopify_receipts').insert(row).select('id').maybeSingle()
    if (ins.error?.code === '23505') throw new HttpError(409, 'This confirmation was already submitted')
    const audited = !ins.error
    if (ins.error) console.warn('shopify_receipts not available (run db/migrations/005):', ins.error.message)

    let result
    try {
      result = await adjust(d.variant, from, to, quantity, requestId)
      if (result.userErrors?.length && result.userErrors.some(e => /changeFromQuantity/i.test(`${e.field} ${e.message}`))) result = await adjust(d.variant, from, to, quantity, requestId, false)
      shopify.assertNoUserErrors(result.userErrors)
    } catch (e) {
      if (/changeFromQuantity/i.test(e.message)) { result = await adjust(d.variant, from, to, quantity, requestId, false); shopify.assertNoUserErrors(result.userErrors) }
      else { if (audited) await db.from('shopify_receipts').delete().eq('request_id', requestId); throw e }
    }

    const after = await loadDetail(variant_id)
    const a = id => after.inventory.find(l => l.location_id === id)?.available ?? null
    if (audited) await db.from('shopify_receipts').update({ from_after: from ? a(from_location_id) : null, to_after: a(to_location_id) }).eq('request_id', requestId)
    let pieces = null, pieces_error = null; try { pieces = await recordReceivedPieces(after.variant, after.product, to_location_id, quantity, req.actor) } catch (e) { pieces_error = e.message; console.warn('could not add pieces to the IMS table:', e.message) }
    let mirrored = false; try { mirrored = await mirrorVariant(after.variant, after.product, after.inventory) } catch (e) { console.warn('could not save stock copy:', e.message) }
    res.json({ success: true, added: quantity, moved: from ? quantity : 0, sku: d.variant.sku, jewel_code: d.variant.jewel_code, product: d.product.title,
      from: from ? { location_id: from_location_id, name: row.from_location_name, before: from.available, after: a(from_location_id) } : null,
      to: { location_id: to_location_id, name: row.to_location_name, before: to.available, after: a(to_location_id) },
      inventory: after.inventory, audited, mirrored, pieces, pieces_error, adjustment_id: result.inventoryAdjustmentGroup?.id || null })
  } catch (e) { recent.delete(requestId); throw e }
}))

router.get('/receipts', asyncHandler(async (req, res) => {
  const { data, error } = await db.from('shopify_receipts').select('*').order('created_at', { ascending: false }).limit(20)
  res.json({ success: true, receipts: error ? [] : data, available: !error })
}))

// Speed: read the Shopify catalogue and stock once at start, and keep the copy fresh, so no page waits for Shopify.
router.warm = async () => {
  const t = Date.now()
  await Promise.all([getIndex(), locationTotals()])
  console.log(`[receive] Shopify catalogue and stock read into memory in ${((Date.now() - t) / 1000).toFixed(1)} s`)
}
module.exports = router
module.exports._test = { resetIndex }
