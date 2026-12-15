const express = require('express')
const db = require('../../../supabase')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { auth } = require('../../lib/auth')
const { gql } = require('../../lib/shopify')
const { toGid } = require('../../lib/codes')
const config = require('../../config')

const router = express.Router()
const now = () => new Date().toISOString()

router.get('/', asyncHandler(async (req, res) => {
  const { data, error } = await db.from('inventory_locations').select('*').order('location_id')
  if (error) throw new Error(error.message)
  res.json({ success: true, locations: data })
}))

// Piece counts per location and status
router.get('/stock', asyncHandler(async (req, res) => {
  const { data, error } = await db.from('inventory_stock_summary').select('*')
  if (error) throw new Error(error.message)
  const byLocation = {}
  for (const r of data) {
    const k = r.location_id || '(no location)'
    byLocation[k] = byLocation[k] || { location_id: k, total: 0, statuses: {} }
    byLocation[k].statuses[r.status] = r.pieces
    byLocation[k].total += r.pieces
  }
  res.json({ success: true, stock: Object.values(byLocation) })
}))

router.get('/shopify', auth('admin'), asyncHandler(async (req, res) => {
  const { data } = await gql(`{ locations(first:50){ nodes{ id name isActive } } }`)
  res.json({ success: true, shopify_locations: data.locations.nodes })
}))

router.get('/:code/pieces', asyncHandler(async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 100, 500), offset = parseInt(req.query.offset) || 0
  let q = db.from('inventory_pieces').select('*', { count: 'exact' }).eq('location_id', req.params.code).order('updated_at', { ascending: false }).range(offset, offset + limit - 1)
  if (req.query.status) q = q.eq('status', req.query.status)
  const { data, count, error } = await q
  if (error) throw new Error(error.message)
  res.json({ success: true, total: count, pieces: data })
}))

router.post('/', auth('admin'), asyncHandler(async (req, res) => {
  const { location_id, location_name, city, fulfils_online = false, is_test = false } = req.body
  if (!location_id || !location_name) throw new HttpError(400, 'location_id and location_name are required')
  if (config.testOnly && (!is_test || fulfils_online)) throw new HttpError(403, 'KA-TEST testing mode: new locations must be test locations (is_test on, online fulfilment off)')
  const { data, error } = await db.from('inventory_locations')
    .insert({ location_id: String(location_id).trim().toUpperCase(), location_name, city, fulfils_online, is_test }).select().single()
  if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.message)
  res.status(201).json({ success: true, location: data })
}))

router.patch('/:code', auth('admin'), asyncHandler(async (req, res) => {
  const patch = {}
  for (const k of ['location_name', 'city', 'is_active', 'fulfils_online', 'is_test']) if (req.body[k] !== undefined) patch[k] = req.body[k]
  if (req.body.shopify_location_id !== undefined) patch.shopify_location_id = req.body.shopify_location_id ? toGid('Location', req.body.shopify_location_id) : null
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to update')
  if (config.testOnly) {
    const { data: cur } = await db.from('inventory_locations').select('*').eq('location_id', req.params.code).maybeSingle()
    if (cur && ['is_test', 'fulfils_online', 'is_active'].some(k => k in patch && Boolean(patch[k]) !== Boolean(cur[k])))
      throw new HttpError(403, 'KA-TEST testing mode: test/online/active settings are locked. You can still set the name and the Shopify location ID.')
  }
  const { data, error } = await db.from('inventory_locations').update({ ...patch, updated_at: now() }).eq('location_id', req.params.code).select().maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new HttpError(404, 'Location not found')
  res.json({ success: true, location: data })
}))

module.exports = router
