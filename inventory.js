const express = require('express')
const router = express.Router()
const supabase = require('./supabase')

router.post('/receive', async (req, res) => {
  const { jewelcode, variant_sku, title, variant_price, location_id } = req.body
  if (!jewelcode || !variant_sku) {
    return res.status(400).json({ success: false, error: 'jewelcode and variant_sku are required' })
  }
  const { data, error } = await supabase.from('inventory_pieces').insert({
    jewelcode, variant_sku, title,
    variant_price: variant_price || 0,
    location_id: location_id || 'HSR-BLR-STORE',
    status: 'available',
    product_class: 'finished_goods',
    class_physical: true
  }).select().single()
  if (error) return res.status(500).json({ success: false, error: error.message })
  await supabase.from('inventory_events').insert({
    jewelcode, action: 'receive', source: 'staff',
    metadata: { variant_sku, location_id },
    timestamp: new Date().toISOString()
  })
  return res.json({ success: true, piece: data })
})

router.get('/piece/:jewelcode', async (req, res) => {
  const { data, error } = await supabase.from('inventory_pieces')
    .select('*').eq('jewelcode', req.params.jewelcode).single()
  if (error) return res.status(404).json({ success: false, error: 'Piece not found' })
  return res.json({ success: true, piece: data })
})

router.get('/location/:location_id', async (req, res) => {
  const { data, error } = await supabase.from('inventory_pieces')
    .select('*').eq('location_id', req.params.location_id).order('updated_at', { ascending: false })
  if (error) return res.status(500).json({ success: false, error: error.message })
  return res.json({ success: true, count: data.length, pieces: data })
})

module.exports = router
