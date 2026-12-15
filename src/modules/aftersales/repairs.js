// Repairs (Phase 4, item 10): scan -> repair job (reason + condition) -> with vendor -> received + inspected -> closed.
// The jewel code never changes. A customer's own (sold) piece goes back to "sold" when the job closes;
// stock pieces go back to "available" (or to "hold" if they were held for a customer).
const express = require('express')
const db = require('../../../supabase')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { STATUS } = require('../../lib/status')
const svc = require('../../lib/pieceService')
const { now, newNo, getById, claim, money } = require('../../lib/records')

const router = express.Router()
const OPEN = ['open', 'with_vendor', 'returned']
const CAN_START_FROM = [STATUS.AVAILABLE, STATUS.HOLD, STATUS.RETURNED_QC, STATUS.SOLD, STATUS.REPAIR]

async function addEvent(id, status, note, actor) {
  const { error } = await db.from('repair_events').insert({ repair_id: id, status, note: note || null, actor: actor || null })
  if (error) console.error('repair_events insert failed:', error.message)
}

async function openJobFor(jewelcode) {
  const { data, error } = await db.from('repair_jobs').select('*').eq('jewelcode', jewelcode).in('status', OPEN).limit(1)
  if (error) return null           // table not created yet (migration 007): behave as before
  return data && data[0] || null
}

// Used by the route below and by the return QC "repair" decision
async function openRepair(rawCode, fields, actor) {
  const code = await svc.resolveCode(rawCode)
  const piece = await svc.getPiece(code)
  const reason = String(fields.reason || '').trim()
  if (!reason) throw new HttpError(400, 'Enter the repair reason')
  const existing = await openJobFor(piece.jewelcode)
  if (existing) throw new HttpError(409, `${piece.jewelcode} already has an open repair job ${existing.repair_no}`, { repair: existing })
  if (!CAN_START_FROM.includes(piece.status)) throw new HttpError(409, `Piece ${piece.jewelcode} is "${piece.status}" - a repair can start from ${CAN_START_FROM.join(', ')}`)
  const source = fields.source || (piece.status === STATUS.SOLD ? 'customer' : piece.status === STATUS.RETURNED_QC ? 'return' : 'stock')
  const job = { repair_no: newNo('RP'), jewelcode: piece.jewelcode, source, reason, condition_in: fields.condition_in || null,
    customer_name: fields.customer_name || piece.held_for || null, shopify_order_id: fields.shopify_order_id || piece.order_id || null,
    return_id: fields.return_id || null, vendor: fields.vendor || null, estimated_cost: money(fields.estimated_cost), expected_date: fields.expected_date || null,
    previous_status: piece.status === STATUS.REPAIR ? (fields.previous_status || STATUS.AVAILABLE) : piece.status,
    location_id: fields.location_id || piece.location_id || null, status: 'open', created_by: actor }
  if (piece.status !== STATUS.REPAIR) {
    const patch = fields.location_id ? { location_id: fields.location_id } : {}
    await svc.transition(piece.jewelcode, { from: [piece.status], to: STATUS.REPAIR, action: 'repair_opened', actor, patch,
      meta: { repair_no: job.repair_no, reason, customer: job.customer_name || undefined } })
  } else {
    await svc.logEvent(piece.jewelcode, 'repair_opened', { actor, repair_no: job.repair_no, reason })
  }
  const { data, error } = await db.from('repair_jobs').insert(job).select().single()
  if (error) {     // put the piece back so it is never stuck in repair without a job
    if (piece.status !== STATUS.REPAIR) await svc.transition(piece.jewelcode, { from: [STATUS.REPAIR], to: piece.status, action: 'repair_rollback', actor }).catch(() => {})
    throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? `${piece.jewelcode} already has an open repair job` : error.message)
  }
  await addEvent(data.id, 'open', `Opened: ${reason}${job.condition_in ? ` · condition: ${job.condition_in}` : ''}`, actor)
  return data
}

router.get('/', asyncHandler(async (req, res) => {
  let q = db.from('repair_jobs').select('*').order('created_at', { ascending: false }).limit(200)
  if (req.query.status) q = q.eq('status', req.query.status)
  else if (req.query.open === '1') q = q.in('status', OPEN)
  if (req.query.jewelcode) q = q.eq('jewelcode', String(req.query.jewelcode).toUpperCase())
  const { data, error } = await q
  if (error) throw new Error(error.message)
  res.json({ success: true, repairs: data })
}))

router.get('/:id', asyncHandler(async (req, res) => {
  const job = await getById('repair_jobs', req.params.id, 'Repair job')
  const { data: events } = await db.from('repair_events').select('*').eq('repair_id', job.id).order('created_at', { ascending: false })
  res.json({ success: true, repair: job, events: events || [], piece: await svc.getPiece(job.jewelcode, { required: false }) })
}))

