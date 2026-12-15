// ============================================================
// Timanti middleware - SIAS fulfilment routes + IMS (Phases 1-4)
// ============================================================
require('dotenv').config()
const path = require('path')
const express = require('express')
const config = require('./src/config')
const { errorMiddleware } = require('./src/lib/errors')

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1)

// JSON for everything; keep the raw bytes for webhooks (needed for HMAC verification).
app.use(express.json({
  limit: '6mb',
  verify: (req, _res, buf) => { if (req.originalUrl.startsWith('/webhooks')) req.rawBody = buf }
}))
app.use((req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next() })

const mode = () => config.demoMode ? 'DEMO - sample data' : config.testOnly ? 'REAL DATA - KA-TEST testing mode (live stores view-only)' : 'REAL DATA - LIVE'
app.get('/', (req, res) => res.json({ status: 'Timanti middleware is running ✅', version: '3.0.0', mode: mode(), why: process.env.IMS_MODE_REASON || undefined, app: '/ims' }))
app.get('/health', (req, res) => res.json({ ok: true, mode: mode(), time: new Date().toISOString() }))

// --- Legacy SIAS routes (unchanged behaviour) ---
// The old SIAS routes have no login and act on live stock. Your live (Fly.io) app serves them, so they stay
// off on this server unless LEGACY_ROUTES=true is set on purpose (and never in KA-TEST testing mode).
if (config.testOnly || process.env.LEGACY_ROUTES !== 'true') {
  app.use(['/inventory', '/orders', '/admin'], (req, res) => res.status(403).json({ success: false, error: 'These old routes are off on this server (set LEGACY_ROUTES=true to enable). The live app handles them.' }))
}
app.use('/inventory', require('./inventory'))
app.use('/orders',    require('./orders'))
app.use('/admin',     require('./admin'))
app.use('/webhooks',  require('./webhooks'))

// --- IMS ---
app.use('/api/ims', require('./src/modules'))
app.use('/ims', express.static(path.join(__dirname, 'public', 'ims')))

app.use((req, res) => res.status(404).json({ success: false, error: 'Not found' }))
app.use(errorMiddleware)

if (require.main === module) {
  app.listen(config.port, '0.0.0.0', () => {
    console.log(`Timanti middleware listening on ${config.port}`)
    if (config.workersEnabled) {
      require('./src/modules/shopify/sync').startWorker()
      require('./src/modules/shopify/webhooks').startRetryWorker()
      require('./src/modules/sales/drafts').startSweeper()
    }
  })
}
module.exports = app
