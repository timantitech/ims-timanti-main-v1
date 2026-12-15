const express = require('express')
const db = require('../../../supabase')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { auth } = require('../../lib/auth')
const { normalizeCode, validateJewelCode, designFromSku, isTemp } = require('../../lib/codes')
const { STATUS } = require('../../lib/status')
const svc = require('../../lib/pieceService')
const catalog = require('../shopify/catalog')
const testLock = require('../../lib/testLock')

const router = express.Router()

router.get('/summary', asyncHandler(async (req, res) => {
  const out = { verified: 0, unverified: 0, missing: 0 }
  for (const k of Object.keys(out)) {
    const { count } = await db.from('inventory_pieces').select('jewelcode', { count: 'exact', head: true }).eq('code_status', k)
    out[k] = count || 0
  }
  res.json({ success: true, ...out, total: out.verified + out.unverified + out.missing })
}))

// Missing Jewel Code screen. A suggestion appears when Shopify's variant-level jewel_code metafield is set for the same SKU.
router.get('/missing', asyncHandler(async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 200), offset = parseInt(req.query.offset) || 0
  const { data, count, error } = await db.from('inventory_pieces').select('*', { count: 'exact' })
    .in('code_status', ['missing', 'unverified']).order('created_at', { ascending: false }).range(offset, offset + limit - 1)
  if (error) throw new Error(error.message)
  const skus = [...new Set(data.map(p => p.variant_sku).filter(Boolean))]
  const { data: vars } = skus.length ? await db.from('shopify_variants').select('sku, jewel_code_metafield').in('sku', skus) : { data: [] }
  const sug = new Map((vars || []).filter(v => v.jewel_code_metafield).map(v => [v.sku, v.jewel_code_metafield]))
  const perSku = {}
  data.forEach(p => { perSku[p.variant_sku] = (perSku[p.variant_sku] || 0) + 1 })
  res.json({ success: true, total: count, pieces: data.map(p => ({
    ...p,
    // only suggest when exactly one piece on this page shares the SKU, otherwise it is ambiguous
    suggested_jewelcode: perSku[p.variant_sku] === 1 ? normalizeCode(sug.get(p.variant_sku)) || null : null
  })) })
}))

router.get('/check', asyncHandler(async (req, res) => {
  const code = normalizeCode(req.query.code)
  const problem = validateJewelCode(code)
  const existing = problem ? null : await svc.getPiece(code, { required: false })
  res.json({ success: true, code, valid: !problem, problem, exists: !!existing, piece: existing })
}))

// Codes that differ only by case/spacing/separators are likely duplicates typed twice.
router.get('/duplicates', asyncHandler(async (req, res) => {
  const groups = new Map()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('inventory_pieces').select('jewelcode, variant_sku, status').not('jewelcode', 'like', 'TMP-%').range(from, from + 999)
    if (error) throw new Error(error.message)
    for (const p of data) {
      const k = p.jewelcode.toUpperCase().replace(/[^A-Z0-9]/g, '')
      groups.set(k, [...(groups.get(k) || []), p])
    }
    if (data.length < 1000) break
  }
  res.json({ success: true, duplicates: [...groups.values()].filter(g => g.length > 1) })
}))

router.get('/history', asyncHandler(async (req, res) => {
  const code = normalizeCode(req.query.jewelcode)
  let q = db.from('jewel_code_history').select('*').order('created_at', { ascending: false }).limit(100)
  if (code) q = q.or(`jewelcode_new.eq.${code},jewelcode_old.eq.${code}`)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  res.json({ success: true, history: data })
}))

async function writeHistory(row) {
  const { error } = await db.from('jewel_code_history').insert(row)
  if (error) console.error('jewel_code_history insert failed:', error.message)
}

// Assign a real jewel code to a piece that has none (or correct a wrong one). Checks duplicates first.
async function assignCode(oldCode, newCodeRaw, { actor, reason, action = 'assign' }) {
  const piece = await svc.getPiece(oldCode)
  await testLock.assertTestLocations([piece.location_id], `Piece ${piece.jewelcode}`)
  const newCode = normalizeCode(newCodeRaw)
  const bad = validateJewelCode(newCode)
  if (bad) throw new HttpError(400, bad)
  if (newCode === piece.jewelcode) throw new HttpError(400, 'New code is the same as the current code')
  const clash = await svc.getPiece(newCode, { required: false })
  if (clash) throw new HttpError(409, `Jewel code ${newCode} is already used by another piece`, { piece: clash })
  const { data, error } = await db.from('inventory_pieces')
    .update({ jewelcode: newCode, code_status: 'verified', updated_at: svc.now() }).eq('jewelcode', piece.jewelcode).select().maybeSingle()
  if (error) {
    if (error.code === '23505') throw new HttpError(409, `Jewel code ${newCode} is already used by another piece`)
    throw new Error(error.message)
  }
  if (!data) throw new HttpError(409, 'Piece changed while assigning - retry')
  // keep references that use the code in step (best effort)
  await db.from('inventory_transfer_items').update({ jewelcode: newCode }).eq('jewelcode', piece.jewelcode)
  await db.from('mto_orders').update({ linked_jewelcode: newCode }).eq('linked_jewelcode', piece.jewelcode)
  await writeHistory({ jewelcode_old: piece.jewelcode, jewelcode_new: newCode, gati_ref: piece.gati_ref, action, actor, reason: reason || null })
  await svc.logEvent(newCode, action === 'assign' ? 'code_assigned' : 'code_changed', { actor, previous_code: piece.jewelcode, reason })
  return data
}

