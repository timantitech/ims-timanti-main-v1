require('dotenv').config()

const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d)
const list = (v, d) => (v === undefined ? d : v.split(',').map(s => s.trim()).filter(Boolean))

module.exports = {
  env: process.env.NODE_ENV || 'development',
  port: num(process.env.PORT, 3000),

  // Staff UI / IMS API keys. If neither is set the IMS API refuses every request (fails closed).
  staffKey: process.env.IMS_STAFF_API_KEY || '',
  adminKey: process.env.IMS_ADMIN_API_KEY || '',

  jewelCodeRegex: new RegExp(process.env.JEWEL_CODE_REGEX || '^[A-Z0-9][A-Z0-9._/-]{2,39}$'),

  shopify: {
    domain: (() => {
      const d = String(process.env.SHOPIFY_STORE_DOMAIN || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase()
      return d ? (d.includes('.') ? d : `${d}.myshopify.com`) : undefined
    })(),
    // Dev Dashboard app credentials (client credentials grant). Used before any fixed access token.
    clientId: String(process.env.SHOPIFY_CLIENT_ID || '').trim(),
    clientSecret: String(process.env.SHOPIFY_CLIENT_SECRET || '').trim(),
    apiVersion: process.env.SHOPIFY_API_VERSION || '2025-10',
    webhookSecret: process.env.SHOPIFY_WEBHOOK_SECRET,
    // Metafields read during the catalogue import
    gatiMetafield: { namespace: process.env.GATI_MF_NAMESPACE || 'custom', key: process.env.GATI_MF_KEY || 'gati_id' },
    jewelMetafield: { namespace: process.env.JEWEL_MF_NAMESPACE || 'custom', key: process.env.JEWEL_MF_KEY || 'jewel_code' }
  },

  // "Receive at Bangalore" screen: which Shopify locations are pre-selected (a location name part such as "Mumbai",
  // or a full gid://shopify/Location/123 id). Empty = guess from the location names.
  receive: { from: String(process.env.RECEIVE_FROM_LOCATION || '').trim(), to: String(process.env.RECEIVE_TO_LOCATION || '').trim() },

  // Stock sync IMS -> Shopify. OFF by default and limited to KA-TEST until you widen it.
  sync: {
    enabled: process.env.SHOPIFY_SYNC_ENABLED === 'true',
    locations: list(process.env.SYNC_LOCATIONS, ['KA-TEST']),
    intervalMs: num(process.env.SYNC_INTERVAL_MS, 10000),
    maxAttempts: num(process.env.SYNC_MAX_ATTEMPTS, 8)
  },

  reservation: { draftHours: num(process.env.DRAFT_RESERVATION_HOURS, 24) },

  // Phase 4 business rules (change here or in Render > Environment)
  afterSales: {
    // Exchange: the returned piece is valued at its price minus this percentage (0 = full value).
    exchangeDeductionPct: num(process.env.EXCHANGE_DEDUCTION_PERCENT, 0),
    // Buy plan: a lock with no payment for this many days shows as overdue (the lock is never released automatically).
    buyPlanOverdueDays: num(process.env.BUY_PLAN_OVERDUE_DAYS, 35)
  },

  // Optional: Google Apps Script web-app URL that receives new MTO records for the PO sheet
  poSheetWebhookUrl: process.env.PO_SHEET_WEBHOOK_URL || '',

  workersEnabled: process.env.DISABLE_WORKERS !== 'true',
  demoMode: process.env.DEMO_MODE === 'true',
  // KA-TEST testing mode: real data, but only test locations can be changed (see src/lib/testLock.js)
  // ON by default: only IMS_TEST_ONLY=false switches it off (so a missing variable can never unlock live stores)
  testOnly: process.env.IMS_TEST_ONLY !== 'false'
}
