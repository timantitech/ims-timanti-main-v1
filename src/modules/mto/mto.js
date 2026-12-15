// Made-to-order: customer order line with no suitable piece -> PO -> manufacture -> receive -> catalogue -> allocate
const express = require('express')
const db = require('../../../supabase')
const config = require('../../config')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { normalizeCode, designFromSku } = require('../../lib/codes')
const { STATUS } = require('../../lib/status')
const svc = require('../../lib/pieceService')

const router = express.Router()
const now = () => new Date().toISOString()
const FLOW = ['waiting', 'po_created', 'in_manufacturing', 'received_hq', 'cataloguing', 'allocated', 'dispatched']
const MANUAL = ['po_created', 'in_manufacturing', 'received_hq', 'cataloguing', 'cancelled']   // allocated/dispatched happen via link-piece / fulfilment
const newNo = () => `MTO-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`

async function getMto(id) {
  const { data, error } = await db.from('mto_orders').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new HttpError(404, 'MTO record not found')
  return data
}
async function addEvent(id, status, note, actor) {
  await db.from('mto_events').insert({ mto_id: id, status, note: note || null, actor: actor || null })
}

// Best-effort push to the existing Google Sheets PO process (Apps Script web app)
async function notifySheet(mto, event) {
  if (!config.poSheetWebhookUrl) return
  try {
    await fetch(config.poSheetWebhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, mto }) })
  } catch (e) { console.error('PO sheet webhook failed:', e.message) }
}

// Used by the manual route AND by the order webhook when allocation finds no stock.
async function createMto(fields, actor) {
  const row = { mto_no: newNo(), quantity: 1, status: 'waiting', created_by: actor || 'system', ...fields,
    design_code: fields.design_code || designFromSku(fields.variant_sku) }
  const { data, error } = await db.from('mto_orders').insert(row).select().single()
  if (error) {
    if (error.code === '23505' && fields.shopify_line_item_id) {
      const { data: ex } = await db.from('mto_orders').select('*').eq('shopify_order_id', fields.shopify_order_id).eq('shopify_line_item_id', fields.shopify_line_item_id).neq('status', 'cancelled').maybeSingle()
      if (ex) return ex
    }
    throw new Error(error.message)
  }
  await addEvent(data.id, 'waiting', 'MTO record created', actor || 'system')
  notifySheet(data, 'created')
  return data
}

router.get('/', asyncHandler(async (req, res) => {
  let q = db.from('mto_orders').select('*').order('created_at', { ascending: false }).limit(200)
  if (req.query.status) q = q.eq('status', req.query.status)
  else if (req.query.open === '1') q = q.in('status', FLOW.slice(0, 6))
  const { data, error } = await q
  if (error) throw new Error(error.message)
  res.json({ success: true, mto: data })
}))

router.get('/:id', asyncHandler(async (req, res) => {
  const mto = await getMto(req.params.id)
  const { data: events } = await db.from('mto_events').select('*').eq('mto_id', mto.id).order('created_at', { ascending: false })
  res.json({ success: true, mto, events: events || [] })
}))

router.post('/', asyncHandler(async (req, res) => {
  const { shopify_order_id, shopify_order_name, shopify_line_item_id, variant_sku, customer_name, quantity, notes, expected_date } = req.body
  if (!shopify_order_id || !variant_sku) throw new HttpError(400, 'shopify_order_id and variant_sku are required')
  const mto = await createMto({ shopify_order_id: String(shopify_order_id), shopify_order_name, shopify_line_item_id: shopify_line_item_id ? String(shopify_line_item_id) : null,
    variant_sku, customer_name, quantity: quantity || 1, notes, expected_date: expected_date || null }, req.actor)
  res.status(201).json({ success: true, mto })
}))

// Link / update the purchase order (also what the Google Sheet script calls)
router.post('/:id/po', asyncHandler(async (req, res) => {
  const mto = await getMto(req.params.id)
  if (['allocated', 'dispatched', 'cancelled'].includes(mto.status)) throw new HttpError(409, `MTO is ${mto.status}`)
  const { po_code, vendor, po_sheet_ref, expected_date } = req.body
  if (!po_code) throw new HttpError(400, 'po_code is required')
  const patch = { po_code, vendor: vendor ?? mto.vendor, po_sheet_ref: po_sheet_ref ?? mto.po_sheet_ref, expected_date: expected_date ?? mto.expected_date, updated_at: now() }
  if (mto.status === 'waiting') patch.status = 'po_created'
  const { data } = await db.from('mto_orders').update(patch).eq('id', mto.id).select().single()
  await addEvent(mto.id, data.status, `PO ${po_code}${vendor ? ` with ${vendor}` : ''}`, req.actor)
  res.json({ success: true, mto: data })
}))

router.post('/:id/status', asyncHandler(async (req, res) => {
  const mto = await getMto(req.params.id)
  const { status, note } = req.body
  if (!MANUAL.includes(status)) throw new HttpError(400, `status must be one of ${MANUAL.join(', ')}`)
  if (['allocated', 'dispatched', 'cancelled'].includes(mto.status)) throw new HttpError(409, `MTO is already ${mto.status}`)
  if (status !== 'cancelled' && FLOW.indexOf(status) <= FLOW.indexOf(mto.status)) throw new HttpError(409, `Cannot move from ${mto.status} back to ${status}`)
  const { data } = await db.from('mto_orders').update({ status, updated_at: now() }).eq('id', mto.id).select().single()
  await addEvent(mto.id, status, note, req.actor)
  notifySheet(data, 'status')
  res.json({ success: true, mto: data })
}))

// Receive at HQ -> catalogue -> assign jewel code -> link the finished piece to the waiting order
router.post('/:id/link-piece', asyncHandler(async (req, res) => {
  const mto = await getMto(req.params.id)
  if (['allocated', 'dispatched', 'cancelled'].includes(mto.status)) throw new HttpError(409, `MTO is ${mto.status}`)
  if (!mto.shopify_order_id) throw new HttpError(400, 'MTO has no Shopify order to allocate against')
  const code = await svc.resolveCode(req.body.jewelcode)
  const { after } = await svc.transition(code, { from: [STATUS.AVAILABLE], to: STATUS.ALLOCATED, action: 'mto_allocated', actor: req.actor,
    patch: { order_id: mto.shopify_order_id }, meta: { mto_no: mto.mto_no },
    guard: p => { if (p.code_status !== 'verified') throw new HttpError(422, 'Assign a verified jewel code to this piece first') } })
  await db.from('orders').upsert({ shopify_order_id: mto.shopify_order_id, shopify_line_item_id: mto.shopify_line_item_id, variant_sku: after.variant_sku,
    jewelcode: code, status: 'allocated', type: 'mto', updated_at: now() }, { onConflict: 'shopify_order_id, shopify_line_item_id' })
  const { data } = await db.from('mto_orders').update({ status: 'allocated', linked_jewelcode: code, updated_at: now() }).eq('id', mto.id).select().single()
  await addEvent(mto.id, 'allocated', `Linked piece ${code}`, req.actor)
  notifySheet(data, 'allocated')
  res.json({ success: true, mto: data, piece: after })
}))

module.exports = { router, createMto, addEvent }