router.post('/assign', auth('admin'), asyncHandler(async (req, res) => {
  const { jewelcode, new_code, reason } = req.body
  if (!jewelcode || !new_code) throw new HttpError(400, 'jewelcode and new_code are required')
  const action = isTemp(jewelcode) ? 'assign' : 'change'
  res.json({ success: true, piece: await assignCode(jewelcode, new_code, { actor: req.actor, reason, action }) })
}))

// Staff confirms the code a piece already carries is correct.
router.post('/verify', auth('admin'), asyncHandler(async (req, res) => {
  const piece = await svc.getPiece(req.body.jewelcode)
  await testLock.assertTestLocations([piece.location_id], `Piece ${piece.jewelcode}`)
  if (isTemp(piece.jewelcode)) throw new HttpError(422, 'This piece only has a temporary code - assign a real one')
  const bad = validateJewelCode(piece.jewelcode)
  if (bad) throw new HttpError(422, `${bad}. Use assign to correct it.`)
  const { data, error } = await db.from('inventory_pieces').update({ code_status: 'verified', updated_at: svc.now() }).eq('jewelcode', piece.jewelcode).select().single()
  if (error) throw new Error(error.message)
  await writeHistory({ jewelcode_old: piece.jewelcode, jewelcode_new: piece.jewelcode, gati_ref: piece.gati_ref, action: 'verify', actor: req.actor })
  await svc.logEvent(piece.jewelcode, 'code_verified', { actor: req.actor })
  res.json({ success: true, piece: data })
}))

// ---------- Gati import ----------
// rows: [{ gati_id, gati_ref, variant_sku, jewelcode, gross_wt_grams, net_wt_grams, diamond_wt_carats, diamond_pcs,
//          certificate_no, location_id, ppl_code, po_code, metal_quality, metal_tone, category, title }]
const NUM = ['gross_wt_grams', 'net_wt_grams', 'diamond_wt_carats', 'diamond_pcs', 'variant_price']
const TEXT = ['gati_id', 'tag_barcode', 'variant_sku', 'certificate_no', 'ppl_code', 'po_code', 'metal_quality', 'metal_tone', 'category', 'title']

