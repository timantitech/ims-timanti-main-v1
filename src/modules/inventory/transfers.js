// Location-to-location transfers: list -> scan out (dispatch) -> in_transit -> scan in (receive)
const express = require('express')
const db = require('../../../supabase')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { normalizeCode } = require('../../lib/codes')
const { STATUS, TRANSFER_REASONS } = require('../../lib/status')
const svc = require('../../lib/pieceService')
const testLock = require('../../lib/testLock')

const router = express.Router()
const now = () => new Date().toISOString()
const newNo = () => `TR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
const challanNo = () => `CH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
const CHALLAN_COLS = 'jewelcode, title, variant_sku, design_code, category, gross_wt_grams, net_wt_grams, diamond_wt_carats, diamond_pcs, certificate_no, variant_price, metal_quality, metal_tone'

async function getTransfer(id) {
  const { data, error } = await db.from('inventory_transfers').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new HttpError(404, 'Transfer not found')
  return data
}
// Style number = the piece's design code, or the first part of its variant SKU (RG00002 in RG00002|W|18|...)
const styleNo = p => (p && (p.design_code || String(p.variant_sku || '').split('|')[0])) || null
const ITEM_PIECE_COLS = 'jewelcode, design_code, variant_sku, title, category, gross_wt_grams, net_wt_grams, diamond_wt_carats'

// Repair transfers: what kind of repair (shown on the screen, the challan and the repair job)
const REPAIR_TYPES = { resize: 'Resize / sizing', stone_loose: 'Stone loose', stone_replace: 'Stone missing / replace', polish: 'Polish / rhodium',
  solder: 'Broken / solder', clasp: 'Clasp / lock / screw', engraving: 'Engraving', recheck: 'Quality re-check', other: 'Other' }
const num = v => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v))
const needs008 = e => /repair_|_wt_out|item_note|column/i.test(e.message || '')
  ? new HttpError(409, 'Repair details need db/migrations/008_transfer_repair_details.sql - run it in the Supabase SQL editor.') : new Error(e.message)

// Add one piece to a draft transfer (used by scanning and by "choose pieces" when creating a transfer)
async function addPiece(t, raw, actor, extra = {}) {
  // a plain jewel code picks the next available unit at the source location (021799 -> 021799-001)
  const code = await svc.resolveCode(raw, { location: t.from_location, statuses: [STATUS.AVAILABLE] })
  if (!(await svc.getPiece(code, { required: false }))) throw new HttpError(404, await notInImsMessage(code, t.from_location))
  const { after } = await svc.transition(code, {
    from: [STATUS.AVAILABLE], to: STATUS.RESERVED, action: 'transfer_listed', actor,
    patch: { transfer_id: t.id }, meta: { transfer_no: t.transfer_no },
    guard: p => { if (p.location_id !== t.from_location) throw new HttpError(409, `Piece ${p.jewelcode} is at ${p.location_id}, not ${t.from_location}`) }
  })
  const row = { transfer_id: t.id, jewelcode: after.jewelcode }
  if (t.reason === 'repair') Object.assign(row, {   // weights when it left: what was typed, else what IMS has
    gross_wt_out: num(extra.gross_wt_out) ?? num(after.gross_wt_grams), net_wt_out: num(extra.net_wt_out) ?? num(after.net_wt_grams),
    diamond_wt_out: num(extra.diamond_wt_out) ?? num(after.diamond_wt_carats), item_note: String(extra.note || '').trim() || null })
  let { error } = await db.from('inventory_transfer_items').insert(row)
  if (error && t.reason === 'repair' && needs008(error) instanceof HttpError) ({ error } = await db.from('inventory_transfer_items').insert({ transfer_id: t.id, jewelcode: after.jewelcode }))
  if (error) { // roll the reservation back
    await svc.transition(after.jewelcode, { from: [STATUS.RESERVED], to: STATUS.AVAILABLE, patch: { transfer_id: null }, action: 'transfer_rollback', actor })
    throw new Error(error.message)
  }
  return after
}

// Explain a scan that matches no IMS piece: often the code is in Shopify but was never received into IMS
async function notInImsMessage(code, location) {
  let inShopify = false
  try { inShopify = await require('../shopify/receive').hasShopifyCode(code) } catch (_) {}
  return inShopify
    ? `${code} is in Shopify but not in the IMS database yet. Receive it first: Receive stock > scan ${code} > choose ${location || 'the location'} > Confirm received. Then scan it here.`
    : `Piece ${code} not found in IMS or Shopify. Check the code on the label.`
}

