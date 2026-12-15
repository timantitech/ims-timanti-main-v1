const express = require('express')
const db = require('../../../supabase')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { auth } = require('../../lib/auth')
const { normalizeCode, validateJewelCode, designFromSku } = require('../../lib/codes')
const { STATUS } = require('../../lib/status')
const svc = require('../../lib/pieceService')
const testLock = require('../../lib/testLock')

const router = express.Router()
const num = v => (v === '' || v === undefined || v === null ? null : Number(v))

const EDITABLE = ['title', 'variant_sku', 'variant_price', 'gross_wt_grams', 'net_wt_grams', 'diamond_wt_carats', 'diamond_pcs',
  'certificate_no', 'metal_quality', 'metal_tone', 'category', 'gati_id', 'ppl_code', 'po_code', 'design_code']

function clean(body) {
  const out = {}
  for (const k of EDITABLE) if (body[k] !== undefined) out[k] = body[k] === '' ? null : body[k]
  for (const k of ['variant_price', 'gross_wt_grams', 'net_wt_grams', 'diamond_wt_carats', 'diamond_pcs']) if (k in out) out[k] = num(out[k])
  if (out.variant_sku && !out.design_code) out.design_code = designFromSku(out.variant_sku)
  return out
}

// Search / list
router.get('/', asyncHandler(async (req, res) => {
  const { q, status, location, category, code_status } = req.query
  const limit = Math.min(parseInt(req.query.limit) || 50, 200), offset = parseInt(req.query.offset) || 0
  const s = q ? String(q).replace(/[^A-Za-z0-9 |._/-]/g, '').trim() : ''
  let cols = ['jewelcode', 'design_code', 'variant_sku', 'certificate_no', 'gati_id', 'ppl_code', 'po_code', 'title']
  const build = () => {
    let query = db.from('inventory_pieces').select('*', { count: 'exact' }).order('updated_at', { ascending: false }).range(offset, offset + limit - 1)
    if (status) query = query.eq('status', status)
    if (location) query = query.eq('location_id', location)
    if (category) query = query.eq('category', category)
    if (code_status) query = query.eq('code_status', code_status)
    if (s) query = query.or(cols.map(c => `${c}.ilike.%${s}%`).join(','))
    return query
  }
  let res1 = await build()
  // a column the search lists may not exist in your table (e.g. "title"): drop it and search the others instead of failing
  for (let i = 0; i < 6 && res1.error && s; i++) {
    const m = /column (?:\w+\.)?"?(\w+)"? does not exist/i.exec(res1.error.message || ''); if (!m || !cols.includes(m[1]) || cols.length < 2) break
    cols = cols.filter(c => c !== m[1]); res1 = await build()
  }
  const { data, count, error } = res1
  if (error) throw new Error(error.message)
  res.json({ success: true, total: count, pieces: data })
}))

router.get('/:code', asyncHandler(async (req, res) => {
  const piece = await svc.getPiece(req.params.code)
  const { data: events } = await db.from('inventory_events').select('*').eq('jewelcode', piece.jewelcode)
    .order('timestamp', { ascending: false }).limit(50)
  res.json({ success: true, piece, events: events || [] })
}))

router.post('/', auth('admin'), asyncHandler(async (req, res) => {
  const code = normalizeCode(req.body.jewelcode)
  const bad = validateJewelCode(code)
  if (bad) throw new HttpError(400, bad)
  if (!req.body.variant_sku) throw new HttpError(400, 'variant_sku is required')
  if (await svc.getPiece(code, { required: false })) throw new HttpError(409, `Jewel code ${code} already exists`)
  await testLock.assertTestLocations([req.body.location_id], 'New pieces')
  const row = { ...clean(req.body), jewelcode: code, status: STATUS.PENDING_RECEIPT, code_status: 'verified',
    product_class: 'finished_goods', class_physical: true, created_at: svc.now(), updated_at: svc.now() }
  const { data, error } = await db.from('inventory_pieces').insert(row).select().single()
  if (error) throw new Error(error.message)
  await svc.logEvent(code, 'create', { actor: req.actor, source: 'ims' })
  res.status(201).json({ success: true, piece: data })
}))

