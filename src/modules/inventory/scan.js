const express = require('express')
const QRCode = require('qrcode')
const db = require('../../../supabase')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { normalizeCode } = require('../../lib/codes')
const { STATUS } = require('../../lib/status')
const svc = require('../../lib/pieceService')

const router = express.Router()

// What staff can do with the scanned piece. "count" (add to a stock count) works for every piece that is on a shelf.
const ON_SHELF = [STATUS.AVAILABLE, STATUS.RESERVED, STATUS.ALLOCATED, STATUS.HOLD, STATUS.REPAIR, STATUS.RETURNED_QC, STATUS.LOCKED]
const actionsFor = (p, ctx = {}) => {
  const a = {
    [STATUS.PENDING_RECEIPT]: p.code_status === 'verified' ? ['receive'] : ['verify_code'],
    [STATUS.AVAILABLE]: ['transfer', 'sell', 'buy_plan', 'repair'],
    [STATUS.HOLD]: ['sell', 'release', 'repair'],                     // kept for a customer (collection, completed buy plan, return QC hold)
    [STATUS.REPAIR]: ctx.repair ? ['repair_job'] : ['release', 'repair'],   // back from repair, or track it as a repair job
    [STATUS.SOLD]: ['return', 'exchange', 'repair'],                  // customer brings it back / for repair
    [STATUS.RETURNED_QC]: ['qc'],
    [STATUS.LOCKED]: ['buy_plan_view'],
    [STATUS.MISSING]: []
  }[p.status] || []
  return ON_SHELF.includes(p.status) && p.location_id ? [...a, 'count'] : a
}

// Resolve whatever the scanner typed (plain code, or a code inside a URL) to one exact piece.
router.get('/:code', asyncHandler(async (req, res) => {
  const raw = decodeURIComponent(req.params.code)
  const piece = await svc.getPiece(await svc.resolveCode(raw), { required: false })
  if (!piece) throw new HttpError(404, `No piece found for "${String(raw).trim()}"`, { scanned: String(raw).trim() })
  const context = {}
  if (piece.transfer_id) {
    const { data } = await db.from('inventory_transfers').select('id, transfer_no, from_location, to_location, status').eq('id', piece.transfer_id).maybeSingle()
    context.transfer = data
  }
  if (piece.reserved_draft_id) context.draft_id = piece.reserved_draft_id
  // Phase 4 records linked to this piece (best effort: tables exist after migration 007)
  const first = async (table, apply) => { try { const { data, error } = await apply(db.from(table).select('*')).limit(1); return error ? null : (data && data[0]) || null } catch (_) { return null } }
  context.repair = await first('repair_jobs', q => q.eq('jewelcode', piece.jewelcode).in('status', ['open', 'with_vendor', 'returned']))
  if (piece.status === STATUS.RETURNED_QC || piece.status === STATUS.HOLD) context.return = await first('inventory_returns', q => q.eq('jewelcode', piece.jewelcode).in('status', ['qc_pending', 'on_hold']))
  if (piece.status === STATUS.LOCKED) context.buy_plan = await first('buy_plans', q => q.eq('jewelcode', piece.jewelcode).eq('status', 'active'))
  if (piece.location_id) context.stock_count = await first('stock_counts', q => q.eq('location_id', piece.location_id).eq('status', 'open'))
  Object.keys(context).forEach(k => context[k] == null && delete context[k])
  res.json({ success: true, piece, actions: actionsFor(piece, context), context })
}))

// QR (SVG) for each code. The QR holds just the jewel code, so USB/Bluetooth scanners type it into a focused input.
router.get('/labels/data', asyncHandler(async (req, res) => {
  const codes = String(req.query.codes || '').split(',').map(normalizeCode).filter(Boolean).slice(0, 200)
  if (!codes.length) throw new HttpError(400, 'codes is required')
  const { data, error } = await db.from('inventory_pieces').select('jewelcode, title, variant_sku, gross_wt_grams, net_wt_grams, diamond_wt_carats, certificate_no').in('jewelcode', codes)
  if (error) throw new Error(error.message)
  const labels = []
  for (const p of data) labels.push({ ...p, svg: await QRCode.toString(p.jewelcode, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) })
  res.json({ success: true, labels, missing: codes.filter(c => !data.find(p => p.jewelcode === c)) })
}))

router.post('/labels/printed', asyncHandler(async (req, res) => {
  const codes = (req.body.codes || []).map(normalizeCode).filter(Boolean)
  if (codes.length) await db.from('inventory_pieces').update({ qr_printed_at: svc.now() }).in('jewelcode', codes)
  res.json({ success: true, count: codes.length })
}))

module.exports = router
