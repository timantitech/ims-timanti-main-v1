// Draft-order sales: scan the exact piece -> reserve it -> add it to a Shopify draft order
const express = require('express')
const db = require('../../../supabase')
const config = require('../../config')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { gql, assertNoUserErrors } = require('../../lib/shopify')
const { normalizeCode, toGid, numericId } = require('../../lib/codes')
const { STATUS } = require('../../lib/status')
const svc = require('../../lib/pieceService')

const router = express.Router()
const now = () => new Date().toISOString()
const ATTR = '_jewel_code'     // leading underscore hides it from the customer on invoices/emails
const draftGid = id => toGid('DraftOrder', id)

const DRAFT_Q = `query($id:ID!){ draftOrder(id:$id){ id name status invoiceUrl totalPriceSet{ shopMoney{ amount currencyCode } }
  lineItems(first:100){ nodes{ title quantity sku variant{ id } customAttributes{ key value }
    originalUnitPriceSet{ shopMoney{ amount } } appliedDiscount{ value valueType title description } } } } }`

function lineToInput(n) {
  const input = { quantity: n.quantity, customAttributes: (n.customAttributes || []).map(a => ({ key: a.key, value: a.value })) }
  if (n.variant?.id) input.variantId = n.variant.id
  else { input.title = n.title; input.originalUnitPrice = n.originalUnitPriceSet.shopMoney.amount }
  if (n.appliedDiscount) input.appliedDiscount = { value: n.appliedDiscount.value, valueType: n.appliedDiscount.valueType,
    title: n.appliedDiscount.title || undefined, description: n.appliedDiscount.description || undefined }
  return input
}
const codeOf = n => (n.customAttributes || []).find(a => a.key === ATTR)?.value || null

async function fetchDraft(id) {
  const { data } = await gql(DRAFT_Q, { id: draftGid(id) })
  if (!data.draftOrder) throw new HttpError(404, 'Draft order not found in Shopify')
  return data.draftOrder
}

async function variantFor(piece) {
  if (piece.shopify_variant_id) return piece.shopify_variant_id
  const { data } = await db.from('shopify_variants').select('shopify_variant_id').eq('sku', piece.variant_sku).limit(1).maybeSingle()
  if (!data) throw new HttpError(422, `No Shopify variant known for SKU ${piece.variant_sku} - run the Shopify catalogue import and match first`)
  return data.shopify_variant_id
}

// A piece that was on hold for a customer goes back on hold (not on sale) when its draft is removed/cancelled/expired
async function release(code, actor, action, expectDraft) {
  try {
    const p = await svc.getPiece(code, { required: false })
    const to = p && p.held_for ? STATUS.HOLD : STATUS.AVAILABLE
    await svc.transition(code, { from: [STATUS.RESERVED], to, action, actor,
      patch: { reserved_draft_id: null, reserved_until: null },
      guard: p => { if (expectDraft && p.reserved_draft_id !== String(expectDraft)) throw new HttpError(409, 'reserved elsewhere') } })
  } catch (e) { if (!(e instanceof HttpError)) throw e }
}

// Scan a piece into a draft. No draft_id = start a new draft with this piece as its first line.
router.post('/scan', asyncHandler(async (req, res) => {
  const code = await svc.resolveCode(req.body.jewelcode)
  const draftId = req.body.draft_id ? numericId(req.body.draft_id) : null
  const until = new Date(Date.now() + config.reservation.draftHours * 3600 * 1000).toISOString()

  const piece = await svc.getPiece(code)
  const variantId = await variantFor(piece)
  // Reserve FIRST - this is the step that stops two staff selling the same piece.
  // HOLD is allowed: a piece kept for a customer collection can be sold to that customer
  await svc.transition(code, { from: [STATUS.AVAILABLE, STATUS.HOLD], to: STATUS.RESERVED, action: 'draft_reserved', actor: req.actor,
    patch: { reserved_draft_id: draftId || 'PENDING', reserved_until: until } })
  try {
    const newLine = { variantId, quantity: 1, customAttributes: [{ key: ATTR, value: code }] }
    let draft
    if (!draftId) {
      const { data } = await gql(`mutation($input: DraftOrderInput!){ draftOrderCreate(input:$input){ draftOrder{ id name } userErrors{ field message } } }`,
        { input: { lineItems: [newLine], note: req.body.note || undefined, email: req.body.email || undefined, tags: ['IMS'] } })
      assertNoUserErrors(data.draftOrderCreate.userErrors)
      draft = data.draftOrderCreate.draftOrder
      await db.from('sales_drafts').insert({ draft_id: numericId(draft.id), draft_name: draft.name, created_by: req.actor })
      await db.from('inventory_pieces').update({ reserved_draft_id: numericId(draft.id) }).eq('jewelcode', code)
    } else {
      const current = await fetchDraft(draftId)
      if (current.status !== 'OPEN') throw new HttpError(409, `Draft ${current.name} is ${current.status}, not open`)
      if (current.lineItems.nodes.some(n => codeOf(n) === code)) throw new HttpError(409, `${code} is already on ${current.name}`)
      const lineItems = [...current.lineItems.nodes.map(lineToInput), newLine]
      const { data } = await gql(`mutation($id:ID!, $input: DraftOrderInput!){ draftOrderUpdate(id:$id, input:$input){ draftOrder{ id name } userErrors{ field message } } }`,
        { id: draftGid(draftId), input: { lineItems } })
      assertNoUserErrors(data.draftOrderUpdate.userErrors)
      draft = data.draftOrderUpdate.draftOrder
      await db.from('sales_drafts').update({ updated_at: now() }).eq('draft_id', String(draftId))
    }
    await svc.logEvent(code, 'draft_line_added', { actor: req.actor, draft_id: numericId(draft.id), draft_name: draft.name })
    res.json({ success: true, draft_id: numericId(draft.id), draft_name: draft.name, jewelcode: code })
  } catch (e) {
    await release(code, req.actor, 'draft_reserve_rollback')   // Shopify failed -> never leave the piece stuck
    throw e
  }
}))

