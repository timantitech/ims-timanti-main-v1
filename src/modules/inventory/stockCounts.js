// Physical stock counting (Phase 4, item 11)
// location -> session (expected pieces loaded from IMS) -> scan -> submit (missing / unexpected / duplicate)
// -> supervisor (admin) approves each discrepancy -> adjustments applied -> Shopify stock follows (sync queue) -> reconcile.
const express = require('express')
const db = require('../../../supabase')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { auth } = require('../../lib/auth')
const { normalizeCode } = require('../../lib/codes')
const { STATUS, PHYSICALLY_PRESENT } = require('../../lib/status')
const svc = require('../../lib/pieceService')
const testLock = require('../../lib/testLock')
const { now, newNo, getById, pageAll, claim } = require('../../lib/records')

const router = express.Router()
const DECISIONS = ['mark_missing', 'move_here', 'ignore']

const allItems = countId => pageAll('stock_count_items', q => q.eq('count_id', countId).order('jewelcode'))

function summarise(items, submitted) {
  const s = { expected: 0, scanned: 0, matched: 0, missing: 0, unexpected: 0, unknown: 0, duplicates: 0 }
  for (const i of items) {
    if (i.expected) s.expected++
    if (i.scan_count > 0) s.scanned++
    if (i.scan_count > 1) s.duplicates++
    const r = submitted ? i.result : resultOf(i)
    if (r) s[r]++
  }
  s.progress = s.expected ? Math.round(s.matched / s.expected * 100) : 0
  return s
}
function resultOf(i) {
  if (i.expected) return i.scan_count > 0 ? 'matched' : 'missing'
  if (i.scan_count > 0) return i.found_status === null || i.found_status === undefined ? 'unknown' : 'unexpected'
  return null
}

router.get('/', asyncHandler(async (req, res) => {
  let q = db.from('stock_counts').select('*').order('created_at', { ascending: false }).limit(100)
  if (req.query.status) q = q.eq('status', req.query.status)
  if (req.query.location) q = q.eq('location_id', req.query.location)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  res.json({ success: true, counts: data })
}))

router.get('/:id', asyncHandler(async (req, res) => {
  const c = await getById('stock_counts', req.params.id, 'Stock count')
  const items = await allItems(c.id)
  const submitted = c.status !== 'open'
  res.json({ success: true, count: c, summary: summarise(items, submitted),
    items: items.map(i => ({ ...i, result: submitted ? i.result : resultOf(i), duplicate: i.scan_count > 1 })) })
}))

// 1-3. Select a location, create the session, load the expected inventory
router.post('/', asyncHandler(async (req, res) => {
  const loc = String(req.body.location_id || '').trim()
  if (!loc) throw new HttpError(400, 'Choose the location to count')
  const { data: l } = await db.from('inventory_locations').select('location_id, is_active').eq('location_id', loc).maybeSingle()
  if (!l || !l.is_active) throw new HttpError(400, `Unknown or inactive location ${loc}`)
  await testLock.assertTestLocations([loc], 'Stock counts')
  const { data: open } = await db.from('stock_counts').select('count_no').eq('location_id', loc).in('status', ['open', 'submitted']).limit(1)
  if (open && open.length) throw new HttpError(409, `${loc} already has a count in progress (${open[0].count_no}) - finish or cancel it first`)
  const expected = await pageAll('inventory_pieces', q => q.eq('location_id', loc).in('status', PHYSICALLY_PRESENT), 'jewelcode, status')
  const { data: c, error } = await db.from('stock_counts').insert({ count_no: newNo('SC'), location_id: loc, status: 'open', expected_total: expected.length,
    notes: req.body.notes || null, created_by: req.actor }).select().single()
  if (error) throw new Error(error.message)
  for (let i = 0; i < expected.length; i += 500) {
    const { error: e } = await db.from('stock_count_items').insert(expected.slice(i, i + 500).map(p => ({ count_id: c.id, jewelcode: p.jewelcode, expected: true, expected_status: p.status, scan_count: 0 })))
    if (e) { await db.from('stock_counts').delete().eq('id', c.id); throw new Error(e.message) }
  }
  res.status(201).json({ success: true, count: c, expected: expected.length })
}))

