// Pull Shopify products/variants into shopify_variants and match IMS pieces to them.
const db = require('../../../supabase')
const config = require('../../config')
const { gql } = require('../../lib/shopify')
const { designFromSku } = require('../../lib/codes')

const state = { running: false, startedAt: null, finishedAt: null, products: 0, variants: 0, error: null }
const sleep = ms => new Promise(r => setTimeout(r, ms))

const PRODUCTS_Q = `query($cursor:String, $gns:String!, $gk:String!, $jns:String!, $jk:String!){
  products(first:5, after:$cursor){
    pageInfo{ hasNextPage endCursor }
    nodes{ id title gati: metafield(namespace:$gns, key:$gk){ value }
      variants(first:100){ pageInfo{ hasNextPage endCursor } nodes{ id sku inventoryItem{ id } jc: metafield(namespace:$jns, key:$jk){ value } } } } } }`

const MORE_VARIANTS_Q = `query($id:ID!, $cursor:String, $jns:String!, $jk:String!){
  product(id:$id){ variants(first:100, after:$cursor){ pageInfo{ hasNextPage endCursor }
    nodes{ id sku inventoryItem{ id } jc: metafield(namespace:$jns, key:$jk){ value } } } } }`

function toRow(product, v) {
  return { shopify_variant_id: v.id, shopify_product_id: product.id, sku: v.sku || null, design_code: designFromSku(v.sku),
    product_title: product.title, gati_id: product.gati?.value || null, jewel_code_metafield: v.jc?.value || null,
    inventory_item_id: v.inventoryItem?.id || null, updated_at: new Date().toISOString() }
}

async function importCatalog() {
  if (state.running) return state
  Object.assign(state, { running: true, startedAt: new Date().toISOString(), finishedAt: null, products: 0, variants: 0, error: null })
  const { gatiMetafield: g, jewelMetafield: j } = config.shopify
  const vars = { gns: g.namespace, gk: g.key, jns: j.namespace, jk: j.key }
  try {
    let cursor = null
    for (;;) {
      const { data, cost } = await gql(PRODUCTS_Q, { ...vars, cursor })
      const rows = []
      for (const p of data.products.nodes) {
        state.products++
        p.variants.nodes.forEach(v => rows.push(toRow(p, v)))
        let vi = p.variants.pageInfo
        while (vi.hasNextPage) {
          const more = await gql(MORE_VARIANTS_Q, { id: p.id, cursor: vi.endCursor, jns: j.namespace, jk: j.key })
          more.data.product.variants.nodes.forEach(v => rows.push(toRow(p, v)))
          vi = more.data.product.variants.pageInfo
        }
      }
      if (rows.length) {
        const { error } = await db.from('shopify_variants').upsert(rows, { onConflict: 'shopify_variant_id' })
        if (error) throw new Error(error.message)
        state.variants += rows.length
      }
      if (!data.products.pageInfo.hasNextPage) break
      cursor = data.products.pageInfo.endCursor
      if (cost?.throttleStatus && cost.throttleStatus.currentlyAvailable < 300) await sleep(1500)
    }
  } catch (e) { state.error = e.message; console.error('catalog import failed:', e.message) }
  state.running = false; state.finishedAt = new Date().toISOString()
  return state
}

// Link pieces to Shopify product/variant ids by SKU.
async function matchPieces() {
  let matched = 0, unmatched = [], offset = 0
  for (;;) {
    // matched rows leave this filter, so the offset only advances past rows that stay unmatched
    const { data: pieces, error } = await db.from('inventory_pieces').select('jewelcode, variant_sku, gati_id, shopify_variant_id')
      .is('shopify_variant_id', null).not('variant_sku', 'is', null).order('jewelcode').range(offset, offset + 499)
    if (error) throw new Error(error.message)
    if (!pieces.length) break
    const skus = [...new Set(pieces.map(p => p.variant_sku))]
    const { data: vars } = await db.from('shopify_variants').select('*').in('sku', skus)
    const bySku = new Map((vars || []).map(v => [v.sku, v]))
    for (const p of pieces) {
      const v = bySku.get(p.variant_sku)
      if (!v) { unmatched.push({ jewelcode: p.jewelcode, variant_sku: p.variant_sku }); offset++; continue }
      const patch = { shopify_variant_id: v.shopify_variant_id, shopify_product_id: v.shopify_product_id, design_code: designFromSku(p.variant_sku) }
      if (!p.gati_id && v.gati_id) patch.gati_id = v.gati_id
      await db.from('inventory_pieces').update(patch).eq('jewelcode', p.jewelcode)
      matched++
    }
    if (pieces.length < 500) break
  }
  return { matched, unmatched_count: unmatched.length, unmatched: unmatched.slice(0, 200) }
}

module.exports = { importCatalog, matchPieces, state }
