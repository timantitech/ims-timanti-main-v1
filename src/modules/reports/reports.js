// Inventory reports and dashboard (Phase 4, item 12)
// GET  /reports                       list of reports
// GET  /reports/:name                 JSON { title, columns, rows, summary }      (?format=csv downloads the rows)
// POST /reports/gati-reconciliation   { rows: [...Gati CSV rows] } -> differences between Gati and IMS
const express = require('express')
const db = require('../../../supabase')
const { asyncHandler, HttpError } = require('../../lib/errors')
const { normalizeCode } = require('../../lib/codes')
const { STATUS, IN_STOCK } = require('../../lib/status')
const { pageAll } = require('../../lib/records')

const router = express.Router()
const PIECE_COLS = 'jewelcode, variant_sku, design_code, title, category, status, location_id, code_status, gross_wt_grams, net_wt_grams, diamond_wt_carats, diamond_pcs, certificate_no, gati_id, gati_ref, tag_barcode, variant_price, received_at, created_at, updated_at'
const r3 = v => Math.round((Number(v) || 0) * 1000) / 1000
const r2 = v => Math.round((Number(v) || 0) * 100) / 100
const days = v => (v ? Math.floor((Date.now() - new Date(v)) / 86400000) : null)
const col = (key, label, type) => ({ key, label, type })

// Category: the piece's category, else from the design code prefix (RG00048 -> Rings)
const PREFIX = { RG: 'Rings', ER: 'Earrings', NK: 'Necklaces', NL: 'Necklaces', PD: 'Pendants', BG: 'Bangles', BC: 'Bracelets', BR: 'Bracelets', CH: 'Chains', MS: 'Mangalsutras', NP: 'Nose pins', AN: 'Anklets', ST: 'Sets' }
const categoryOf = p => p.category || PREFIX[String(p.design_code || p.variant_sku || '').slice(0, 2).toUpperCase()] || 'Uncategorised'

const allPieces = apply => pageAll('inventory_pieces', apply, PIECE_COLS)
const locKey = p => p.location_id || '(no location)'
function group(list, keyFn, init) { const m = new Map(); for (const x of list) { const k = keyFn(x); if (!m.has(k)) m.set(k, init(k)); m.get(k).__items.push(x) } return [...m.values()] }

