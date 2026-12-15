// What IMS does for each Shopify webhook topic
const db = require('../../../supabase')
const { tagOrder } = require('../../lib/shopify')
const { normalizeCode } = require('../../lib/codes')
const { STATUS } = require('../../lib/status')
const svc = require('../../lib/pieceService')
const { createMto } = require('../mto/mto')
const drafts = require('../sales/drafts')

const now = () => new Date().toISOString()
const isJewellery = li => li.sku && String(li.sku).includes('|')

function requestedCodes(li) {
  return (li.properties || []).filter(p => ['_jewel_code', 'jewel_code'].includes(p.name) && p.value).map(p => normalizeCode(p.value))
}
async function lineAlreadyAllocated(orderId, lineId) {
  if (!lineId) return false
  const { data } = await db.from('orders').select('jewelcode, status').eq('shopify_order_id', orderId).eq('shopify_line_item_id', lineId).maybeSingle()
  return !!(data?.jewelcode && !['returned', 'cancelled'].includes(data.status))
}
async function recordLine(orderId, li, jewelcode, status, type = 'physical') {
  await db.from('orders').upsert({ shopify_order_id: orderId, shopify_line_item_id: li.id?.toString() || null, variant_sku: li.sku, title: li.title,
    quantity: li.quantity || 1, jewelcode, status, type, updated_at: now() }, { onConflict: 'shopify_order_id, shopify_line_item_id' })
}

async function fulfilmentLocations() {
  const { data } = await db.from('inventory_locations').select('location_id').eq('is_active', true).eq('fulfils_online', true)
  return (data || []).map(l => l.location_id)
}

// Allocate every jewellery line of an order to exact pieces.
//  - lines carrying a jewel code (from IMS draft orders) get exactly that piece
//  - other lines (online orders) get auto-allocated from fulfilling locations, only when autoAllocate is true
async function allocateOrder(order, { autoAllocate, source }) {
  const orderId = String(order.id)
  const out = { allocated: [], failed: [] }
  const locs = autoAllocate ? await fulfilmentLocations() : []
  for (const li of order.line_items || []) {
    if (!isJewellery(li)) continue
    const lineId = li.id?.toString()
    if (await lineAlreadyAllocated(orderId, lineId)) continue
    const wanted = requestedCodes(li)
    let need = (li.quantity || 1) - wanted.length

    for (const code of wanted) {
      try {
        await svc.transition(code, { from: [STATUS.RESERVED, STATUS.AVAILABLE], to: STATUS.ALLOCATED, action: 'allocate', source, actor: 'shopify',
          patch: { order_id: orderId, reserved_draft_id: null, reserved_until: null }, meta: { order_id: orderId, sku: li.sku } })
        await recordLine(orderId, li, code, 'allocated')
        out.allocated.push({ jewelcode: code, sku: li.sku })
      } catch (e) { out.failed.push({ sku: li.sku, jewelcode: code, reason: e.message }) }
    }
    if (!autoAllocate || need <= 0 || !locs.length) continue

    for (let tries = 0; need > 0 && tries < 3; tries++) {
      const { data: cands } = await db.from('inventory_pieces').select('jewelcode').eq('variant_sku', li.sku).eq('status', STATUS.AVAILABLE)
        .eq('code_status', 'verified').in('location_id', locs).order('updated_at').limit(need)
      if (!cands?.length) break
      for (const c of cands) {
        try {
          await svc.transition(c.jewelcode, { from: [STATUS.AVAILABLE], to: STATUS.ALLOCATED, action: 'allocate', source, actor: 'shopify',
            patch: { order_id: orderId }, meta: { order_id: orderId, sku: li.sku } })
          await recordLine(orderId, li, c.jewelcode, 'allocated')
          out.allocated.push({ jewelcode: c.jewelcode, sku: li.sku }); need--
        } catch (_) { /* lost the race - loop picks another */ }
      }
    }
    if (need > 0) {
      out.failed.push({ sku: li.sku, needed: need, reason: 'insufficient_inventory' })
      await recordLine(orderId, li, null, 'pending', 'pending_check')
      await createMto({ shopify_order_id: orderId, shopify_order_name: order.name, shopify_line_item_id: lineId, variant_sku: li.sku, quantity: need,
        customer_name: order.customer ? `${order.customer.first_name || ''} ${order.customer.last_name || ''}`.trim() : null,
        notes: 'Auto-created: no available piece when the order was paid' }, 'system')
    }
  }
  if (out.failed.length) await tagOrder(orderId, ['inventory_pending'])
  return out
}

