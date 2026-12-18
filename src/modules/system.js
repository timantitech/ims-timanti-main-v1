// Dashboard numbers and setup self-check (used by the UI's Dashboard and Setup check pages)
const express = require('express')
const db = require('../../supabase')
const config = require('../config')
const { asyncHandler } = require('../lib/errors')
const { auth } = require('../lib/auth')
const shopify = require('../lib/shopify')
const { gql } = shopify
const { STATUS } = require('../lib/status')

const router = express.Router()
const now = () => new Date().toISOString()
const count = async (table, apply) => {
  let q = db.from(table).select('*', { count: 'exact', head: true })
  if (apply) q = apply(q)
  const { count: n, error, status } = await q
  if (error) throw new Error(error.message || `Supabase answered HTTP ${status || error.code || '?'} - check SUPABASE_URL`)
  if (n === null || n === undefined) throw new Error(`No row count from Supabase (HTTP ${status || '?'}) - check SUPABASE_URL is just https://xxxx.supabase.co`)
  return n
}

router.get('/dashboard', asyncHandler(async (req, res) => {
  // Speed: every count runs at the same time (one round trip of waiting instead of ~20)
  const soft = (t, apply) => count(t, apply).catch(() => null)
  const statusList = Object.values(STATUS)
  const [statusCounts, [missingCodes, draftTransfers, inTransit, openDrafts, openMto, failedSync, failedHooks], phase4Counts, { data: activity }, { data: stock }] = await Promise.all([
    Promise.all(statusList.map(s => count('inventory_pieces', q => q.eq('status', s)))),
    Promise.all([
    count('inventory_pieces', q => q.in('code_status', ['missing', 'unverified'])),
    count('inventory_transfers', q => q.eq('status', 'draft')),
    count('inventory_transfers', q => q.in('status', ['in_transit', 'partially_received'])),
    count('sales_drafts', q => q.eq('status', 'open')),
    count('mto_orders', q => q.in('status', ['waiting', 'po_created', 'in_manufacturing', 'received_hq', 'cataloguing'])),
    count('sync_jobs', q => q.eq('status', 'failed')),
    count('webhook_events', q => q.eq('status', 'failed'))
  ]),
  // Phase 4 work queues (null until migration 007 has been run)
  Promise.all([
    soft('inventory_returns', q => q.in('status', ['qc_pending', 'on_hold'])),
    soft('inventory_exchanges', q => q.in('status', ['open', 'replacement_allocated'])),
    soft('repair_jobs', q => q.in('status', ['open', 'with_vendor', 'returned'])),
    soft('buy_plans', q => q.eq('status', 'active')),
    soft('stock_counts', q => q.in('status', ['open', 'submitted'])),
    soft('inventory_pieces', q => q.eq('status', STATUS.MISSING))
  ]),
  db.from('inventory_events').select('jewelcode, action, metadata, timestamp').order('timestamp', { ascending: false }).limit(12),
  db.from('inventory_stock_summary').select('*')
  ])
  const statuses = Object.fromEntries(statusList.map((s, i) => [s, statusCounts[i]]))
  const [openReturns, openExchanges, openRepairs, activePlans, openCounts, missingPieces] = phase4Counts
  const byLocation = {}
  for (const r of stock || []) { const k = r.location_id || '(none)'; byLocation[k] = byLocation[k] || { location_id: k, total: 0, available: 0 }; byLocation[k].total += r.pieces; if (r.status === 'available') byLocation[k].available += r.pieces }
  res.json({ success: true, statuses, total: Object.values(statuses).reduce((a, b) => a + b, 0), missingCodes, draftTransfers, inTransit, openDrafts, openMto,
    failedSync, failedHooks, syncEnabled: config.sync.enabled, activity: activity || [], locations: Object.values(byLocation),
    phase4: { openReturns, openExchanges, openRepairs, activePlans, openCounts, missingPieces } })
}))

