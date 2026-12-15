const db = require('../../supabase')
const { HttpError } = require('./errors')
const { normalizeCode } = require('./codes')
const sync = require('../modules/shopify/sync')
const testLock = require('./testLock')

const now = () => new Date().toISOString()

async function getPiece(code, { required = true } = {}) {
  const { data, error } = await db.from('inventory_pieces').select('*').eq('jewelcode', normalizeCode(code)).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data && required) throw new HttpError(404, `Piece ${normalizeCode(code)} not found`)
  return data
}

// Turn whatever a scanner sent into a jewel code: the jewel code itself, a link containing it,
// or a tag barcode / certificate no. / Gati ref that belongs to exactly one piece.
// Unknown values are returned unchanged so the caller's lookup reports "not found" with the scanned text.
async function resolveCode(raw) {
  let text = String(raw ?? '').trim()
  if (/^https?:\/\//i.test(text)) text = text.split(/[?#]/)[0].split('/').filter(Boolean).pop() || ''
  const code = normalizeCode(text)
  if (!code) return code
  if (await getPiece(code, { required: false })) return code
  for (const col of ['tag_barcode', 'certificate_no', 'gati_ref']) {
    const { data, error } = await db.from('inventory_pieces').select('jewelcode').eq(col, col === 'tag_barcode' ? code : text).limit(2)
    if (error) continue            // e.g. column not created yet (migration 004)
    if (data && data.length === 1) return data[0].jewelcode
  }
  return code
}

async function logEvent(jewelcode, action, { source = 'ims', actor, ...meta } = {}) {
  const { error } = await db.from('inventory_events').insert({
    jewelcode, action, source, metadata: { actor: actor || null, ...meta }, timestamp: now()
  })
  if (error) console.error('logEvent failed:', error.message)
}

// The ONLY place IMS code changes a piece's status. The UPDATE is conditional on the status we read,
// so two staff members scanning the same piece cannot both win.
async function transition(code, { from, to, patch = {}, action, actor, source = 'ims', meta = {}, guard } = {}) {
  const before = await getPiece(code)
  if (from && !from.includes(before.status)) {
    throw new HttpError(409, `Piece ${before.jewelcode} is "${before.status}" - expected ${from.join(' or ')}`, { piece: before })
  }
  if (guard) guard(before)
  await testLock.assertTestLocations([before.location_id, patch.location_id], `Piece ${before.jewelcode}`)
  const { data: after, error } = await db.from('inventory_pieces')
    .update({ ...patch, status: to, updated_at: now() })
    .eq('jewelcode', before.jewelcode).eq('status', before.status)
    .select().maybeSingle()
  if (error) throw new Error(error.message)
  if (!after) throw new HttpError(409, `Piece ${before.jewelcode} was changed by someone else - scan again`)
  await logEvent(before.jewelcode, action || `status_${to}`, {
    source, actor, from_status: before.status, to_status: to,
    from_location: before.location_id, to_location: after.location_id, ...meta
  })
  await sync.enqueueForChange(before, after)
  return { before, after }
}

module.exports = { getPiece, resolveCode, transition, logEvent, now }
