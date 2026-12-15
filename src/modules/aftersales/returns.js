// Returns and exchanges (Phase 4, item 8)
// Return:   find the order -> scan the piece -> verify it belongs to the order -> reason -> returned_qc
//           -> inspect -> approve (available) / hold / repair. The Shopify refund is recorded separately.
// Exchange: the old piece goes through the same return + QC; a replacement piece is scanned, the difference is
//           calculated (EXCHANGE_DEDUCTION_PERCENT), both jewel codes are linked, the replacement is allocated to the
//           order and marked sold when it is handed over.
const express = require('express')
const db = require('../../../supabase')
const config = require('../../config')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { gql, tagOrder } = require('../../lib/shopify')
const { numericId } = require('../../lib/codes')
const { STATUS, QC_DECISIONS } = require('../../lib/status')
const svc = require('../../lib/pieceService')
const { now, newNo, getById, claim, money, round2 } = require('../../lib/records')
const { openRepair } = require('./repairs')

const returns = express.Router()
const exchanges = express.Router()
const ATTR_KEYS = ['_jewel_code', 'jewel_code']

async function activeLocation(id) {
  if (!id) throw new HttpError(400, 'Choose the location where the piece is being received (location_id)')
  const { data } = await db.from('inventory_locations').select('location_id, is_active').eq('location_id', id).maybeSingle()
  if (!data || !data.is_active) throw new HttpError(400, `Unknown or inactive location ${id}`)
}

// ---------- 1. Find the original Shopify order ----------
const ORDER_Q = `query($q: String!) { orders(first: 5, query: $q, sortKey: CREATED_AT, reverse: true) { nodes {
  id name createdAt displayFinancialStatus displayFulfillmentStatus customer { displayName }
  lineItems(first: 50) { nodes { id title sku quantity customAttributes { key value } } } } } }`

returns.get('/order', asyncHandler(async (req, res) => {
  const raw = String(req.query.q || '').trim()
  if (!raw) throw new HttpError(400, 'Type the order number (e.g. #1234) or the Shopify order ID')
  const out = { query: raw, orders: [], pieces: [], shopify_error: null }
  try {
    const q = /^\d{6,}$/.test(raw) ? `id:${raw}` : `name:${raw.startsWith('#') ? raw : '#' + raw}`
    const { data } = await gql(ORDER_Q, { q })
    out.orders = (data?.orders?.nodes || []).map(o => ({ id: numericId(o.id), name: o.name, created_at: o.createdAt, financial: o.displayFinancialStatus,
      fulfillment: o.displayFulfillmentStatus, customer: o.customer?.displayName || null,
      lines: o.lineItems.nodes.map(l => ({ line_item_id: numericId(l.id), title: l.title, sku: l.sku, quantity: l.quantity,
        jewelcode: (l.customAttributes || []).find(a => ATTR_KEYS.includes(a.key))?.value || null })) }))
  } catch (e) { out.shopify_error = e.message }
  const ids = [...new Set([...out.orders.map(o => o.id), ...(/^\d+$/.test(raw) ? [raw] : [])])]
  if (ids.length) {
    const { data: pieces } = await db.from('inventory_pieces').select('jewelcode, title, variant_sku, status, order_id, location_id, variant_price').in('order_id', ids)
    const { data: lines } = await db.from('orders').select('shopify_order_id, shopify_line_item_id, jewelcode, status').in('shopify_order_id', ids)
    out.pieces = pieces || []; out.order_lines = (lines || []).filter(l => l.jewelcode)
  }
  res.json({ success: true, ...out })
}))