router.post('/import/gati', auth('admin'), asyncHandler(async (req, res) => {
  const { rows, dry_run = true, initial_status = STATUS.PENDING_RECEIPT, default_location = null } = req.body
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'rows must be a non-empty array')
  if (rows.length > 5000) throw new HttpError(413, 'Import at most 5000 rows at a time')
  if (![STATUS.PENDING_RECEIPT, STATUS.AVAILABLE].includes(initial_status)) throw new HttpError(400, 'initial_status must be pending_receipt or available')
  if (initial_status === STATUS.AVAILABLE) {
    const { data: l } = await db.from('inventory_locations').select('location_id').eq('location_id', default_location || '').maybeSingle()
    if (!l && !rows.every(r => r.location_id)) throw new HttpError(400, 'initial_status=available needs a default_location (or a location_id on every row)')
  }

  const report = { total: rows.length, created: [], updated: [], promoted: [], skipped: [], errors: [] }
  const seqByGati = {}, seenCodes = new Set(), seenRefs = new Set()
  const prepared = []

  rows.forEach((raw, i) => {
    const line = i + 1
    const r = {}
    TEXT.forEach(k => { if (raw[k] !== undefined && String(raw[k]).trim() !== '') r[k] = String(raw[k]).trim() })
    if (!r.tag_barcode && raw.barcode) r.tag_barcode = String(raw.barcode).trim()
    if (r.tag_barcode) r.tag_barcode = normalizeCode(r.tag_barcode)
    NUM.forEach(k => { if (raw[k] !== undefined && String(raw[k]).trim() !== '') r[k] = Number(raw[k]) })
    const badNum = NUM.find(k => k in r && !Number.isFinite(r[k]))
    if (badNum) return report.errors.push({ line, error: `${badNum} is not a number` })
    if (!r.variant_sku && !r.gati_id) return report.errors.push({ line, error: 'Row needs variant_sku or gati_id' })
    if (r.variant_sku) r.design_code = designFromSku(r.variant_sku)

    let code = raw.jewelcode ? normalizeCode(raw.jewelcode) : ''
    if (code) {
      const bad = validateJewelCode(code)
      if (bad) return report.errors.push({ line, jewelcode: code, error: bad })
      if (seenCodes.has(code)) return report.errors.push({ line, jewelcode: code, error: 'Duplicate jewel code inside the file' })
      seenCodes.add(code)
    }
    // idempotency key for the physical piece in Gati
    let ref = raw.gati_ref ? String(raw.gati_ref).trim() : ''
    if (!ref) {
      const base = r.gati_id || r.variant_sku
      seqByGati[base] = (seqByGati[base] || 0) + 1
      ref = `${base}#${String(seqByGati[base]).padStart(3, '0')}`
    }
    if (seenRefs.has(ref)) return report.errors.push({ line, error: `Duplicate gati_ref ${ref} inside the file` })
    seenRefs.add(ref)
    prepared.push({ line, r, code, ref, location: raw.location_id ? String(raw.location_id).trim() : null })
  })

  // existing pieces by gati_ref and by jewel code
  const refs = prepared.map(p => p.ref), codes = prepared.map(p => p.code).filter(Boolean)
  const byRef = new Map(), byCode = new Map()
  for (let i = 0; i < refs.length; i += 200) {
    const { data } = await db.from('inventory_pieces').select('*').in('gati_ref', refs.slice(i, i + 200))
    ;(data || []).forEach(p => byRef.set(p.gati_ref, p))
  }
  for (let i = 0; i < codes.length; i += 200) {
    const { data } = await db.from('inventory_pieces').select('*').in('jewelcode', codes.slice(i, i + 200))
    ;(data || []).forEach(p => byCode.set(p.jewelcode, p))
  }

  for (const { line, r, code, ref, location } of prepared) {
    try {
      const existing = byRef.get(ref)
      if (existing && !(await testLock.isAllowed(existing.location_id))) { report.errors.push({ line, jewelcode: existing.jewelcode, error: `Skipped: piece is at ${existing.location_id} (KA-TEST testing mode only changes test locations)` }); continue }
      if (existing) {
        // Update descriptive fields only - never status/location of a piece IMS already manages.
        const patch = { ...r }; delete patch.title
        patch.updated_at = svc.now()
        if (code && isTemp(existing.jewelcode)) {
          const clash = byCode.get(code)
          if (clash && clash.jewelcode !== existing.jewelcode) { report.errors.push({ line, jewelcode: code, error: 'Code already used by another piece' }); continue }
          if (!dry_run) { await db.from('inventory_pieces').update(patch).eq('jewelcode', existing.jewelcode); await assignCode(existing.jewelcode, code, { actor: req.actor, reason: 'Gati import', action: 'assign' }) }
          report.promoted.push({ line, from: existing.jewelcode, to: code }); continue
        }
        if (!dry_run) await db.from('inventory_pieces').update(patch).eq('jewelcode', existing.jewelcode)
        report.updated.push({ line, jewelcode: existing.jewelcode }); continue
      }
      if (code && byCode.has(code)) { report.errors.push({ line, jewelcode: code, error: `Jewel code already exists on a different piece (${byCode.get(code).gati_ref || 'no gati_ref'})` }); continue }

      const jewelcode = code || `TMP-${ref.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 28)}-${Math.abs(hash(ref)).toString(36).toUpperCase().slice(0, 4)}`
      const loc = location || default_location
      if (initial_status === STATUS.AVAILABLE && !(await testLock.isAllowed(loc))) { report.errors.push({ line, jewelcode, error: `Skipped: ${loc} is not a test location (KA-TEST testing mode)` }); continue }
      const row = { ...r, jewelcode, gati_ref: ref, status: initial_status, location_id: initial_status === STATUS.AVAILABLE ? loc : (loc || null),
        code_status: code ? 'verified' : 'missing', product_class: 'finished_goods', class_physical: true,
        created_at: svc.now(), updated_at: svc.now() }
      if (initial_status === STATUS.AVAILABLE) { row.received_at = svc.now(); row.received_by = `${req.actor} (Gati import)` }
      if (!dry_run) {
        const { error } = await db.from('inventory_pieces').insert(row)
        if (error) { report.errors.push({ line, jewelcode, error: error.message }); continue }
        await writeHistory({ jewelcode_old: null, jewelcode_new: jewelcode, gati_ref: ref, action: 'import', actor: req.actor, reason: code ? 'Code supplied by Gati' : 'No code in Gati - temporary code created' })
        await svc.logEvent(jewelcode, 'gati_import', { actor: req.actor, gati_ref: ref })
      }
      report.created.push({ line, jewelcode, code_status: row.code_status })
    } catch (e) { report.errors.push({ line, error: e.message }) }
  }
  res.json({ success: true, dry_run, summary: { total: report.total, created: report.created.length, updated: report.updated.length,
    promoted: report.promoted.length, errors: report.errors.length, missing_codes: report.created.filter(c => c.code_status === 'missing').length }, report })
}))

function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h }

// ---------- Shopify catalogue import + matching ----------
router.post('/import/shopify', auth('admin'), (req, res) => {
  if (catalog.state.running) return res.json({ success: true, state: catalog.state })
  catalog.importCatalog()            // runs in the background; poll /import/shopify/status
  res.status(202).json({ success: true, started: true })
})
router.get('/import/shopify/status', (req, res) => res.json({ success: true, state: catalog.state }))
router.post('/import/match', auth('admin'), asyncHandler(async (req, res) => res.json({ success: true, ...(await catalog.matchPieces()) })))

module.exports = router