// 4. Scan the physical jewellery (each scan is counted, so double scans show up as duplicates)
router.post('/:id/scan', asyncHandler(async (req, res) => {
  const c = await getById('stock_counts', req.params.id, 'Stock count')
  if (c.status !== 'open') throw new HttpError(409, `Count ${c.count_no} is ${c.status}; scanning is closed`)
  const raw = String(req.body.jewelcode || '').trim()
  if (!raw) throw new HttpError(400, 'Scan a piece')
  const code = await svc.resolveCode(raw)
  const t = now()
  const { data: existing } = await db.from('stock_count_items').select('*').eq('count_id', c.id).eq('jewelcode', code).maybeSingle()
  let item, result
  if (existing) {
    const n = (existing.scan_count || 0) + 1
    const { data } = await db.from('stock_count_items').update({ scan_count: n, last_scanned_at: t, first_scanned_at: existing.first_scanned_at || t, scanned_by: req.actor })
      .eq('id', existing.id).select().single()
    item = data
    result = n > 1 ? 'duplicate' : existing.expected ? 'matched' : resultOf(data)
  } else {
    const piece = await svc.getPiece(code, { required: false })
    const { data, error } = await db.from('stock_count_items').insert({ count_id: c.id, jewelcode: piece ? piece.jewelcode : normalizeCode(raw), expected: false,
      found_status: piece ? piece.status : null, found_location: piece ? piece.location_id : null, scan_count: 1, first_scanned_at: t, last_scanned_at: t, scanned_by: req.actor }).select().single()
    if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? 'Scanned twice at the same moment - scan again' : error.message)
    item = data; result = piece ? 'unexpected' : 'unknown'
  }
  const message = { matched: 'Expected here - counted', duplicate: `Already scanned (${item.scan_count}x) - check you have not counted the same piece twice`,
    unexpected: `Not expected at ${c.location_id}: IMS has it as ${item.found_status}${item.found_location ? ` at ${item.found_location}` : ''}`,
    unknown: 'Not in the IMS database' }[result]
  res.json({ success: true, result, message, item })
}))

// Undo one scan of a piece (wrong piece scanned)
router.delete('/:id/scan/:code', asyncHandler(async (req, res) => {
  const c = await getById('stock_counts', req.params.id, 'Stock count')
  if (c.status !== 'open') throw new HttpError(409, `Count ${c.count_no} is ${c.status}`)
  const code = normalizeCode(req.params.code)
  const { data: it } = await db.from('stock_count_items').select('*').eq('count_id', c.id).eq('jewelcode', code).maybeSingle()
  if (!it || !it.scan_count) throw new HttpError(404, `${code} has not been scanned in this count`)
  if (!it.expected && it.scan_count <= 1) await db.from('stock_count_items').delete().eq('id', it.id)
  else await db.from('stock_count_items').update({ scan_count: it.scan_count - 1 }).eq('id', it.id)
  res.json({ success: true })
}))

// 5-7. Compare expected and scanned, then send the discrepancies for supervisor approval
router.post('/:id/submit', asyncHandler(async (req, res) => {
  const c = await getById('stock_counts', req.params.id, 'Stock count')
  if (c.status !== 'open') throw new HttpError(409, `Count ${c.count_no} is ${c.status}`)
  const items = await allItems(c.id)
  const suggest = { missing: 'mark_missing', unexpected: 'move_here', unknown: 'ignore' }
  for (const i of items) {
    const result = resultOf(i)
    await db.from('stock_count_items').update({ result, decision: suggest[result] || null }).eq('id', i.id)
  }
  const s = summarise(items.map(i => ({ ...i, result: resultOf(i) })), true)
  const data = await claim('stock_counts', c.id, ['open'], { status: 'submitted', submitted_by: req.actor, submitted_at: now(),
    scanned_total: s.scanned, matched: s.matched, missing: s.missing, unexpected: s.unexpected + s.unknown, duplicates: s.duplicates })
  res.json({ success: true, count: data, summary: s })
}))