router.patch('/:code', auth('admin'), asyncHandler(async (req, res) => {
  const piece = await svc.getPiece(req.params.code)
  const patch = clean(req.body)
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to update')
  await testLock.assertTestLocations([piece.location_id, patch.location_id], `Piece ${piece.jewelcode}`)
  const { data, error } = await db.from('inventory_pieces').update({ ...patch, updated_at: svc.now() }).eq('jewelcode', piece.jewelcode).select().single()
  if (error) throw new Error(error.message)
  await svc.logEvent(piece.jewelcode, 'edit', { actor: req.actor, changes: patch })
  res.json({ success: true, piece: data })
}))

// "Mark Received into Stock": scan -> choose location -> piece becomes available there.
router.post('/:code/receive', asyncHandler(async (req, res) => {
  const { location_id } = req.body
  if (!location_id) throw new HttpError(400, 'location_id is required')
  const { data: loc } = await db.from('inventory_locations').select('location_id, is_active').eq('location_id', location_id).maybeSingle()
  if (!loc || !loc.is_active) throw new HttpError(400, `Unknown or inactive location ${location_id}`)
  const { after } = await svc.transition(req.params.code, {
    from: [STATUS.PENDING_RECEIPT], to: STATUS.AVAILABLE, action: 'receive', actor: req.actor,
    patch: { location_id, received_at: svc.now(), received_by: req.actor },
    guard: p => { if (p.code_status !== 'verified') throw new HttpError(422, `Piece ${p.jewelcode} has no verified jewel code yet - verify or assign it first`) }
  })
  res.json({ success: true, piece: after })
}))

// Link the barcode printed on a piece's tag (e.g. a Gati tag number) so scanning the tag finds the piece.
router.post('/:code/barcode', auth('admin'), asyncHandler(async (req, res) => {
  const piece = await svc.getPiece(req.params.code)
  const barcode = req.body.barcode ? normalizeCode(req.body.barcode) : null
  if (barcode) {
    if (barcode === piece.jewelcode) throw new HttpError(400, 'That is already the jewel code - no link needed')
    const other = await svc.getPiece(barcode, { required: false })
    if (other) throw new HttpError(409, `${barcode} is the jewel code of another piece`)
    const { data: used, error: ue } = await db.from('inventory_pieces').select('jewelcode').eq('tag_barcode', barcode).neq('jewelcode', piece.jewelcode).limit(1)
    if (ue) throw new HttpError(500, `${ue.message} - run db/migrations/004_transfer_reasons.sql`)
    if (used && used.length) throw new HttpError(409, `Barcode ${barcode} is already linked to ${used[0].jewelcode}`)
  }
  const { data, error } = await db.from('inventory_pieces').update({ tag_barcode: barcode, updated_at: svc.now() }).eq('jewelcode', piece.jewelcode).select().single()
  if (error) throw new Error(error.message)
  await svc.logEvent(piece.jewelcode, barcode ? 'barcode_linked' : 'barcode_unlinked', { actor: req.actor, barcode: barcode || piece.tag_barcode || undefined })
  res.json({ success: true, piece: data })
}))

// Put a held piece (customer collection) or a piece back from repair into sellable stock
router.post('/:code/release', asyncHandler(async (req, res) => {
  const note = String(req.body.note || '').trim()
  const current = await svc.getPiece(req.params.code)
  // a piece with a repair job is released by closing the job (Repairs page), so the job history stays complete
  const job = current.status === STATUS.REPAIR ? await require('../aftersales/repairs').openJobFor(current.jewelcode) : null
  if (job) throw new HttpError(409, `${current.jewelcode} has repair job ${job.repair_no} - receive, inspect and close it on the Repairs page`, { repair: job })
  if (current.status === STATUS.HOLD && /^RT-/.test(current.held_order_ref || '')) throw new HttpError(409, `${current.jewelcode} is on QC hold for return ${current.held_order_ref} - approve it on the Returns page`)
  if (current.status === STATUS.HOLD && /^BP-/.test(current.held_order_ref || '') && req.role !== 'admin') throw new HttpError(403, `${current.jewelcode} was paid for on buy plan ${current.held_order_ref} - sell it to ${current.held_for || 'the customer'}, or ask an admin to release it`)
  const { after } = await svc.transition(current.jewelcode, {
    from: [STATUS.HOLD, STATUS.REPAIR], to: STATUS.AVAILABLE, actor: req.actor,
    action: current.status === STATUS.REPAIR ? 'repair_returned' : 'hold_released',
    patch: { held_for: null, held_order_ref: null, held_since: null },
    meta: { held_for: current.held_for || undefined, note: note || undefined }
  })
  res.json({ success: true, piece: after })
}))

module.exports = router
