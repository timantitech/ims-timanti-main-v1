// Live read-only view of what is in Shopify right now (shop, locations, products, recent orders).
// Nothing here is cached in the database or faked: every number comes straight from the Shopify Admin API.
const express = require('express')
const { asyncHandler } = require('../../lib/errors')
const shopify = require('../../lib/shopify')

const router = express.Router()
let cache = null   // { at, body } - 30 s, so refreshing the dashboard does not burn API cost

const SHOP_Q = `{
  shop { name myshopifyDomain currencyCode }
  productsCount { count }
  locations(first: 50) { nodes { id name isActive } }
  products(first: 8, sortKey: UPDATED_AT, reverse: true) { nodes { id title status totalInventory updatedAt } }
}`
const ORDERS_Q = `{
  ordersCount(limit: null) { count }
  orders(first: 6, sortKey: CREATED_AT, reverse: true) {
    nodes { id name createdAt displayFinancialStatus displayFulfillmentStatus currentTotalPriceSet { shopMoney { amount currencyCode } } }
  }
}`

async function load() {
  const out = { fetched_at: new Date().toISOString(), source: 'shopify-admin-api' }
  const a = await shopify.gql(SHOP_Q)          // a failure here means Shopify is not connected: let it surface
  out.shop = a.data.shop
  out.products_count = a.data.productsCount?.count ?? null
  out.locations = a.data.locations.nodes
  out.recent_products = a.data.products.nodes
  try {                                         // orders need read_orders; keep the rest working if it is missing
    const b = await shopify.gql(ORDERS_Q)
    out.orders_count = b.data.ordersCount?.count ?? null
    out.recent_orders = b.data.orders.nodes
  } catch (e) { out.orders_error = e.message; out.recent_orders = [] }
  return out
}

router.get('/live', asyncHandler(async (req, res) => {
  if (!cache || req.query.refresh === '1' || Date.now() - cache.at > 30000) cache = { at: Date.now(), body: await load() }
  res.json({ success: true, ...cache.body })
}))

module.exports = router