const REPORTS = {
  'stock-by-location': { title: 'Stock by location', description: 'Available pieces at each location, with every other status', async run() {
    const pieces = await allPieces()
    const statuses = Object.values(STATUS)
    const rows = group(pieces, locKey, k => ({ location_id: k, __items: [] })).map(g => {
      const r = { location_id: g.location_id }
      for (const s of statuses) r[s] = g.__items.filter(p => p.status === s).length
      r.in_stock = g.__items.filter(p => IN_STOCK.includes(p.status)).length
      return r
    }).sort((a, z) => z.available - a.available)
    return { columns: [col('location_id', 'Location'), col('available', 'Available', 'num'), col('in_stock', 'In stock (all)', 'num'), ...statuses.filter(s => s !== 'available').map(s => col(s, s.replace(/_/g, ' '), 'num'))],
      rows, summary: { available: rows.reduce((a, r) => a + r.available, 0), in_stock: rows.reduce((a, r) => a + r.in_stock, 0), locations: rows.length } }
  } },

  'stock-by-category': { title: 'Stock by category', description: 'Rings, earrings, necklaces and more, per location', async run(req) {
    const only = req.query.status === 'available' ? [STATUS.AVAILABLE] : IN_STOCK
    const pieces = (await allPieces(q => q.in('status', only)))
    const locs = [...new Set(pieces.map(locKey))].sort()
    const rows = group(pieces, categoryOf, k => ({ category: k, __items: [] })).map(g => {
      const r = { category: g.category, pieces: g.__items.length, available: g.__items.filter(p => p.status === STATUS.AVAILABLE).length,
        gross_wt_grams: r3(g.__items.reduce((a, p) => a + (Number(p.gross_wt_grams) || 0), 0)) }
      for (const l of locs) r[`loc:${l}`] = g.__items.filter(p => locKey(p) === l).length
      return r
    }).sort((a, z) => z.pieces - a.pieces)
    return { columns: [col('category', 'Category'), col('pieces', only.length === 1 ? 'Available' : 'In stock', 'num'), col('available', 'Available', 'num'), col('gross_wt_grams', 'Gross g', 'num'), ...locs.map(l => col(`loc:${l}`, l, 'num'))],
      rows, summary: { pieces: pieces.length, categories: rows.length, basis: only.length === 1 ? 'available only' : 'all stock not sold' } }
  } },

  weights: { title: 'Weight report', description: 'Gross, net and diamond weights of stock, per location and category', async run() {
    const pieces = await allPieces(q => q.in('status', IN_STOCK))
    const rows = group(pieces, p => `${locKey(p)}|${categoryOf(p)}`, k => ({ location_id: k.split('|')[0], category: k.split('|')[1], __items: [] })).map(g => ({
      location_id: g.location_id, category: g.category, pieces: g.__items.length,
      gross_wt_grams: r3(g.__items.reduce((a, p) => a + (Number(p.gross_wt_grams) || 0), 0)),
      net_wt_grams: r3(g.__items.reduce((a, p) => a + (Number(p.net_wt_grams) || 0), 0)),
      diamond_wt_carats: r2(g.__items.reduce((a, p) => a + (Number(p.diamond_wt_carats) || 0), 0)),
      diamond_pcs: g.__items.reduce((a, p) => a + (Number(p.diamond_pcs) || 0), 0),
      no_weight: g.__items.filter(p => p.gross_wt_grams == null).length
    })).sort((a, z) => a.location_id.localeCompare(z.location_id) || z.gross_wt_grams - a.gross_wt_grams)
    const t = k => rows.reduce((a, r) => a + r[k], 0)
    return { columns: [col('location_id', 'Location'), col('category', 'Category'), col('pieces', 'Pieces', 'num'), col('gross_wt_grams', 'Gross g', 'num'), col('net_wt_grams', 'Net g', 'num'),
      col('diamond_wt_carats', 'Diamond ct', 'num'), col('diamond_pcs', 'Diamond pcs', 'num'), col('no_weight', 'No weight recorded', 'num')],
      rows, summary: { pieces: t('pieces'), gross_wt_grams: r3(t('gross_wt_grams')), net_wt_grams: r3(t('net_wt_grams')), diamond_wt_carats: r2(t('diamond_wt_carats')) } }
  } },

  ageing: { title: 'Ageing report', description: 'How long stock has been held (days since it was received)', async run() {
    const pieces = await allPieces(q => q.in('status', IN_STOCK))
    const B = [['0-30 days', 0, 30], ['31-90 days', 31, 90], ['91-180 days', 91, 180], ['181-365 days', 181, 365], ['Over 1 year', 366, Infinity]]
    const aged = pieces.map(p => ({ ...p, age_days: days(p.received_at || p.created_at) ?? 0 }))
    const rows = group(aged, locKey, k => ({ location_id: k, __items: [] })).map(g => {
      const r = { location_id: g.location_id, pieces: g.__items.length }
      for (const [label, lo, hi] of B) r[label] = g.__items.filter(p => p.age_days >= lo && p.age_days <= hi).length
      r.average_days = g.__items.length ? Math.round(g.__items.reduce((a, p) => a + p.age_days, 0) / g.__items.length) : 0
      return r
    })
    const oldest = aged.sort((a, z) => z.age_days - a.age_days).slice(0, 50).map(p => ({ jewelcode: p.jewelcode, title: p.title, category: categoryOf(p), location_id: p.location_id, status: p.status, age_days: p.age_days, gross_wt_grams: p.gross_wt_grams }))
    return { columns: [col('location_id', 'Location'), col('pieces', 'Pieces', 'num'), ...B.map(b => col(b[0], b[0], 'num')), col('average_days', 'Average days', 'num')],
      rows, extra: { title: 'Oldest 50 pieces', columns: [col('jewelcode', 'Jewel code'), col('title', 'Title'), col('category', 'Category'), col('location_id', 'Location'), col('status', 'Status'), col('age_days', 'Days held', 'num')], rows: oldest },
      summary: { pieces: aged.length, over_180_days: aged.filter(p => p.age_days > 180).length } }
  } },

  movement: { title: 'Movement report', description: 'Incoming, outgoing and transferred pieces per location (default: last 30 days)', async run(req) {
    const to = req.query.to ? new Date(req.query.to + 'T23:59:59Z') : new Date()
    const from = req.query.from ? new Date(req.query.from + 'T00:00:00Z') : new Date(to - 30 * 86400000)
    if (isNaN(from) || isNaN(to)) throw new HttpError(400, 'from / to must be dates like 2026-12-01')
    const events = await pageAll('inventory_events', q => q.gte('timestamp', from.toISOString()).lte('timestamp', to.toISOString()), 'jewelcode, action, metadata, timestamp')
    const KIND = { receive: ['received', 'to'], transfer_received: ['transfer', 'both'], transfer_received_hold: ['transfer', 'both'], transfer_received_repair: ['transfer', 'both'], transfer_received_damaged: ['transfer', 'both'],
      dispatch: ['sold', 'from'], exchange_handed_over: ['sold', 'from'], return_received: ['returned', 'to'], exchange_returned: ['returned', 'to'],
      transfer_missing: ['lost', 'from'], count_marked_missing: ['lost', 'from'], count_found_here: ['found', 'to'] }
    const m = new Map()
    const row = l => { const k = l || '(no location)'; if (!m.has(k)) m.set(k, { location_id: k, received: 0, transferred_in: 0, returned: 0, found: 0, transferred_out: 0, sold: 0, lost: 0 }); return m.get(k) }
    for (const e of events) {
      const k = KIND[e.action]; if (!k) continue
      const md = e.metadata || {}
      if (k[0] === 'transfer') { row(md.to_location).transferred_in++; row(md.from_location).transferred_out++ }
      else row(k[1] === 'to' ? md.to_location : md.from_location)[k[0]]++
    }
    const rows = [...m.values()].map(r => ({ ...r, incoming: r.received + r.transferred_in + r.returned + r.found, outgoing: r.transferred_out + r.sold + r.lost }))
    return { columns: [col('location_id', 'Location'), col('incoming', 'Incoming', 'num'), col('received', 'New stock', 'num'), col('transferred_in', 'Transfers in', 'num'), col('returned', 'Returns', 'num'), col('found', 'Found in count', 'num'),
      col('outgoing', 'Outgoing', 'num'), col('sold', 'Sold', 'num'), col('transferred_out', 'Transfers out', 'num'), col('lost', 'Missing', 'num')],
      rows, summary: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), events: events.length } }
  } },

  mto: { title: 'MTO report', description: 'Pending made-to-order customer orders and how long they have waited', async run() {
    const list = await pageAll('mto_orders', q => q.in('status', ['waiting', 'po_created', 'in_manufacturing', 'received_hq', 'cataloguing', 'allocated']).order('created_at'))
    const rows = list.map(x => ({ mto_no: x.mto_no, order: x.shopify_order_name || x.shopify_order_id, customer_name: x.customer_name, variant_sku: x.variant_sku, status: x.status,
      po_code: x.po_code, vendor: x.vendor, expected_date: x.expected_date, days_waiting: days(x.created_at), overdue: x.expected_date && new Date(x.expected_date) < new Date() ? 'yes' : '' }))
    const by = {}; rows.forEach(r => { by[r.status] = (by[r.status] || 0) + 1 })
    return { columns: [col('mto_no', 'MTO'), col('order', 'Order'), col('customer_name', 'Customer'), col('variant_sku', 'Variant SKU'), col('status', 'Status'), col('po_code', 'PO'), col('vendor', 'Vendor'),
      col('expected_date', 'Expected'), col('days_waiting', 'Days waiting', 'num'), col('overdue', 'Overdue')], rows, summary: { open: rows.length, ...by } }
  } },

  'missing-codes': { title: 'Missing code report', description: 'Pieces without a verified jewel code', async run() {
    const list = await allPieces(q => q.in('code_status', ['missing', 'unverified']))
    const rows = list.map(p => ({ jewelcode: p.jewelcode, code_status: p.code_status, variant_sku: p.variant_sku, gati_id: p.gati_id, gati_ref: p.gati_ref, tag_barcode: p.tag_barcode, status: p.status, location_id: p.location_id, days_open: days(p.created_at) }))
    return { columns: [col('jewelcode', 'Current code'), col('code_status', 'Code status'), col('variant_sku', 'Variant SKU'), col('gati_id', 'Gati ID'), col('gati_ref', 'Gati ref'), col('tag_barcode', 'Tag barcode'), col('status', 'Status'), col('location_id', 'Location'), col('days_open', 'Days open', 'num')],
      rows, summary: { missing: rows.filter(r => r.code_status === 'missing').length, unverified: rows.filter(r => r.code_status === 'unverified').length } }
  } },

  returns: { title: 'Returns report', description: 'Returned pieces and their QC status (returns and exchanges)', async run() {
    const list = await pageAll('inventory_returns', q => q.order('created_at', { ascending: false }))
    const rows = list.map(r => ({ return_no: r.return_no, kind: r.kind, order: r.shopify_order_name || r.shopify_order_id, jewelcode: r.jewelcode, reason: r.reason, status: r.status, qc_decision: r.qc_decision,
      inspected_by: r.inspected_by, refund_ref: r.refund_ref, refund_amount: r.refund_amount, code_verified: r.code_verified ? 'yes' : 'NO', days_open: ['qc_pending', 'on_hold', 'in_repair'].includes(r.status) ? days(r.created_at) : null, created_at: r.created_at }))
    const by = {}; rows.forEach(r => { by[r.status] = (by[r.status] || 0) + 1 })
    return { columns: [col('return_no', 'Return'), col('kind', 'Type'), col('order', 'Order'), col('jewelcode', 'Jewel code'), col('reason', 'Reason'), col('status', 'QC status'), col('qc_decision', 'Decision'),
      col('inspected_by', 'Inspected by'), col('refund_ref', 'Shopify refund'), col('code_verified', 'Code matched order'), col('days_open', 'Days open', 'num')], rows,
      summary: { total: rows.length, waiting_qc: by.qc_pending || 0, ...by, without_refund_record: rows.filter(r => r.kind === 'return' && !r.refund_ref).length } }
  } },

  'stock-counts': { title: 'Stock count report', description: 'Expected vs scanned inventory for every count session', async run(req) {
    if (req.query.id) {
      const items = await pageAll('stock_count_items', q => q.eq('count_id', req.query.id))
      const rows = items.filter(i => i.result && i.result !== 'matched' || i.scan_count > 1).map(i => ({ jewelcode: i.jewelcode, result: i.result || (i.expected ? (i.scan_count ? 'matched' : 'missing') : 'unexpected'),
        scans: i.scan_count, expected_status: i.expected_status, found_at: i.found_location, decision: i.decision, applied: i.applied ? 'yes' : '' }))
      return { columns: [col('jewelcode', 'Jewel code'), col('result', 'Result'), col('scans', 'Scans', 'num'), col('expected_status', 'IMS status'), col('found_at', 'IMS location (unexpected)'), col('decision', 'Decision'), col('applied', 'Applied')], rows, summary: { discrepancies: rows.length } }
    }
    const list = await pageAll('stock_counts', q => q.order('created_at', { ascending: false }))
    const rows = list.map(c => ({ id: c.id, count_no: c.count_no, location_id: c.location_id, status: c.status, expected: c.expected_total, scanned: c.scanned_total, matched: c.matched, missing: c.missing,
      unexpected: c.unexpected, duplicates: c.duplicates, accuracy: c.expected_total ? `${Math.round((c.matched || 0) / c.expected_total * 100)}%` : '', created_at: c.created_at, approved_by: c.approved_by }))
    return { columns: [col('count_no', 'Count'), col('location_id', 'Location'), col('status', 'Status'), col('expected', 'Expected', 'num'), col('scanned', 'Scanned', 'num'), col('matched', 'Matched', 'num'),
      col('missing', 'Missing', 'num'), col('unexpected', 'Unexpected', 'num'), col('duplicates', 'Duplicate scans', 'num'), col('accuracy', 'Accuracy'), col('approved_by', 'Approved by')], rows, summary: { counts: rows.length } }
  } }
}