// 8. Supervisor (admin) approves: apply the adjustments. decisions = { JEWELCODE: 'mark_missing' | 'move_here' | 'ignore' }
router.post('/:id/approve', auth('admin'), asyncHandler(async (req, res) => {
  const c = await getById('stock_counts', req.params.id, 'Stock count')
  if (c.status !== 'submitted') throw new HttpError(409, c.status === 'open' ? 'Submit the count first' : `Count ${c.count_no} is ${c.status}`)
  const decisions = req.body.decisions || {}
  for (const [k, v] of Object.entries(decisions)) if (!DECISIONS.includes(v)) throw new HttpError(400, `Unknown decision "${v}" for ${k}`)
  await claim('stock_counts', c.id, ['submitted'], { status: 'applying' })
  const items = (await allItems(c.id)).filter(i => ['missing', 'unexpected', 'unknown'].includes(i.result))
  const out = { marked_missing: [], moved_here: [], ignored: [], errors: [] }
  for (const i of items) {
    const decision = decisions[i.jewelcode] || i.decision || 'ignore'
    try {
      if (decision === 'ignore' || i.result === 'unknown') { out.ignored.push(i.jewelcode) }
      else if (decision === 'mark_missing') {
        if (i.result !== 'missing') throw new HttpError(400, 'Only a missing piece can be marked missing')
        await svc.transition(i.jewelcode, { from: PHYSICALLY_PRESENT, to: STATUS.MISSING, action: 'count_marked_missing', actor: req.actor,
          patch: { reserved_draft_id: null, reserved_until: null }, meta: { count_no: c.count_no, location: c.location_id },
          guard: p => { if (p.location_id !== c.location_id) throw new HttpError(409, `moved to ${p.location_id} after the count started - not changed`) } })
        out.marked_missing.push(i.jewelcode)
      } else if (decision === 'move_here') {
        if (i.result !== 'unexpected') throw new HttpError(400, 'Only an unexpected piece can be moved here')
        const p = await svc.getPiece(i.jewelcode)
        if (p.status === STATUS.IN_TRANSIT) throw new HttpError(409, 'is on a transfer - receive it on that transfer instead')
        if (p.status === STATUS.PENDING_RECEIPT) throw new HttpError(409, 'was never received - receive it into stock instead')
        if (p.status === STATUS.SOLD) throw new HttpError(409, 'is recorded as sold - check the order (a return may be needed)')
        const to = p.status === STATUS.MISSING ? STATUS.AVAILABLE : p.status
        await svc.transition(i.jewelcode, { from: [p.status], to, action: 'count_found_here', actor: req.actor,
          patch: { location_id: c.location_id }, meta: { count_no: c.count_no, was_at: p.location_id } })
        out.moved_here.push(i.jewelcode)
      }
      await db.from('stock_count_items').update({ decision, applied: decision !== 'ignore' }).eq('id', i.id)
    } catch (e) { out.errors.push({ jewelcode: i.jewelcode, error: e.message }) }
  }
  const { data } = await db.from('stock_counts').update({ status: 'applied', approved_by: req.actor, applied_at: now(), updated_at: now() }).eq('id', c.id).select().single()
  res.json({ success: true, count: data, ...out, next: 'Shopify stock for the changed pieces is queued automatically. Run Shopify sync > Check against Shopify to reconcile.' })
}))

router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const c = await getById('stock_counts', req.params.id, 'Stock count')
  if (!['open', 'submitted'].includes(c.status)) throw new HttpError(409, `Count ${c.count_no} is ${c.status}`)
  const data = await claim('stock_counts', c.id, [c.status], { status: 'cancelled' })
  res.json({ success: true, count: data })
}))

module.exports = router