router.post('/', asyncHandler(async (req, res) => {
  if (!req.body.jewelcode) throw new HttpError(400, 'Scan the piece (jewelcode)')
  res.status(201).json({ success: true, repair: await openRepair(req.body.jewelcode, req.body, req.actor) })
}))

// Track progress: open -> with_vendor; open / with_vendor -> returned (received back and inspected);
// returned -> with_vendor again when the inspection failed.
router.post('/:id/progress', asyncHandler(async (req, res) => {
  const job = await getById('repair_jobs', req.params.id, 'Repair job')
  const { status, note } = req.body
  const allowed = { with_vendor: ['open', 'returned'], returned: ['open', 'with_vendor'] }
  if (!allowed[status]) throw new HttpError(400, 'status must be with_vendor or returned')
  if (!allowed[status].includes(job.status)) throw new HttpError(409, `Repair ${job.repair_no} is ${job.status}; cannot mark ${status.replace('_', ' ')}`)
  const patch = { status }
  if (status === 'with_vendor') { if (req.body.vendor) patch.vendor = req.body.vendor; if (req.body.expected_date) patch.expected_date = req.body.expected_date; patch.qc_passed = null }
  if (status === 'returned') {
    if (req.body.qc_passed === undefined) throw new HttpError(400, 'Inspect the piece: say whether it passed (qc_passed true/false)')
    Object.assign(patch, { condition_out: req.body.condition_out || null, qc_passed: req.body.qc_passed === true || req.body.qc_passed === 'true', final_cost: money(req.body.final_cost) })
  }
  const data = await claim('repair_jobs', job.id, [job.status], patch)
  const text = status === 'with_vendor' ? `Sent to ${patch.vendor || job.vendor || 'vendor'}` : `Received back · inspection ${patch.qc_passed ? 'passed' : 'FAILED'}${patch.condition_out ? ` · ${patch.condition_out}` : ''}`
  await addEvent(job.id, status, [text, note].filter(Boolean).join(' · '), req.actor)
  await svc.logEvent(job.jewelcode, status === 'with_vendor' ? 'repair_with_vendor' : 'repair_received', { actor: req.actor, repair_no: job.repair_no, qc_passed: patch.qc_passed })
  res.json({ success: true, repair: data })
}))

// Close: only after the piece is back and passed inspection. The piece leaves "repair".
router.post('/:id/close', asyncHandler(async (req, res) => {
  const job = await getById('repair_jobs', req.params.id, 'Repair job')
  if (job.status !== 'returned') throw new HttpError(409, `Repair ${job.repair_no} is ${job.status} - receive and inspect the piece first`)
  if (!job.qc_passed) throw new HttpError(422, 'The piece failed inspection - send it back to the vendor, or mark it received again after checking')
  const back = [STATUS.SOLD, STATUS.HOLD].includes(job.previous_status) ? job.previous_status : STATUS.AVAILABLE
  const data = await claim('repair_jobs', job.id, ['returned'], { status: 'closed', closed_by: req.actor, closed_at: now() })
  const { after } = await svc.transition(job.jewelcode, { from: [STATUS.REPAIR], to: back, action: 'repair_closed', actor: req.actor,
    meta: { repair_no: job.repair_no, note: req.body.note || undefined, back_to: back } })
  await addEvent(job.id, 'closed', req.body.note || `Closed · piece is ${back}`, req.actor)
  if (job.return_id) await db.from('inventory_returns').update({ status: 'approved', updated_at: now() }).eq('id', job.return_id).eq('status', 'in_repair')
  res.json({ success: true, repair: data, piece: after })
}))

router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const job = await getById('repair_jobs', req.params.id, 'Repair job')
  if (job.status !== 'open') throw new HttpError(409, 'Only a job that has not gone to the vendor can be cancelled')
  const back = [STATUS.SOLD, STATUS.HOLD, STATUS.RETURNED_QC].includes(job.previous_status) ? job.previous_status : STATUS.AVAILABLE
  const data = await claim('repair_jobs', job.id, ['open'], { status: 'cancelled', closed_by: req.actor, closed_at: now() })
  await svc.transition(job.jewelcode, { from: [STATUS.REPAIR], to: back, action: 'repair_cancelled', actor: req.actor, meta: { repair_no: job.repair_no } })
  await addEvent(job.id, 'cancelled', req.body.note, req.actor)
  if (job.return_id) await db.from('inventory_returns').update({ status: 'qc_pending', qc_decision: null, updated_at: now() }).eq('id', job.return_id)
  res.json({ success: true, repair: data })
}))

module.exports = { router, openRepair, openJobFor }