// Setup check: tells you in one screen whether the deployment is wired up correctly
router.get('/diagnostics', auth('admin'), asyncHandler(async (req, res) => {
  const checks = []
  const add = (group, name, ok, detail, hint) => checks.push({ group, name, ok, detail: detail || '', hint: ok ? '' : hint || '' })

  add('Server', 'IMS access keys', !!(config.staffKey && config.adminKey), config.staffKey && config.adminKey ? 'Staff and admin keys set' : 'One or both keys missing', 'Set IMS_STAFF_API_KEY and IMS_ADMIN_API_KEY in Render > Environment')
  add('Server', 'Supabase variables', !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY), '', 'Set SUPABASE_URL and SUPABASE_SERVICE_KEY')
  add('Server', 'Shopify store domain', !!config.shopify.domain, config.shopify.domain || '', 'Set SHOPIFY_STORE_DOMAIN (your-store.myshopify.com)')
  add('Server', 'Webhook secret', !!config.shopify.webhookSecret, '', 'Set SHOPIFY_WEBHOOK_SECRET so Shopify webhooks are accepted')

  const tables = ['inventory_pieces', 'inventory_events', 'jewel_code_history', 'shopify_variants', 'inventory_locations', 'inventory_transfers', 'inventory_transfer_items', 'sync_jobs', 'webhook_events', 'sales_drafts', 'mto_orders', 'mto_events']
  for (const t of tables) {
    try { const n = await count(t); add('Database', t, true, `${n} rows`) }
    catch (e) { add('Database', t, false, e.message, 'Run the SQL files in db/migrations in the Supabase SQL editor') }
  }
  try {
    const a = await db.from('inventory_transfers').select('reason, customer_name, order_ref').limit(1)
    const b = await db.from('inventory_pieces').select('held_for, held_order_ref, held_since, tag_barcode').limit(1)
    const err = a.error || b.error
    add('Database', 'Transfer reasons, customer hold, tag barcodes (004)', !err, err ? err.message : 'Columns present', 'Run db/migrations/004_transfer_reasons.sql')
  } catch (e) { add('Database', 'Transfer reasons, customer hold, tag barcodes (004)', false, e.message, 'Run db/migrations/004_transfer_reasons.sql') }
  {
    const p4 = ['inventory_returns', 'inventory_exchanges', 'repair_jobs', 'repair_events', 'buy_plans', 'buy_plan_payments', 'stock_counts', 'stock_count_items']
    const bad = []
    for (const t of p4) { try { await count(t) } catch (e) { bad.push(`${t}: ${e.message}`) } }
    let colErr = null
    try { const { error } = await db.from('inventory_transfers').select('challan_no, close_note').limit(1); colErr = error && error.message } catch (e) { colErr = e.message }
    if (colErr) bad.push(`inventory_transfers challan columns: ${colErr}`)
    let e8 = null
    try { const { error } = await db.from('inventory_transfers').select('repair_type, repair_vendor').limit(1); e8 = error && error.message } catch (e) { e8 = e.message }
    add('Database', 'Repair details on transfers (008)', !e8, e8 || 'repair columns present', 'Run db/migrations/008_transfer_repair_details.sql')
    add('Database', 'Phase 4 tables: returns, exchanges, repairs, buy plans, stock counts, challans (007)', !bad.length, bad.length ? bad.join(' · ') : `${p4.length} tables + challan columns present`, 'Run db/migrations/007_ims_phase4.sql')
  }
  if (config.testOnly) {
    try {
      const { data: tl } = await db.from('inventory_locations').select('location_id').eq('is_test', true)
      const ids = (tl || []).map(l => l.location_id)
      add('KA-TEST mode', 'Test locations', ids.length >= 2, ids.join(', ') || 'none', 'Run db/migrations/004_transfer_reasons.sql (adds KA-TEST-2)')
      const { data: legacy, error: le } = await db.from('locations').select('location_id, fulfils_online').in('location_id', ids.length ? ids : ['KA-TEST'])
      const online = (legacy || []).filter(l => l.fulfils_online).map(l => l.location_id)
      add('KA-TEST mode', 'Live app never sends real orders to test locations', !le && !online.length, le ? le.message : online.length ? `fulfils_online is ON for ${online.join(', ')} in the locations table` : 'OK', 'Run db/migrations/004_transfer_reasons.sql')
    } catch (e) { add('KA-TEST mode', 'Test locations', false, e.message) }
  }
  for (const v of ['inventory_stock_summary', 'inventory_available_by_variant']) {
    try { await count(v); add('Database', `view ${v}`, true) } catch (e) { add('Database', `view ${v}`, false, e.message, 'Run db/migrations/002_ims_phase2.sql') }
  }
  try {
    const { data } = await db.from('inventory_locations').select('location_id, shopify_location_id, is_active')
    add('Setup', 'Locations exist', (data || []).length > 0, `${(data || []).length} locations`, 'Run db/migrations/002_ims_phase2.sql')
    const unmapped = (data || []).filter(l => !l.shopify_location_id).map(l => l.location_id)
    add('Setup', 'Shopify location IDs mapped', !unmapped.length, unmapped.length ? `Not mapped: ${unmapped.join(', ')}` : 'All mapped', 'Locations page > paste each Shopify location ID (needed only for stock sync)')
  } catch (e) { add('Setup', 'Locations exist', false, e.message) }

  try {
    const { data } = await gql('{ shop { name myshopifyDomain } currentAppInstallation { accessScopes { handle } } }')
    add('Shopify', 'API connection', true, `Connected to ${data.shop.name} (${data.shop.myshopifyDomain}) using ${shopify.tokenSource()}`)
    const have = (data.currentAppInstallation?.accessScopes || []).map(s => s.handle)
    // write_x includes read_x
    const missing = shopify.REQUIRED_SCOPES.filter(s => !have.includes(s) && !have.includes(s.replace(/^read_/, 'write_')))
    add('Shopify', 'App permissions (scopes)', !missing.length, missing.length ? `Missing: ${missing.join(', ')}` : 'All permissions the IMS needs are granted',
      'Dev Dashboard > your app > Versions > add the missing scopes > release > approve the update in Shopify admin')
    try { const v = await count('shopify_variants'); add('Shopify', 'Catalogue imported', v > 0, `${v} variants cached`, 'Import page > Import Shopify products and variants') } catch (_) {}
  } catch (e) { add('Shopify', 'API connection', false, e.message, 'Check SHOPIFY_STORE_DOMAIN and SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET (or SHOPIFY_ACCESS_TOKEN)') }

  add('Sync', 'Stock sync switch', true, config.sync.enabled ? `ON for ${config.sync.locations.join(', ')}` : 'OFF (safe default). Turn on later with SHOPIFY_SYNC_ENABLED=true')
  res.json({ success: true, ok: checks.every(c => c.ok), checks, server_time: now(), node: process.version })
}))

module.exports = router