async function items(id) {
  const { data } = await db.from('inventory_transfer_items').select('*').eq('transfer_id', id).order('jewelcode')
  const list = data || []
  // add the piece details (style number, SKU, title, weights) so the transfer screen shows more than the jewel code
  const codes = list.map(i => i.jewelcode), by = new Map()
  for (let i = 0; i < codes.length; i += 200) {
    const { data: ps } = await db.from('inventory_pieces').select(ITEM_PIECE_COLS).in('jewelcode', codes.slice(i, i + 200))
    for (const p of ps || []) by.set(p.jewelcode, p)
  }
  return list.map(i => { const p = by.get(i.jewelcode); return { ...i, style_no: styleNo(p), variant_sku: p?.variant_sku || null, title: p?.title || null,
    category: p?.category || null, gross_wt_grams: p?.gross_wt_grams ?? null, net_wt_grams: p?.net_wt_grams ?? null, diamond_wt_carats: p?.diamond_wt_carats ?? null } })
}

router.get('/', asyncHandler(async (req, res) => {
  let q = db.from('inventory_transfers').select('*').order('created_at', { ascending: false }).limit(100)
  if (req.query.status) q = q.eq('status', req.query.status)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  // add each transfer's pieces: how many, and their style numbers, so the list shows what is in it
  const ids = data.map(t => t.id), its = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data: rows } = await db.from('inventory_transfer_items').select('transfer_id, jewelcode').in('transfer_id', ids.slice(i, i + 100))
    its.push(...(rows || []))
  }
  const codes = [...new Set(its.map(i => i.jewelcode))], by = new Map()
  for (let i = 0; i < codes.length; i += 200) {
    const { data: ps } = await db.from('inventory_pieces').select('jewelcode, design_code, variant_sku').in('jewelcode', codes.slice(i, i + 200))
    for (const p of ps || []) by.set(p.jewelcode, p)
  }
  const transfers = data.map(t => {
    const mine = its.filter(i => i.transfer_id === t.id)
    return { ...t, piece_count: mine.length, style_nos: [...new Set(mine.map(i => styleNo(by.get(i.jewelcode))).filter(Boolean))], jewelcodes: mine.map(i => i.jewelcode) }
  })
  res.json({ success: true, transfers })
}))

router.get('/repair-types', (req, res) => res.json({ success: true, types: Object.entries(REPAIR_TYPES).map(([value, label]) => ({ value, label })) }))

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, transfer: await getTransfer(req.params.id), items: await items(req.params.id) })
}))

// Challan (Phase 4, item 9): the delivery document for a transfer, with every piece and the weight totals.
// The challan number is fixed when the transfer is dispatched; before that the challan is a preview.
router.get('/:id/challan', asyncHandler(async (req, res) => {
  const t = await getTransfer(req.params.id)
  const list = await items(t.id)
  const codes = list.map(i => i.jewelcode)
  const pieces = []
  for (let i = 0; i < codes.length; i += 200) {
    const { data } = await db.from('inventory_pieces').select(CHALLAN_COLS).in('jewelcode', codes.slice(i, i + 200))
    pieces.push(...(data || []))
  }
  const by = new Map(pieces.map(p => [p.jewelcode, p]))
  const rows = list.map((it, n) => { const p = by.get(it.jewelcode) || { jewelcode: it.jewelcode }
    return { line: n + 1, ...p, style_no: styleNo(p), item_status: it.status, condition: it.condition || null, condition_note: it.condition_note || null,
      gross_wt_out: it.gross_wt_out ?? null, net_wt_out: it.net_wt_out ?? null, diamond_wt_out: it.diamond_wt_out ?? null, item_note: it.item_note || null } })
  const sum = k => Math.round(rows.reduce((a, r) => a + (Number(r[k.replace('_grams', '_out').replace('_carats', '_out')] ?? r[k]) || 0), 0) * 1000) / 1000
  const { data: locs } = await db.from('inventory_locations').select('location_id, location_name, city').in('location_id', [t.from_location, t.to_location])
  res.json({ success: true, challan: { challan_no: t.challan_no || null, draft: !t.challan_no, date: t.challan_generated_at || t.dispatched_at || now(),
    transfer: t, from: (locs || []).find(l => l.location_id === t.from_location) || { location_id: t.from_location },
    to: (locs || []).find(l => l.location_id === t.to_location) || { location_id: t.to_location }, rows,
    totals: { pieces: rows.length, gross_wt_grams: sum('gross_wt_grams'), net_wt_grams: sum('net_wt_grams'), diamond_wt_carats: Math.round(sum('diamond_wt_carats') * 100) / 100, diamond_pcs: sum('diamond_pcs'), value: sum('variant_price') } } })
}))