// ---------- shared: receive a returned piece into QC ----------
async function createReturn(body, actor, role, kind = 'return') {
  const reason = String(body.reason || '').trim()
  if (!reason) throw new HttpError(400, 'Record the return reason')
  await activeLocation(body.location_id)
  const code = await svc.resolveCode(body.jewelcode)
  const piece = await svc.getPiece(code)
  if (![STATUS.SOLD, STATUS.ALLOCATED].includes(piece.status)) throw new HttpError(409, `Piece ${piece.jewelcode} is "${piece.status}" - only sold pieces can be returned`)
  const { data: open } = await db.from('inventory_returns').select('return_no').eq('jewelcode', piece.jewelcode).eq('status', 'qc_pending').limit(1)
  if (open && open.length) throw new HttpError(409, `${piece.jewelcode} already has an open return ${open[0].return_no}`)

  // 3. verify the jewel code belongs to the order
  const orderId = body.shopify_order_id ? numericId(body.shopify_order_id) : piece.order_id
  if (!orderId) throw new HttpError(400, 'Find the original Shopify order first (shopify_order_id)')
  const { data: line } = await db.from('orders').select('shopify_line_item_id, jewelcode').eq('shopify_order_id', String(orderId)).eq('jewelcode', piece.jewelcode).maybeSingle()
  const verified = String(piece.order_id || '') === String(orderId) || !!line
  const override = String(body.override_reason || '').trim()
  if (!verified) {
    if (role !== 'admin' || !override) throw new HttpError(409, `${piece.jewelcode} is not linked to order ${body.shopify_order_name || orderId} in IMS${piece.order_id ? ` (IMS has it on order ${piece.order_id})` : ''}. Check the piece, or an admin can continue with a reason.`, { piece })
  }
  const ret = { return_no: newNo('RT'), kind, shopify_order_id: String(orderId), shopify_order_name: body.shopify_order_name || null,
    shopify_line_item_id: body.shopify_line_item_id || line?.shopify_line_item_id || null, jewelcode: piece.jewelcode, reason,
    received_at_location: body.location_id, status: 'qc_pending', code_verified: verified, override_reason: verified ? null : override, created_by: actor }
  // 5. status returned_qc at the receiving location (not for sale)
  await svc.transition(piece.jewelcode, { from: [piece.status], to: STATUS.RETURNED_QC, action: kind === 'exchange' ? 'exchange_returned' : 'return_received', actor,
    patch: { location_id: body.location_id, order_id: null, reserved_draft_id: null, reserved_until: null },
    meta: { return_no: ret.return_no, order_id: String(orderId), reason, override: ret.override_reason || undefined } })
  const { data, error } = await db.from('inventory_returns').insert(ret).select().single()
  if (error) {
    await svc.transition(piece.jewelcode, { from: [STATUS.RETURNED_QC], to: piece.status, patch: { order_id: piece.order_id, location_id: piece.location_id }, action: 'return_rollback', actor }).catch(() => {})
    throw new Error(error.message)
  }
  await db.from('orders').update({ status: 'returned', updated_at: now() }).eq('shopify_order_id', String(orderId)).eq('jewelcode', piece.jewelcode)
  return data
}

returns.get('/', asyncHandler(async (req, res) => {
  let q = db.from('inventory_returns').select('*').order('created_at', { ascending: false }).limit(200)
  if (req.query.status) q = q.eq('status', req.query.status)
  if (req.query.open === '1') q = q.in('status', ['qc_pending', 'on_hold', 'in_repair'])
  if (req.query.kind) q = q.eq('kind', req.query.kind)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  res.json({ success: true, returns: data })
}))

returns.get('/:id', asyncHandler(async (req, res) => {
  const r = await getById('inventory_returns', req.params.id, 'Return')
  const { data: ex } = await db.from('inventory_exchanges').select('*').eq('return_id', r.id).maybeSingle()
  res.json({ success: true, return: r, exchange: ex || null, piece: await svc.getPiece(r.jewelcode, { required: false }) })
}))

returns.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, return: await createReturn(req.body, req.actor, req.role, 'return') })
}))

// ---------- 6-8. Inspect, then approve for resale / hold / repair ----------
returns.post('/:id/qc', asyncHandler(async (req, res) => {
  const r = await getById('inventory_returns', req.params.id, 'Return')
  const decision = req.body.decision
  if (!QC_DECISIONS[decision]) throw new HttpError(400, 'decision must be approve, hold or repair')
  if (!['qc_pending', 'on_hold'].includes(r.status)) throw new HttpError(409, `Return ${r.return_no} is ${r.status.replace('_', ' ')}`)
  if (r.status === 'on_hold' && decision === 'hold') throw new HttpError(409, 'Already on hold')
  const notes = String(req.body.notes || '').trim()
  if (decision !== 'approve' && !notes) throw new HttpError(400, 'Write what you found when inspecting the piece')
  const from = r.status === 'on_hold' ? STATUS.HOLD : STATUS.RETURNED_QC
  const qc = { qc_decision: decision, qc_notes: notes || null, inspected_by: req.actor, inspected_at: now() }
  let piece, repair = null
  if (decision === 'repair') {
    if (from === STATUS.HOLD) await svc.transition(r.jewelcode, { from: [STATUS.HOLD], to: STATUS.RETURNED_QC, action: 'qc_hold_ended', actor: req.actor, patch: { held_for: null, held_order_ref: null, held_since: null } })
    repair = await openRepair(r.jewelcode, { reason: req.body.repair_reason || notes, condition_in: notes, source: 'return', return_id: r.id, shopify_order_id: r.shopify_order_id, vendor: req.body.vendor }, req.actor)
    piece = await svc.getPiece(r.jewelcode)
  } else {
    const to = QC_DECISIONS[decision]
    const patch = decision === 'hold' ? { held_for: 'Return QC', held_order_ref: r.return_no, held_since: now() } : { held_for: null, held_order_ref: null, held_since: null }
    ;({ after: piece } = await svc.transition(r.jewelcode, { from: [from], to, action: decision === 'approve' ? 'qc_approved' : 'qc_hold', actor: req.actor, patch,
      meta: { return_no: r.return_no, notes: notes || undefined } }))
  }
  const status = { approve: 'approved', hold: 'on_hold', repair: 'in_repair' }[decision]
  const data = await claim('inventory_returns', r.id, [r.status], { ...qc, status })
  res.json({ success: true, return: data, piece, repair })
}))