const handlers = {
  async 'orders/create'(order) {
    // Draft-order conversions: tie the exact reserved pieces to the order straight away
    return allocateOrder(order, { autoAllocate: false, source: 'draft' })
  },
  async 'orders/paid'(order) {
    return allocateOrder(order, { autoAllocate: true, source: 'online' })
  },
  async 'orders/cancelled'(order) {
    const orderId = String(order.id)
    const { data: pieces } = await db.from('inventory_pieces').select('jewelcode, status').eq('order_id', orderId)
    let released = 0, review = 0
    for (const p of pieces || []) {
      if (p.status === STATUS.ALLOCATED) {
        await svc.transition(p.jewelcode, { from: [STATUS.ALLOCATED], to: STATUS.AVAILABLE, action: 'order_cancelled', actor: 'shopify', source: 'online',
          patch: { order_id: null }, meta: { order_id: orderId } })
        released++
      } else { review++ }    // already sold/shipped: needs the Phase 4 return flow
    }
    await db.from('orders').update({ status: 'cancelled', updated_at: now() }).eq('shopify_order_id', orderId).neq('status', 'dispatched')
    await db.from('mto_orders').update({ status: 'cancelled', updated_at: now() }).eq('shopify_order_id', orderId).in('status', ['waiting', 'po_created', 'in_manufacturing'])
    if (review) await tagOrder(orderId, ['ims_review'])
    return { released, needs_review: review }
  },
  async 'refunds/create'(refund) {
    // Refund money is Shopify's job; the physical piece only comes back through the (Phase 4) return/QC flow.
    const orderId = String(refund.order_id)
    const ids = (refund.refund_line_items || []).map(r => String(r.line_item_id))
    const { data: rows } = ids.length ? await db.from('orders').select('jewelcode').eq('shopify_order_id', orderId).in('shopify_line_item_id', ids) : { data: [] }
    for (const r of rows || []) if (r.jewelcode) await svc.logEvent(r.jewelcode, 'refund_recorded', { source: 'online', actor: 'shopify', order_id: orderId, refund_id: refund.id })
    // Phase 4: attach the refund to the matching return record (the refund is kept separate from the QC decision)
    const linked = await require('../aftersales/returns').linkRefund(orderId, (rows || []).map(r => r.jewelcode).filter(Boolean), refund).catch(() => 0)
    return { recorded: (rows || []).length, linked_returns: linked }
  },
  async 'fulfillments/create'(f) {
    const orderId = String(f.order_id)
    let sold = 0
    for (const li of f.line_items || []) {
      if (!isJewellery(li)) continue
      let codes = requestedCodes(li)
      if (!codes.length) {
        const { data } = await db.from('orders').select('jewelcode').eq('shopify_order_id', orderId).eq('shopify_line_item_id', String(li.id)).maybeSingle()
        if (data?.jewelcode) codes = [data.jewelcode]
      }
      if (!codes.length) {
        const { data } = await db.from('inventory_pieces').select('jewelcode').eq('order_id', orderId).eq('variant_sku', li.sku).eq('status', STATUS.ALLOCATED).limit(li.quantity || 1)
        codes = (data || []).map(d => d.jewelcode)
      }
      for (const code of codes) {
        try {
          await svc.transition(code, { from: [STATUS.ALLOCATED], to: STATUS.SOLD, action: 'dispatch', actor: 'shopify', source: 'online', meta: { order_id: orderId, fulfillment_id: f.id } })
          await db.from('orders').update({ status: 'dispatched', updated_at: now() }).eq('shopify_order_id', orderId).eq('jewelcode', code)
          await db.from('mto_orders').update({ status: 'dispatched', updated_at: now() }).eq('linked_jewelcode', code)
          sold++
        } catch (_) { /* already sold (e.g. legacy /orders/dispatch ran first) */ }
      }
    }
    return { sold }
  },
  async 'draft_orders/delete'(d) {
    return { released: await drafts.releaseDraft(String(d.id), 'shopify', 'draft_deleted') }
  }
}

module.exports = { handlers, allocateOrder, requestedCodes }