router.post('/', asyncHandler(async (req, res) => {
  const { from_location, to_location, notes } = req.body
  const reason = req.body.reason || 'stock_move'
  const customer_name = String(req.body.customer_name || '').trim()
  const order_ref = String(req.body.order_ref || '').trim()
  if (!from_location || !to_location) throw new HttpError(400, 'from_location and to_location are required')
  if (from_location === to_location) throw new HttpError(400, 'From and to locations must differ')
  await testLock.assertTestLocations([from_location, to_location], 'Transfers')
  if (!TRANSFER_REASONS[reason]) throw new HttpError(400, `Unknown reason "${reason}" - use ${Object.keys(TRANSFER_REASONS).join(', ')}`)
  if (reason === 'customer_collection' && !customer_name) throw new HttpError(400, 'Enter the customer name for a customer collection')
  const { data: locs } = await db.from('inventory_locations').select('location_id, is_active').in('location_id', [from_location, to_location])
  if ((locs || []).length !== 2 || locs.some(l => !l.is_active)) throw new HttpError(400, 'Both locations must exist and be active')
  const row = { transfer_no: newNo(), from_location, to_location, notes: notes || null, created_by: req.actor,
    reason, customer_name: customer_name || null, order_ref: order_ref || null }
  if (reason === 'repair') {
    const type = String(req.body.repair_type || '').trim()
    if (!REPAIR_TYPES[type]) throw new HttpError(400, 'Choose the kind of repair')
    const details = String(req.body.repair_details || '').trim()
    if (type === 'other' && !details) throw new HttpError(400, 'Describe the repair')
    Object.assign(row, { repair_type: type, repair_details: details || null, repair_vendor: String(req.body.repair_vendor || '').trim() || null,
      repair_expected_date: req.body.repair_expected_date || null, repair_estimated_cost: num(req.body.repair_estimated_cost) })
  }
  const { data, error } = await db.from('inventory_transfers').insert(row).select().single()
  if (error) throw needs008(error)
  // pieces chosen in the form: add each one (a piece that cannot go is reported, the rest are added)
  const added = [], errors = []
  for (const p of Array.isArray(req.body.pieces) ? req.body.pieces.slice(0, 500) : []) {
    const code = typeof p === 'string' ? p : p.jewelcode
    try { added.push((await addPiece(data, code, req.actor, typeof p === 'object' ? p : {})).jewelcode) } catch (e) { errors.push({ jewelcode: code, error: e.message }) }
  }
  res.status(201).json({ success: true, transfer: data, added, errors, items: added.length ? await items(data.id) : [] })
}))


// Scan a piece onto a draft transfer (reserves it so it cannot be sold while being packed)
router.post('/:id/items', asyncHandler(async (req, res) => {
  const t = await getTransfer(req.params.id)
  if (t.status !== 'draft') throw new HttpError(409, `Transfer is ${t.status}; pieces can only be added to a draft`)
  const after = await addPiece(t, req.body.jewelcode, req.actor, req.body)
  res.status(201).json({ success: true, piece: after, items: await items(t.id) })
}))

router.delete('/:id/items/:code', asyncHandler(async (req, res) => {
  const t = await getTransfer(req.params.id)
  if (t.status !== 'draft') throw new HttpError(409, 'Only draft transfers can be changed')
  const code = normalizeCode(req.params.code)
  await svc.transition(code, { from: [STATUS.RESERVED], to: STATUS.AVAILABLE, patch: { transfer_id: null }, action: 'transfer_unlisted', actor: req.actor,
    guard: p => { if (p.transfer_id !== t.id) throw new HttpError(409, 'Piece is not on this transfer') } })
  await db.from('inventory_transfer_items').delete().eq('transfer_id', t.id).eq('jewelcode', code)
  res.json({ success: true, items: await items(t.id) })
}))