// ---------- 9. Record the Shopify refund separately ----------
returns.post('/:id/refund', asyncHandler(async (req, res) => {
  const r = await getById('inventory_returns', req.params.id, 'Return')
  const ref = String(req.body.refund_ref || '').trim()
  if (!ref) throw new HttpError(400, 'Enter the Shopify refund reference')
  const { data, error } = await db.from('inventory_returns').update({ refund_ref: ref, refund_amount: money(req.body.amount), refund_recorded_at: now(), updated_at: now() }).eq('id', r.id).select().single()
  if (error) throw new Error(error.message)
  await svc.logEvent(r.jewelcode, 'refund_recorded', { actor: req.actor, return_no: r.return_no, refund_ref: ref, amount: money(req.body.amount) ?? undefined })
  res.json({ success: true, return: data })
}))

// Called by the refunds/create webhook: attach the Shopify refund to the matching open return
async function linkRefund(orderId, jewelcodes, refund) {
  if (!jewelcodes.length) return 0
  const { data, error } = await db.from('inventory_returns').select('id').eq('shopify_order_id', String(orderId)).in('jewelcode', jewelcodes).is('refund_ref', null)
  if (error || !data) return 0
  const amount = (refund.transactions || []).reduce((a, t) => a + (t.kind === 'refund' ? Number(t.amount) || 0 : 0), 0)
  for (const r of data) await db.from('inventory_returns').update({ refund_ref: String(refund.id), refund_amount: amount || null, refund_recorded_at: now(), updated_at: now() }).eq('id', r.id)
  return data.length
}

// ======================= Exchanges =======================
exchanges.get('/', asyncHandler(async (req, res) => {
  let q = db.from('inventory_exchanges').select('*').order('created_at', { ascending: false }).limit(200)
  if (req.query.status) q = q.eq('status', req.query.status)
  if (req.query.open === '1') q = q.in('status', ['open', 'replacement_allocated'])
  const { data, error } = await q
  if (error) throw new Error(error.message)
  res.json({ success: true, exchanges: data })
}))

exchanges.get('/:id', asyncHandler(async (req, res) => {
  const ex = await getById('inventory_exchanges', req.params.id, 'Exchange')
  const ret = ex.return_id ? await getById('inventory_returns', ex.return_id, 'Return').catch(() => null) : null
  res.json({ success: true, exchange: ex, return: ret,
    old_piece: await svc.getPiece(ex.old_jewelcode, { required: false }), new_piece: ex.new_jewelcode ? await svc.getPiece(ex.new_jewelcode, { required: false }) : null })
}))

// 1-2. Scan the old piece, receive it into QC
exchanges.post('/', asyncHandler(async (req, res) => {
  const old = await svc.getPiece(await svc.resolveCode(req.body.old_jewelcode || req.body.jewelcode))
  const ret = await createReturn({ ...req.body, jewelcode: old.jewelcode }, req.actor, req.role, 'exchange')
  const oldValue = money(req.body.old_value) ?? money(old.variant_price)
  const row = { exchange_no: newNo('EX'), return_id: ret.id, shopify_order_id: ret.shopify_order_id, shopify_order_name: ret.shopify_order_name,
    old_jewelcode: old.jewelcode, old_value: oldValue, deduction_pct: config.afterSales.exchangeDeductionPct, notes: req.body.notes || null, status: 'open', created_by: req.actor }
  const { data, error } = await db.from('inventory_exchanges').insert(row).select().single()
  if (error) throw new Error(error.message)
  await svc.logEvent(old.jewelcode, 'exchange_opened', { actor: req.actor, exchange_no: row.exchange_no })
  res.status(201).json({ success: true, exchange: data, return: ret })
}))