// ---------- Gati reconciliation: compare a Gati export with IMS ----------
const COMPARE = [['variant_sku', 'text'], ['gross_wt_grams', 'num'], ['net_wt_grams', 'num'], ['diamond_wt_carats', 'num'], ['diamond_pcs', 'num'], ['certificate_no', 'text'], ['location_id', 'text']]
function differs(type, a, b) {
  if (a === undefined || a === null || String(a).trim() === '') return false              // Gati has no value: nothing to compare
  if (type === 'num') return b === null || b === undefined || Math.abs(Number(a) - Number(b)) > 0.0015
  return String(a).trim().toUpperCase() !== String(b ?? '').trim().toUpperCase()
}
async function gatiReconcile(rows) {
  const pieces = await allPieces()
  const byCode = new Map(pieces.map(p => [p.jewelcode, p])), byRef = new Map(), byTag = new Map()
  pieces.forEach(p => { if (p.gati_ref) byRef.set(String(p.gati_ref).trim(), p); if (p.tag_barcode) byTag.set(p.tag_barcode, p) })
  const seen = new Set(), onlyGati = [], diffs = []
  let matched = 0
  rows.forEach((raw, i) => {
    const code = raw.jewelcode ? normalizeCode(raw.jewelcode) : ''
    const ref = raw.gati_ref ? String(raw.gati_ref).trim() : ''
    const tag = raw.tag_barcode || raw.barcode ? normalizeCode(raw.tag_barcode || raw.barcode) : ''
    const p = (code && byCode.get(code)) || (ref && byRef.get(ref)) || (tag && byTag.get(tag)) || null
    if (!p) return onlyGati.push({ line: i + 1, jewelcode: code || null, gati_ref: ref || null, gati_id: raw.gati_id || null, variant_sku: raw.variant_sku || null })
    seen.add(p.jewelcode); matched++
    for (const [f, type] of COMPARE) if (differs(type, raw[f], p[f])) diffs.push({ line: i + 1, jewelcode: p.jewelcode, field: f, gati: raw[f], ims: p[f] ?? null })
    if (code && p.jewelcode !== code) diffs.push({ line: i + 1, jewelcode: p.jewelcode, field: 'jewelcode', gati: code, ims: p.jewelcode })
  })
  const onlyIms = pieces.filter(p => !seen.has(p.jewelcode) && (IN_STOCK.includes(p.status) || p.status === STATUS.PENDING_RECEIPT))
    .map(p => ({ jewelcode: p.jewelcode, gati_ref: p.gati_ref, variant_sku: p.variant_sku, status: p.status, location_id: p.location_id }))
  return { summary: { gati_rows: rows.length, matched, only_in_gati: onlyGati.length, only_in_ims: onlyIms.length, differences: diffs.length }, only_in_gati: onlyGati, only_in_ims: onlyIms, differences: diffs }
}