// Dispatch: everything listed becomes in_transit
router.post('/:id/dispatch', asyncHandler(async (req, res) => {
  const t = await getTransfer(req.params.id)
  if (t.status !== 'draft') throw new HttpError(409, `Transfer is already ${t.status}`)
  const list = await items(t.id)
  if (!list.length) throw new HttpError(400, 'Scan at least one piece before dispatching')
  const { data: claimed } = await db.from('inventory_transfers').update({ status: 'in_transit', dispatched_by: req.actor, dispatched_at: now(), updated_at: now(),
    challan_no: challanNo(), challan_generated_at: now() })
    .eq('id', t.id).eq('status', 'draft').select().maybeSingle()
  if (!claimed) throw new HttpError(409, 'Transfer was dispatched by someone else')
  for (const it of list) {
    await svc.transition(it.jewelcode, { from: [STATUS.RESERVED], to: STATUS.IN_TRANSIT, action: 'transfer_dispatched', actor: req.actor, meta: { transfer_no: t.transfer_no, to: t.to_location } })
    await db.from('inventory_transfer_items').update({ status: 'in_transit', scanned_out_at: now(), scanned_out_by: req.actor }).eq('id', it.id)
  }
  res.json({ success: true, transfer: claimed, items: await items(t.id) })
}))

// Receive: scan each piece at the destination
router.post('/:id/receive', asyncHandler(async (req, res) => {
  const t = await getTransfer(req.params.id)
  if (!['in_transit', 'partially_received'].includes(t.status)) throw new HttpError(409, `Transfer is ${t.status}`)
  const waiting = (await items(t.id)).filter(i => i.status === 'in_transit').map(i => i.jewelcode)
  const code = await svc.resolveCode(req.body.jewelcode, { codes: waiting })
  const list = await items(t.id)
  const item = list.find(i => i.jewelcode === code)
  if (!item) throw new HttpError(404, `Piece ${code} is not on transfer ${t.transfer_no}`)
  if (item.status === 'received') throw new HttpError(409, `Piece ${code} was already received`)
  if (item.status === 'missing') throw new HttpError(409, `Piece ${code} was recorded as missing on this transfer`)
  // Stock moves arrive as available; customer collections go on hold for that customer; repairs arrive as repair.
  // A piece received DAMAGED always arrives as repair (not for sale), with the note on the challan line.
  const damaged = req.body.condition === 'damaged'
  const conditionNote = String(req.body.condition_note || '').trim()
  if (damaged && !conditionNote) throw new HttpError(400, 'Describe the damage (condition_note)')
  const reason = TRANSFER_REASONS[t.reason] ? t.reason : 'stock_move'
  const arrivesAs = damaged ? STATUS.REPAIR : TRANSFER_REASONS[reason].arrivesAs
  const patch = { location_id: t.to_location, transfer_id: null }
  if (arrivesAs === STATUS.HOLD) Object.assign(patch, { held_for: t.customer_name || null, held_order_ref: t.order_ref || null, held_since: now() })
  const { after } = await svc.transition(code, { from: [STATUS.IN_TRANSIT], to: arrivesAs,
    action: damaged ? 'transfer_received_damaged' : arrivesAs === STATUS.HOLD ? 'transfer_received_hold' : arrivesAs === STATUS.REPAIR ? 'transfer_received_repair' : 'transfer_received', actor: req.actor,
    patch, meta: { transfer_no: t.transfer_no, from: t.from_location, reason, customer: t.customer_name || undefined, order_ref: t.order_ref || undefined, damage: damaged ? conditionNote : undefined } })
  await db.from('inventory_transfer_items').update({ status: 'received', scanned_in_at: now(), scanned_in_by: req.actor, condition: damaged ? 'damaged' : 'ok', condition_note: damaged ? conditionNote : null }).eq('id', item.id)
  // A piece that arrives for repair (repair transfer, or received damaged) gets a repair job with the details,
  // so it is tracked on the Repairs page and comes back with the same jewel code. Best effort: never blocks the receipt.
  let repair = null
  if (arrivesAs === STATUS.REPAIR) {
    try {
      const w = (k, unit) => (item[k] != null ? `${item[k]} ${unit}` : null)
      const out = [w('gross_wt_out', 'g gross'), w('net_wt_out', 'g net'), w('diamond_wt_out', 'ct diamond')].filter(Boolean).join(', ')
      const what = damaged ? `Damaged on transfer ${t.transfer_no}: ${conditionNote}`
        : [REPAIR_TYPES[t.repair_type] || 'Repair', t.repair_details, item.item_note].filter(Boolean).join(' · ')
      repair = await require('../aftersales/repairs').openRepair(code, { reason: what, location_id: t.to_location, previous_status: STATUS.AVAILABLE,
        condition_in: [out && `Weight when sent (${t.transfer_no}): ${out}`, damaged ? conditionNote : null].filter(Boolean).join(' · ') || null,
        vendor: damaged ? null : t.repair_vendor, expected_date: damaged ? null : t.repair_expected_date,
        estimated_cost: !damaged && list.length === 1 ? t.repair_estimated_cost : null }, req.actor)
    } catch (e) { console.warn(`[transfers] repair job for ${code} not opened:`, e.message) }
  }
  const fresh = await items(t.id)
  const done = fresh.every(i => ['received', 'missing'].includes(i.status))
  const issues = fresh.some(i => ['damaged', 'missing'].includes(i.condition))
  const status = done ? (issues ? 'received_with_issues' : 'received') : 'partially_received'
  const { data: updated } = await db.from('inventory_transfers')
    .update({ status, received_by: req.actor, completed_at: done ? now() : null, updated_at: now() }).eq('id', t.id).select().single()
  res.json({ success: true, piece: after, repair, transfer: updated, items: fresh, remaining: fresh.filter(i => i.status !== 'received').length })
}))

