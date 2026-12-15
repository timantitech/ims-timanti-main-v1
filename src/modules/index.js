const express = require('express')
const { auth } = require('../lib/auth')
const sync = require('./shopify/sync')
const db = require('../../supabase')
const { asyncHandler } = require('../lib/errors')
const config = require('../config')

const router = express.Router()
router.use(auth('staff'))

router.get('/me', (req, res) => res.json({ success: true, role: req.role, actor: req.actor, demo: config.demoMode, test_only: config.testOnly }))

router.use('/', require('./system'))
router.use('/pieces', require('./inventory/pieces'))
router.use('/scan', require('./inventory/scan'))
router.use('/jewel-codes', require('./inventory/jewelCodes'))
router.use('/locations', require('./inventory/locations'))
router.use('/transfers', require('./inventory/transfers'))
router.use('/sales/drafts', require('./sales/drafts').router)
router.use('/mto', require('./mto/mto').router)
router.use('/shopify', require('./shopify/live'))
router.use('/shopify', require('./shopify/receive'))
// Phase 4: after-sales and stock control
const after = require('./aftersales/returns')
router.use('/returns', after.returns)
router.use('/exchanges', after.exchanges)
router.use('/repairs', require('./aftersales/repairs').router)
router.use('/buy-plans', require('./aftersales/buyPlans'))
router.use('/stock-counts', require('./inventory/stockCounts'))
router.use('/reports', require('./reports/reports').router)

// Shopify sync status / controls
router.get('/sync/status', asyncHandler(async (req, res) => {
  const counts = {}
  for (const s of ['pending', 'processing', 'done', 'failed', 'skipped']) {
    const { count } = await db.from('sync_jobs').select('id', { count: 'exact', head: true }).eq('status', s)
    counts[s] = count || 0
  }
  const { data: recent } = await db.from('sync_jobs').select('*').order('updated_at', { ascending: false }).limit(25)
  const { data: hooks } = await db.from('webhook_events').select('event_id, topic, status, attempts, error, received_at').order('received_at', { ascending: false }).limit(15)
  const config = require('../config')
  res.json({ success: true, enabled: config.sync.enabled, locations: config.sync.locations, counts, recent, webhooks: hooks })
}))
router.post('/sync/reconcile', auth('admin'), asyncHandler(async (req, res) => res.json({ success: true, ...(await sync.reconcile({ fix: req.body.fix === true })) })))
router.post('/sync/retry-failed', auth('admin'), asyncHandler(async (req, res) => {
  const { data } = await db.from('sync_jobs').update({ status: 'pending', attempts: 0, next_attempt_at: new Date().toISOString() }).eq('status', 'failed').select('id')
  res.json({ success: true, requeued: (data || []).length })
}))

module.exports = router