router.get('/', asyncHandler(async (req, res) => {
  const { data: drafts, error } = await db.from('sales_drafts').select('*').eq('status', req.query.status || 'open').order('created_at', { ascending: false }).limit(50)
  if (error) throw new Error(error.message)
  const ids = drafts.map(d => d.draft_id)
  const { data: pieces } = ids.length ? await db.from('inventory_pieces').select('jewelcode, title, variant_sku, reserved_draft_id, reserved_until').in('reserved_draft_id', ids) : { data: [] }
  res.json({ success: true, drafts: drafts.map(d => ({ ...d, pieces: (pieces || []).filter(p => p.reserved_draft_id === d.draft_id) })) })
}))

router.get('/:id', asyncHandler(async (req, res) => {
  const draft = await fetchDraft(req.params.id)
  res.json({ success: true, draft, pieces: draft.lineItems.nodes.map(n => ({ title: n.title, sku: n.sku, jewelcode: codeOf(n) })) })
}))

router.post('/:id/remove', asyncHandler(async (req, res) => {
  const code = normalizeCode(req.body.jewelcode)
  const draft = await fetchDraft(req.params.id)
  if (draft.status !== 'OPEN') throw new HttpError(409, `Draft is ${draft.status}`)
  const keep = draft.lineItems.nodes.filter(n => codeOf(n) !== code)
  if (keep.length === draft.lineItems.nodes.length) throw new HttpError(404, `${code} is not on this draft`)
  if (!keep.length) throw new HttpError(400, 'A draft needs at least one line - cancel the draft instead')
  const { data } = await gql(`mutation($id:ID!, $input: DraftOrderInput!){ draftOrderUpdate(id:$id, input:$input){ userErrors{ field message } } }`,
    { id: draftGid(req.params.id), input: { lineItems: keep.map(lineToInput) } })
  assertNoUserErrors(data.draftOrderUpdate.userErrors)
  await release(code, req.actor, 'draft_line_removed', req.params.id)
  res.json({ success: true })
}))

// Complete the draft in Shopify and tie each reserved piece to the new order immediately.
router.post('/:id/complete', asyncHandler(async (req, res) => {
  if (config.testOnly) throw new HttpError(403, 'KA-TEST testing mode: completing a draft would create a real Shopify order, so it is switched off. Cancel the draft instead.')
  const id = numericId(req.params.id)
  const { data } = await gql(`mutation($id:ID!, $pp:Boolean){ draftOrderComplete(id:$id, paymentPending:$pp){
      draftOrder{ id order{ id name } } userErrors{ field message } } }`, { id: draftGid(id), pp: req.body.payment_pending !== false })
  assertNoUserErrors(data.draftOrderComplete.userErrors)
  const order = data.draftOrderComplete.draftOrder.order
  const orderId = numericId(order.id)
  const { data: pieces } = await db.from('inventory_pieces').select('*').eq('reserved_draft_id', id).eq('status', STATUS.RESERVED)
  for (const p of pieces || []) {
    const patch = { order_id: orderId, reserved_draft_id: null, reserved_until: null }
    if (p.held_for) Object.assign(patch, { held_for: null, held_order_ref: null, held_since: null })   // the customer bought it: hold is done
    await svc.transition(p.jewelcode, { from: [STATUS.RESERVED], to: STATUS.ALLOCATED, action: 'draft_converted', actor: req.actor,
      patch, meta: { draft_id: id, order_name: order.name } })
  }
  await db.from('sales_drafts').update({ status: 'completed', order_id: orderId, completed_at: now(), updated_at: now() }).eq('draft_id', id)
  res.json({ success: true, order_id: orderId, order_name: order.name, allocated: (pieces || []).map(p => p.jewelcode) })
}))

router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const id = numericId(req.params.id)
  try {
    const { data } = await gql(`mutation($input: DraftOrderDeleteInput!){ draftOrderDelete(input:$input){ deletedId userErrors{ field message } } }`, { input: { id: draftGid(id) } })
    assertNoUserErrors(data.draftOrderDelete.userErrors)
  } catch (e) { if (!/not found|does not exist/i.test(e.message)) throw e }
  await releaseDraft(id, req.actor, 'draft_cancelled')
  res.json({ success: true })
}))

async function releaseDraft(draftId, actor, action) {
  const { data: pieces } = await db.from('inventory_pieces').select('jewelcode').eq('reserved_draft_id', String(draftId)).eq('status', STATUS.RESERVED)
  for (const p of pieces || []) await release(p.jewelcode, actor, action)
  await db.from('sales_drafts').update({ status: 'cancelled', updated_at: now() }).eq('draft_id', String(draftId)).eq('status', 'open')
  return (pieces || []).length
}

// Expire stale reservations (rule: a piece stays reserved for DRAFT_RESERVATION_HOURS, default 24h)
async function sweepExpired() {
  const { data } = await db.from('inventory_pieces').select('jewelcode').eq('status', STATUS.RESERVED)
    .not('reserved_draft_id', 'is', null).lt('reserved_until', now()).limit(100)
  for (const p of data || []) await release(p.jewelcode, 'system', 'reservation_expired')
  return (data || []).length
}
function startSweeper() { setInterval(() => sweepExpired().catch(e => console.error('sweeper:', e.message)), 5 * 60 * 1000).unref() }

module.exports = { router, releaseDraft, sweepExpired, startSweeper, ATTR }
