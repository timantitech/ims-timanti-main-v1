// ============================================================
// ADMIN ROUTES
// ============================================================

const express = require('express')
const router = express.Router()
const supabase = require('./supabase')

router.get('/audit-log', async (req, res) => {
  const { jewelcode, limit = 100 } = req.query
  let query = supabase
    .from('inventory_events')
    .select('*')
    .order('timestamp', { ascending: false })
    .limit(parseInt(limit))
  if (jewelcode) query = query.eq('jewelcode', jewelcode)
  const { data: events, error } = await query
  if (error) return res.status(500).json({ success: false, error: error.message })
  return res.json({ success: true, count: events.length, events })
})

router.get('/pending-orders', async (req, res) => {
  const { data: failEvents, error } = await supabase
    .from('inventory_events')
    .select('*')
    .eq('action', 'webhook_received')
    .order('timestamp', { ascending: false })
    .limit(50)
  if (error) return res.status(500).json({ success: false, error: error.message })
  return res.json({ success: true, count: failEvents.length, pending: failEvents })
})

router.get('/locations', async (req, res) => {
  const { data: locations, error } = await supabase
    .from('locations').select('*').order('location_name')
  if (error) return res.status(500).json({ success: false, error: error.message })
  return res.json({ success: true, locations })
})

router.post('/return', async (req, res) => {
  const { jewelcode, reason } = req.body
  if (!jewelcode) return res.status(400).json({ success: false, error: 'jewelcode is required' })
  const { data: piece } = await supabase.from('inventory_pieces').select('*').eq('jewelcode', jewelcode).single()
  if (!piece) return res.status(404).json({ success: false, error: 'Piece not found' })
  const { error } = await supabase.from('inventory_pieces')
    .update({ status: 'available', order_id: null, updated_at: new Date().toISOString() })
    .eq('jewelcode', jewelcode)
  if (error) return res.status(500).json({ success: false, error: error.message })
  await supabase.from('inventory_events').insert({
    jewelcode, action: 'return', source: 'admin',
    metadata: { previous_status: piece.status, reason: reason || 'not provided' },
    timestamp: new Date().toISOString()
  })
  return res.json({ success: true, message: `Piece ${jewelcode} marked as returned` })
})

router.post('/repair', async (req, res) => {
  const { jewelcode, reason } = req.body
  if (!jewelcode) return res.status(400).json({ success: false, error: 'jewelcode is required' })
  const { error } = await supabase.from('inventory_pieces')
    .update({ status: 'repair', updated_at: new Date().toISOString() })
    .eq('jewelcode', jewelcode)
  if (error) return res.status(500).json({ success: false, error: error.message })
  await supabase.from('inventory_events').insert({
    jewelcode, action: 'repair', source: 'admin',
    metadata: { reason: reason || 'not provided' },
    timestamp: new Date().toISOString()
  })
  return res.json({ success: true, message: `Piece ${jewelcode} marked as in repair` })
})

module.exports = router