// Confirm a PARTIAL receipt: every piece not scanned in is recorded as missing (status "missing", not for sale)
router.post('/:id/close', asyncHandler(async (req, res) => {
  const t = await getTransfer(req.params.id)
  if (!['in_transit', 'partially_received'].includes(t.status)) throw new HttpError(409, `Transfer is ${t.status}`)
  const note = String(req.body.note || '').trim()
  const open = (await items(t.id)).filter(i => i.status === 'in_transit')
  if (open.length && !note) throw new HttpError(400, `${open.length} piece(s) were not scanned in. Add a note about what happened before closing.`)
  const { data: claimed } = await db.from('inventory_transfers').update({ status: 'closing', updated_at: now() }).eq('id', t.id).eq('status', t.status).select().maybeSingle()
  if (!claimed) throw new HttpError(409, 'Transfer was changed by someone else - reload')
  const missing = []
  for (const it of open) {
    await svc.transition(it.jewelcode, { from: [STATUS.IN_TRANSIT], to: STATUS.MISSING, action: 'transfer_missing', actor: req.actor,
      patch: { transfer_id: null }, meta: { transfer_no: t.transfer_no, challan_no: t.challan_no || undefined, from: t.from_location, to: t.to_location, note } })
    await db.from('inventory_transfer_items').update({ status: 'missing', condition: 'missing', condition_note: note }).eq('id', it.id)
    missing.push(it.jewelcode)
  }
  const fresh = await items(t.id)
  const issues = fresh.some(i => ['damaged', 'missing'].includes(i.condition))
  const { data } = await db.from('inventory_transfers').update({ status: issues ? 'received_with_issues' : 'received', closed_by: req.actor, close_note: note || null,
    received_by: req.actor, completed_at: now(), updated_at: now() }).eq('id', t.id).select().single()
  res.json({ success: true, transfer: data, items: fresh, missing })
}))

router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const t = await getTransfer(req.params.id)
  if (t.status !== 'draft') throw new HttpError(409, 'Only draft transfers can be cancelled (dispatched pieces must be received)')
  for (const it of await items(t.id)) {
    await svc.transition(it.jewelcode, { from: [STATUS.RESERVED], to: STATUS.AVAILABLE, patch: { transfer_id: null }, action: 'transfer_cancelled', actor: req.actor })
  }
  await db.from('inventory_transfer_items').delete().eq('transfer_id', t.id)
  const { data } = await db.from('inventory_transfers').update({ status: 'cancelled', updated_at: now() }).eq('id', t.id).select().single()
  res.json({ success: true, transfer: data })
}))

module.exports = router
