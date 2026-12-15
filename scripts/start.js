// Production entry point (used by Docker / Render / npm start). REAL DATA ONLY.
//
// This file never serves sample data. If Supabase is not configured it stops with a clear message instead of
// silently falling back to a demo. (The sample-data demo only exists as `npm run demo` for local trials.)
//
// With real data, KA-TEST testing mode (only test locations can be changed) is ON unless IMS_TEST_ONLY=false.
require('dotenv').config()

let url = String(process.env.SUPABASE_URL || '').trim()
try {
  const origin = new URL(url).origin
  if (origin !== url.replace(/\/+$/, '')) console.log(`Note: using ${origin} as SUPABASE_URL (removed "${url.slice(origin.length)}")`)
  url = origin
} catch (_) {}
const key = String(process.env.SUPABASE_SERVICE_KEY || '').trim()
const urlOk = /^https:\/\/[^\s/]+\.[^\s/]+/i.test(url)
const keyOk = key.length > 20

const problems = []
if (!url) problems.push('SUPABASE_URL is empty')
else if (!urlOk) problems.push(`SUPABASE_URL "${url.slice(0, 40)}" is not a valid https:// address`)
if (!key) problems.push('SUPABASE_SERVICE_KEY is empty')
else if (!keyOk) problems.push('SUPABASE_SERVICE_KEY looks too short (use the service_role key)')

if (problems.length) {
  console.error(`Cannot start with real data: ${problems.join('; ')}.`)
  console.error('Set SUPABASE_URL (your Project URL) and SUPABASE_SERVICE_KEY (the service_role key) in Render > Environment or in .env.')
  process.exit(1)
}

// Real data always: ignore any leftover DEMO_MODE=true
if (process.env.DEMO_MODE === 'true') console.log('Note: DEMO_MODE=true is ignored - this server only runs on real data.')
process.env.DEMO_MODE = 'false'
process.env.SUPABASE_URL = url
process.env.IMS_MODE_REASON = 'Supabase is configured'

const config = require('../src/config')
const app = require('../index')

app.listen(config.port, '0.0.0.0', async () => {
  console.log(`Timanti middleware listening on ${config.port} - REAL DATA` + (config.testOnly ? ' - KA-TEST testing mode (live locations are view-only)' : ' - LIVE mode'))
  if (config.workersEnabled) {
    require('../src/modules/shopify/sync').startWorker()
    if (!config.testOnly) require('../src/modules/shopify/webhooks').startRetryWorker()   // no order processing in KA-TEST mode
    require('../src/modules/sales/drafts').startSweeper()
  }

  // Shopify check at boot: say plainly in the logs whether real Shopify data is reachable.
  try {
    const shopify = require('../src/lib/shopify')
    const { data } = await shopify.gql('{ shop { name myshopifyDomain } }')
    console.log(`Shopify connected: ${data.shop.name} (${data.shop.myshopifyDomain}) via ${shopify.tokenSource()}`)

    // Speed: read the catalogue + stock now (in the background) and refresh every 4 minutes, so the dashboard never waits
    const receive = require('../src/modules/shopify/receive')
    receive.warm().catch(e => console.warn('Shopify warm-up failed:', e.message))
    setInterval(() => receive.warm().catch(() => {}), 4 * 60 * 1000).unref()

    // First run: pull the real Shopify catalogue automatically so nothing has to be imported by hand.
    const db = require('../supabase')
    const { count, error } = await db.from('shopify_variants').select('*', { count: 'exact', head: true })
    if (!error && count === 0) {
      console.log('shopify_variants is empty - importing the Shopify catalogue now...')
      const catalog = require('../src/modules/shopify/catalog')
      const s = await catalog.importCatalog()
      console.log(s.error ? `Catalogue import failed: ${s.error}` : `Catalogue import done: ${s.products} products, ${s.variants} variants`)
    }
  } catch (e) {
    console.error(`SHOPIFY NOT CONNECTED - the dashboard will show an error instead of data: ${e.message}`)
    console.error('Set SHOPIFY_STORE_DOMAIN plus SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET (or SHOPIFY_ACCESS_TOKEN). See docs/SHOPIFY_APP.md.')
  }
})