const csv = (columns, rows) => [columns.map(c => `"${c.label}"`).join(','), ...rows.map(r => columns.map(c => `"${String(r[c.key] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n')

router.get('/', (req, res) => res.json({ success: true, reports: [...Object.entries(REPORTS).map(([name, r]) => ({ name, title: r.title, description: r.description })),
  { name: 'gati-reconciliation', title: 'Gati reconciliation', description: 'Upload a Gati export to see differences between Gati and IMS', method: 'POST' }] }))

router.post('/gati-reconciliation', asyncHandler(async (req, res) => {
  const rows = req.body.rows
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'rows must be a non-empty array (the Gati CSV)')
  if (rows.length > 20000) throw new HttpError(413, 'At most 20000 rows at a time')
  res.json({ success: true, title: 'Gati reconciliation', ...(await gatiReconcile(rows)) })
}))

router.get('/:name', asyncHandler(async (req, res) => {
  const r = REPORTS[req.params.name]
  if (!r) throw new HttpError(404, `Unknown report ${req.params.name}`)
  const out = await r.run(req)
  if (req.query.format === 'csv') {
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="${req.params.name}-${new Date().toISOString().slice(0, 10)}.csv"`)
    return res.send(csv(out.columns, out.rows))
  }
  res.json({ success: true, name: req.params.name, title: r.title, description: r.description, generated_at: new Date().toISOString(), ...out })
}))

module.exports = { router, gatiReconcile, categoryOf }