// 3-6. Scan the replacement, calculate the difference, link both codes, allocate the replacement to the order
exchanges.post('/:id/replacement', asyncHandler(async (req, res) => {
  const ex = await getById('inventory_exchanges', req.params.id, 'Exchange')
  if (!['open', 'replacement_allocated'].includes(ex.status)) throw new HttpError(409, `Exchange ${ex.exchange_no} is ${ex.status}`)
  const code = await svc.resolveCode(req.body.jewelcode)
  if (code === ex.old_jewelcode) throw new HttpError(400, 'The replacement must be a different piece')
  if (ex.new_jewelcode === code) throw new HttpError(409, `${code} is already the replacement`)
  const { after } = await svc.transition(code, { from: [STATUS.AVAILABLE, STATUS.HOLD], to: STATUS.ALLOCATED, action: 'exchange_allocated', actor: req.actor,
    patch: { order_id: ex.shopify_order_id, held_for: null, held_order_ref: null, held_since: null }, meta: { exchange_no: ex.exchange_no, replaces: ex.old_jewelcode } })
  if (ex.new_jewelcode) {   // swapping the replacement: the previous one goes back on sale
    await svc.transition(ex.new_jewelcode, { from: [STATUS.ALLOCATED], to: STATUS.AVAILABLE, action: 'exchange_replacement_released', actor: req.actor, patch: { order_id: null }, meta: { exchange_no: ex.exchange_no } }).catch(() => {})
    await db.from('orders').delete().eq('shopify_order_id', ex.shopify_order_id).eq('jewelcode', ex.new_jewelcode).eq('type', 'exchange')
  }
  const oldValue = money(req.body.old_value) ?? ex.old_value ?? 0
  const pct = Number(ex.deduction_pct ?? config.afterSales.exchangeDeductionPct) || 0
  const credit = round2(oldValue * (1 - pct / 100))
  const newValue = money(req.body.new_value) ?? money(after.variant_price) ?? 0
  const patch = { new_jewelcode: code, old_value: oldValue, credit_value: credit, new_value: newValue, difference: round2(newValue - credit), status: 'replacement_allocated' }
  const data = await claim('inventory_exchanges', ex.id, [ex.status], patch)
  await db.from('orders').upsert({ shopify_order_id: ex.shopify_order_id, shopify_line_item_id: `exchange:${ex.exchange_no}`, variant_sku: after.variant_sku, title: after.title,
    quantity: 1, jewelcode: code, status: 'allocated', type: 'exchange', updated_at: now() }, { onConflict: 'shopify_order_id, shopify_line_item_id' })
  res.json({ success: true, exchange: data, piece: after })
}))

// 7. Shopify order / refund updated -> hand over the replacement (sold)
exchanges.post('/:id/complete', asyncHandler(async (req, res) => {
  const ex = await getById('inventory_exchanges', req.params.id, 'Exchange')
  if (ex.status !== 'replacement_allocated') throw new HttpError(409, ex.status === 'open' ? 'Scan the replacement piece first' : `Exchange is ${ex.status}`)
  const ref = String(req.body.shopify_ref || '').trim()
  if (Number(ex.difference) !== 0 && !ref) throw new HttpError(400, `The difference is ${ex.difference}. Enter the Shopify order edit / draft order / refund that settles it (shopify_ref).`)
  const { after } = await svc.transition(ex.new_jewelcode, { from: [STATUS.ALLOCATED], to: STATUS.SOLD, action: 'exchange_handed_over', actor: req.actor,
    meta: { exchange_no: ex.exchange_no, replaces: ex.old_jewelcode, shopify_ref: ref || undefined } })
  const data = await claim('inventory_exchanges', ex.id, ['replacement_allocated'], { status: 'completed', shopify_ref: ref || null, completed_by: req.actor, completed_at: now() })
  await db.from('orders').update({ status: 'dispatched', updated_at: now() }).eq('shopify_order_id', ex.shopify_order_id).eq('jewelcode', ex.new_jewelcode)
  if (!config.testOnly) await tagOrder(ex.shopify_order_id, ['ims_exchange'])
  res.json({ success: true, exchange: data, piece: after })
}))

exchanges.post('/:id/cancel', asyncHandler(async (req, res) => {
  const ex = await getById('inventory_exchanges', req.params.id, 'Exchange')
  if (!['open', 'replacement_allocated'].includes(ex.status)) throw new HttpError(409, `Exchange is ${ex.status}`)
  if (ex.new_jewelcode) {
    await svc.transition(ex.new_jewelcode, { from: [STATUS.ALLOCATED], to: STATUS.AVAILABLE, action: 'exchange_cancelled', actor: req.actor, patch: { order_id: null }, meta: { exchange_no: ex.exchange_no } })
    await db.from('orders').delete().eq('shopify_order_id', ex.shopify_order_id).eq('jewelcode', ex.new_jewelcode).eq('type', 'exchange')
  }
  const data = await claim('inventory_exchanges', ex.id, [ex.status], { status: 'cancelled', notes: [ex.notes, req.body.note].filter(Boolean).join(' · ') || null })
  res.json({ success: true, exchange: data, note: 'The returned piece stays in QC: inspect it on the Returns page.' })
}))

module.exports = { returns, exchanges, createReturn, linkRefund }
