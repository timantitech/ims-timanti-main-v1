const express = require('express')
const router = express.Router()
const supabase = require('./supabase')

async function getShopifyToken() {
  try {
    const { data } = await supabase
      .from('config')
      .select('value')
      .eq('key', 'shopify_access_token')
      .single()
    if (data?.value) return data.value
  } catch (err) {
    console.warn('Config table token read failed:', err.message)
  }
  if (process.env.SHOPIFY_ACCESS_TOKEN) return process.env.SHOPIFY_ACCESS_TOKEN
  throw new Error('No Shopify token available')
}

router.get('/shopify', async (req, res) => {
  const shopifyDomain = process.env.SHOPIFY_STORE_DOMAIN
  if (!shopifyDomain) return res.status(500).json({ success: false, error: 'SHOPIFY_STORE_DOMAIN not set' })
  try {
    const shopifyToken = await getShopifyToken()
    const response = await fetch(
      `https://${shopifyDomain}/admin/api/2024-01/orders.json?fulfillment_status=unfulfilled&limit=250`,
      { headers: { 'X-Shopify-Access-Token': shopifyToken } }
    )
    const data = await response.json()
    if (!data.orders) return res.status(500).json({ success: false, error: 'Unexpected Shopify response', raw: data })

    const rows = []
    for (const order of data.orders) {
      for (const item of order.line_items) {
        if (!item.sku || !item.sku.includes('|')) continue
        rows.push({
          shopify_order_id:     order.id.toString(),
          order_name:           order.name,
          customer_name:        order.customer ? `${order.customer.first_name} ${order.customer.last_name}`.trim() : 'Unknown',
          shopify_line_item_id: item.id.toString(),
          title:                item.title,
          variant_sku:          item.sku,
          quantity:             item.quantity,
          created_at:           order.created_at,
          jewelcode:            null,
          db_status:            'pending'
        })
      }
    }

    if (rows.length > 0) {
      const orderIds = [...new Set(rows.map(r => r.shopify_order_id))]
      const { data: dbOrders } = await supabase
        .from('orders')
        .select('shopify_order_id, shopify_line_item_id, jewelcode, status')
        .in('shopify_order_id', orderIds)
      if (dbOrders && dbOrders.length > 0) {
        for (const row of rows) {
          const match = dbOrders.find(
            d => d.shopify_order_id === row.shopify_order_id &&
                 d.shopify_line_item_id === row.shopify_line_item_id
          )
          if (match) { row.jewelcode = match.jewelcode; row.db_status = match.status }
        }
      }
    }
    return res.json({ success: true, count: rows.length, orders: rows })
  } catch (err) {
    console.error('GET /orders/shopify error:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

router.post('/assign', async (req, res) => {
  const { shopify_order_id, shopify_line_item_id, variant_sku, jewelcode } = req.body

  if (!shopify_order_id || !jewelcode || !variant_sku) {
    return res.status(400).json({ success: false, error: 'shopify_order_id, jewelcode and variant_sku are required' })
  }

  const { data: piece, error: pieceError } = await supabase
    .from('inventory_pieces').select('jewelcode, status').eq('jewelcode', jewelcode).single()
  if (pieceError || !piece) return res.status(404).json({ success: false, error: `Jewelcode ${jewelcode} not found` })
  if (piece.status !== 'available') return res.status(409).json({ success: false, error: `Jewelcode ${jewelcode} is not available (status: ${piece.status})` })

  const { error: upsertError } = await supabase.from('orders').upsert(
    {
      shopify_order_id:     shopify_order_id.toString(),
      shopify_line_item_id: shopify_line_item_id?.toString() || null,
      variant_sku,
      jewelcode,
      status:     'allocated',
      type:       'physical',
      updated_at: new Date().toISOString()
    },
    { onConflict: 'shopify_order_id, shopify_line_item_id', ignoreDuplicates: false }
  )
  if (upsertError) return res.status(500).json({ success: false, error: upsertError.message })

  const { error: allocateError } = await supabase.from('inventory_pieces')
    .update({ status: 'allocated', order_id: shopify_order_id.toString(), updated_at: new Date().toISOString() })
    .eq('jewelcode', jewelcode).eq('status', 'available')
  if (allocateError) return res.status(500).json({ success: false, error: allocateError.message })

  await supabase.from('inventory_events').insert({
    jewelcode, action: 'allocate', source: 'staff',
    metadata: { shopify_order_id, shopify_line_item_id, variant_sku },
    timestamp: new Date().toISOString()
  })

  return res.json({ success: true, message: `Jewelcode ${jewelcode} assigned to order ${shopify_order_id}`, jewelcode, shopify_order_id })
})

router.post('/dispatch', async (req, res) => {
  const { jewelcode, shopify_order_id, shopify_line_item_id } = req.body
  if (!jewelcode || !shopify_order_id) return res.status(400).json({ success: false, error: 'jewelcode and shopify_order_id are required' })

  const { data: piece, error: pieceError } = await supabase.from('inventory_pieces')
    .select('jewelcode, variant_sku, gross_wt_grams, net_wt_grams, diamond_wt_carats, diamond_pcs, metal_quality, metal_tone, category')
    .eq('jewelcode', jewelcode).single()
  if (pieceError || !piece) return res.status(404).json({ success: false, error: `Piece ${jewelcode} not found` })

  const { error: updatePieceError } = await supabase.from('inventory_pieces')
    .update({ status: 'sold', updated_at: new Date().toISOString() }).eq('jewelcode', jewelcode)
  if (updatePieceError) return res.status(500).json({ success: false, error: updatePieceError.message })

  await supabase.from('orders')
    .update({ status: 'dispatched', updated_at: new Date().toISOString() })
    .eq('shopify_order_id', shopify_order_id.toString()).eq('jewelcode', jewelcode)

  await supabase.from('inventory_events').insert({
    jewelcode, action: 'dispatch', source: 'staff',
    metadata: { shopify_order_id, variant_sku: piece.variant_sku }, timestamp: new Date().toISOString()
  })

  try {
    const shopifyDomain = process.env.SHOPIFY_STORE_DOMAIN
    const shopifyToken  = await getShopifyToken()
    if (shopifyDomain && shopifyToken) {
      await fetch(`https://${shopifyDomain}/admin/api/2024-01/orders/${shopify_order_id}/metafields.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': shopifyToken },
        body: JSON.stringify({
          metafield: {
            namespace: 'timanti', key: 'jewelcode', type: 'json',
            value: JSON.stringify({
              jewelcode,
              gross_wt_grams:    piece.gross_wt_grams    || null,
              net_wt_grams:      piece.net_wt_grams      || null,
              diamond_wt_carats: piece.diamond_wt_carats || null,
              diamond_pcs:       piece.diamond_pcs       || null,
              metal:             piece.metal_quality && piece.metal_tone ? `${piece.metal_quality}kt ${piece.metal_tone}` : null,
              category:          piece.category          || null
            })
          }
        })
      })

      const foResponse = await fetch(
        `https://${shopifyDomain}/admin/api/2024-01/orders/${shopify_order_id}/fulfillment_orders.json`,
        { headers: { 'X-Shopify-Access-Token': shopifyToken } }
      )
      const foData = await foResponse.json()
      const openFO = (foData.fulfillment_orders || []).find(fo => fo.status === 'open')
      if (openFO) {
        await fetch(`https://${shopifyDomain}/admin/api/2024-01/fulfillments.json`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': shopifyToken },
          body: JSON.stringify({
            fulfillment: {
              line_items_by_fulfillment_order: [{ fulfillment_order_id: openFO.id }],
              notify_customer: true, tracking_info: { company: 'Timanti', url: '' }
            }
          })
        })
      }
    }
  } catch (shopifyErr) {
    console.error('Shopify dispatch error:', shopifyErr.message)
  }

  return res.json({ success: true, message: `Piece ${jewelcode} dispatched. Order ${shopify_order_id} fulfilled.`, piece })
})

router.post('/return', async (req, res) => {
  const { jewelcode, shopify_order_id, reason } = req.body
  if (!jewelcode) return res.status(400).json({ success: false, error: 'jewelcode is required' })

  const { error: pieceError } = await supabase.from('inventory_pieces')
    .update({ status: 'available', order_id: null, updated_at: new Date().toISOString() }).eq('jewelcode', jewelcode)
  if (pieceError) return res.status(500).json({ success: false, error: pieceError.message })

  if (shopify_order_id) {
    await supabase.from('orders')
      .update({ status: 'returned', jewelcode: null, updated_at: new Date().toISOString() })
      .eq('shopify_order_id', shopify_order_id.toString()).eq('jewelcode', jewelcode)
  }

  await supabase.from('inventory_events').insert({
    jewelcode, action: 'return', source: 'staff',
    metadata: { shopify_order_id: shopify_order_id || null, reason: reason || 'not provided' },
    timestamp: new Date().toISOString()
  })

  try {
    const shopifyDomain = process.env.SHOPIFY_STORE_DOMAIN
    const shopifyToken  = await getShopifyToken()
    if (shopifyDomain && shopifyToken && shopify_order_id) {
      await fetch(`https://${shopifyDomain}/admin/api/2024-01/orders/${shopify_order_id}.json`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': shopifyToken },
        body: JSON.stringify({
          order: {
            id: shopify_order_id, tags: 'returned',
            note: `Return processed ${new Date().toLocaleDateString('en-IN')}. Jewelcode: ${jewelcode}. Reason: ${reason || 'not provided'}`
          }
        })
      })
    }
  } catch (shopifyErr) {
    console.error('Shopify return error:', shopifyErr.message)
  }

  return res.json({ success: true, message: `Piece ${jewelcode} returned to available. Order ${shopify_order_id || 'N/A'} tagged.` })
})

router.post('/allocate', async (req, res) => {
  const { order_id, line_items } = req.body
  if (!order_id || !line_items || line_items.length === 0) return res.status(400).json({ success: false, error: 'order_id and line_items are required' })
  const results = []; const failures = []
  for (const item of line_items) {
    const { sku, quantity = 1 } = item
    const { data: locations } = await supabase.from('locations').select('location_id').eq('is_active', true).eq('fulfils_online', true).order('location_id')
    if (!locations || locations.length === 0) { failures.push({ sku, reason: 'no_fulfilling_locations' }); continue }
    const locationIds = locations.map(l => l.location_id)
    const { data: availablePieces } = await supabase.from('inventory_pieces').select('jewelcode, location_id')
      .eq('variant_sku', sku).eq('status', 'available').in('location_id', locationIds).limit(quantity)
    if (!availablePieces || availablePieces.length < quantity) { failures.push({ sku, needed: quantity, found: availablePieces?.length || 0, reason: 'insufficient_inventory' }); continue }
    for (const piece of availablePieces) {
      const { data: updated } = await supabase.from('inventory_pieces')
        .update({ status: 'allocated', order_id, updated_at: new Date().toISOString() })
        .eq('jewelcode', piece.jewelcode).eq('status', 'available').select().single()
      if (!updated) { failures.push({ sku, jewelcode: piece.jewelcode, reason: 'race_condition' }); continue }
      await supabase.from('inventory_events').insert({ jewelcode: piece.jewelcode, action: 'allocate', source: 'online', metadata: { order_id, sku }, timestamp: new Date().toISOString() })
      results.push({ jewelcode: piece.jewelcode, sku, order_id })
    }
  }
  return res.json({ success: failures.length === 0, order_id, allocated: results, failed: failures })
})

router.get('/:order_id', async (req, res) => {
  const { data, error } = await supabase.from('inventory_pieces')
    .select('jewelcode, variant_sku, location_id, status, updated_at').eq('order_id', req.params.order_id)
  if (error) return res.status(500).json({ success: false, error: error.message })
  return res.json({ success: true, order_id: req.params.order_id, pieces: data })
})

module.exports = router
router.get('/metafields/:order_id', async (req, res) => {
  const shopifyDomain = process.env.SHOPIFY_STORE_DOMAIN
  const shopifyToken  = await getShopifyToken()
  const response = await fetch(
    `https://${shopifyDomain}/admin/api/2024-01/orders/${req.params.order_id}/metafields.json`,
    { headers: { 'X-Shopify-Access-Token': shopifyToken } }
  )
  const data = await response.json()
  return res.json(data)
})
