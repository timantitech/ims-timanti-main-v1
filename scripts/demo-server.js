// Runs the whole app locally with an in-memory demo database (no Supabase / Shopify needed).
//   npm run demo   ->  http://localhost:3100/ims   (staff key: demo-staff, admin key: demo-admin)
process.env.IMS_STAFF_API_KEY = process.env.IMS_STAFF_API_KEY || 'demo-staff'
process.env.IMS_ADMIN_API_KEY = process.env.IMS_ADMIN_API_KEY || 'demo-admin'
process.env.DISABLE_WORKERS = 'true'
process.env.DEMO_MODE = 'true'
if (process.env.IMS_TEST_ONLY === undefined) process.env.IMS_TEST_ONLY = 'false'   // sample data: nothing live to lock
process.env.SHOPIFY_STORE_DOMAIN = process.env.SHOPIFY_STORE_DOMAIN || 'demo.myshopify.com'
const path = require('path')
const { makeDb } = require('../src/demo/fakeDb')

const ago = h => new Date(Date.now() - h * 3600e3).toISOString()
const skus = ['RG00003|Y|18|VVSVS|H|20|0.41|NA', 'RG00004|Y|18|VVSVS|H|13|NA|NA', 'RG00005|Y|18|VVSVS|H|13|0.99|NA', 'ER00001|Y|18|VVSVS|H|NA|2.16', 'BC00015|W|18|VVSVS|H|7|1.9|NA', 'NK00021|YG|18|VS']
const locs = ['MH-HQ', 'KA-HSR', 'KA-TEST']
const pieces = []
for (let i = 1; i <= 42; i++) {
  const status = i % 9 === 0 ? 'sold' : i % 7 === 0 ? 'allocated' : i % 11 === 0 ? 'in_transit' : i % 13 === 0 ? 'pending_receipt' : 'available'
  pieces.push({ jewelcode: String(i).padStart(5, '0'), variant_sku: skus[i % skus.length], title: `18K gold diamond piece ${i}`, design_code: skus[i % skus.length].split('|')[0], status,
    location_id: status === 'pending_receipt' ? null : locs[i % 2], code_status: 'verified', gross_wt_grams: +(3 + (i % 9) * 0.37).toFixed(3), net_wt_grams: +(2.8 + (i % 9) * 0.35).toFixed(3),
    diamond_wt_carats: +((i % 6) * 0.13).toFixed(2), certificate_no: i % 4 ? null : `IGI-55${i}`, gati_id: `G${100 + (i % 12)}`, updated_at: ago(i * 3), created_at: ago(200) })
}
pieces.push({ jewelcode: 'TMP-G112001-7K2Q', variant_sku: 'ER00010|YG|14|VS', status: 'pending_receipt', code_status: 'missing', gati_id: 'G112', gross_wt_grams: 3.21, updated_at: ago(2), created_at: ago(5), gati_ref: 'G112#001' })
pieces.push({ jewelcode: 'TMP-G113001-9XA1', variant_sku: 'RG00011|PG|18|VS', status: 'pending_receipt', code_status: 'missing', gati_id: 'G113', gross_wt_grams: 4.002, updated_at: ago(3), created_at: ago(5), gati_ref: 'G113#001' })
// KA-TEST: 6 pieces in stock + 2 waiting to be received there, so the test location is not empty
for (let i = 43; i <= 50; i++) {
  const pending = i >= 49, sku = skus[i % skus.length]
  pieces.push({ jewelcode: String(i).padStart(5, '0'), variant_sku: sku, title: `KA-TEST sample piece ${i}`, design_code: sku.split('|')[0],
    status: pending ? 'pending_receipt' : 'available', location_id: pending ? null : 'KA-TEST', code_status: 'verified',
    gross_wt_grams: +(3.1 + (i % 5) * 0.42).toFixed(3), net_wt_grams: +(2.9 + (i % 5) * 0.4).toFixed(3), diamond_wt_carats: +((i % 4) * 0.21).toFixed(2),
    certificate_no: i % 3 ? null : `IGI-77${i}`, gati_id: `G${200 + i}`, updated_at: ago(i % 7 + 1), created_at: ago(48) })
}
// Customer-collection examples: 00015 already arrived in Bengaluru and is on hold; 00022 is on its way
Object.assign(pieces.find(p => p.jewelcode === '00015'), { status: 'hold', location_id: 'KA-HSR', held_for: 'Rahul Mehta', held_order_ref: '#1295', held_since: ago(20) })
Object.assign(pieces.find(p => p.jewelcode === '00022'), { status: 'in_transit', location_id: 'MH-HQ', transfer_id: 't4' })
// Phase 4 sample pieces
Object.assign(pieces.find(p => p.jewelcode === '00018'), { status: 'returned_qc', location_id: 'MH-HQ', order_id: null })
Object.assign(pieces.find(p => p.jewelcode === '00025'), { status: 'repair', location_id: 'KA-HSR' })
Object.assign(pieces.find(p => p.jewelcode === '00031'), { status: 'locked', location_id: 'KA-HSR', held_for: 'Kavya Iyer', held_order_ref: 'BP-20261120-7HQ2', held_since: ago(600) })
pieces.forEach((p, i) => { p.category = p.category || ['Rings', 'Earrings', 'Bracelets', 'Necklaces'][i % 4]; p.variant_price = p.variant_price || 45000 + (i % 7) * 15000; p.received_at = p.received_at || ago(24 * (5 + (i * 37) % 400)) })
const stock = {}
pieces.forEach(p => { const k = `${p.location_id}|${p.status}`; stock[k] = (stock[k] || 0) + 1 })
const evt = (code, action, h, actor) => ({ id: Math.random(), jewelcode: code, action, source: 'ims', metadata: { actor, to_location: 'MH-HQ' }, timestamp: ago(h) })
const fake = makeDb({
  inventory_pieces: pieces,
  inventory_locations: [{ location_id: 'MH-HQ', location_name: 'Mumbai Headquarters', is_active: true, fulfils_online: true, shopify_location_id: 'gid://shopify/Location/1001' }, { location_id: 'KA-HSR', location_name: 'Bengaluru Store (HSR)', is_active: true, fulfils_online: true }, { location_id: 'KA-TEST', location_name: 'Testing Location', is_active: true, is_test: true, fulfils_online: false }, { location_id: 'KA-TEST-2', location_name: 'Testing Location 2', is_active: true, is_test: true, fulfils_online: false }],
  inventory_stock_summary: Object.entries(stock).map(([k, n]) => { const [l, s] = k.split('|'); return { location_id: l === 'undefined' || l === 'null' ? null : l, status: s, pieces: n } }),
  inventory_events: [evt('00001', 'receive', 1, 'Asha'), evt('00002', 'transfer_dispatched', 3, 'Ravi'), evt('00007', 'allocate', 5, 'shopify'), evt('00003', 'transfer_received', 9, 'Asha'), evt('00001', 'gati_import', 30, 'Admin'), { id: 0.5, jewelcode: '00015', action: 'transfer_received_hold', source: 'ims', metadata: { actor: 'Ravi', to_location: 'KA-HSR', customer: 'Rahul Mehta' }, timestamp: ago(20) }],
  inventory_transfers: [{ id: 't1', transfer_no: 'TR-20261203-K4QX', from_location: 'MH-HQ', to_location: 'KA-HSR', status: 'draft', created_by: 'Asha', created_at: ago(2) }, { id: 't2', transfer_no: 'TR-20261201-M2PA', from_location: 'MH-HQ', to_location: 'KA-HSR', status: 'in_transit', created_by: 'Ravi', created_at: ago(40) }, { id: 't3', transfer_no: 'TR-20261128-Q7ZB', from_location: 'KA-HSR', to_location: 'MH-HQ', status: 'received', created_by: 'Ravi', created_at: ago(120) }, { id: 't4', transfer_no: 'TR-20261204-C8NV', from_location: 'MH-HQ', to_location: 'KA-HSR', status: 'in_transit', reason: 'customer_collection', customer_name: 'Priya Sharma', order_ref: '#1301', created_by: 'Asha', dispatched_by: 'Asha', created_at: ago(6) }].map(t => ({ reason: 'stock_move', ...t })),
  inventory_transfer_items: [{ id: 'i1', transfer_id: 't1', jewelcode: '00001', status: 'listed' }, { id: 'i2', transfer_id: 't1', jewelcode: '00002', status: 'listed' }, { id: 'i3', transfer_id: 't2', jewelcode: '00011', status: 'in_transit', scanned_out_at: ago(40) }, { id: 'i4', transfer_id: 't4', jewelcode: '00022', status: 'in_transit', scanned_out_at: ago(5) }],
  sales_drafts: [{ draft_id: '111', draft_name: '#D142', status: 'open', created_at: ago(1) }],
  mto_orders: [{ id: 'm1', mto_no: 'MTO-261203-A1B2', shopify_order_id: '1288', shopify_order_name: '#1288', variant_sku: 'NK00021|YG|18|VS', customer_name: 'Priya S.', status: 'waiting', created_at: ago(2) }, { id: 'm2', mto_no: 'MTO-261128-C3D4', shopify_order_id: '1261', shopify_order_name: '#1261', variant_sku: 'RG00090|PG|18|VVS', customer_name: 'Rahul M.', status: 'in_manufacturing', po_code: 'PO-0457', vendor: 'Vendor A', created_at: ago(90) }, { id: 'm3', mto_no: 'MTO-261120-E5F6', shopify_order_id: '1244', shopify_order_name: '#1244', variant_sku: 'ER00044|WG|18|VS', customer_name: 'Neha K.', status: 'received_hq', po_code: 'PO-0441', created_at: ago(200) }],
  sync_jobs: [{ id: 's1', variant_sku: skus[0], location_id: 'KA-TEST', status: 'done', quantity_sent: 3, updated_at: ago(1) }, { id: 's2', variant_sku: skus[3], location_id: 'KA-TEST', status: 'failed', last_error: 'Shopify: item not stocked at location', updated_at: ago(2) }],
  webhook_events: [{ event_id: 'w1', topic: 'orders/paid', status: 'done', attempts: 1, received_at: ago(1) }, { event_id: 'w2', topic: 'fulfillments/create', status: 'done', attempts: 1, received_at: ago(4) }],
  shopify_variants: [], jewel_code_history: [], inventory_available_by_variant: [],
  // Phase 4 samples: a return waiting for QC, a repair with the karigar, an active buy plan
  inventory_returns: [{ id: 'r1', return_no: 'RT-20261212-QX7A', kind: 'return', shopify_order_id: '1270', shopify_order_name: '#1270', jewelcode: '00018', reason: 'Size too small', received_at_location: 'MH-HQ', status: 'qc_pending', code_verified: true, created_by: 'Asha', created_at: ago(30) }],
  repair_jobs: [{ id: 'rp1', repair_no: 'RP-20261210-K2LM', jewelcode: '00025', source: 'stock', reason: 'Stone loose', condition_in: 'one side stone loose', vendor: 'Karigar A', status: 'with_vendor', previous_status: 'available', location_id: 'KA-HSR', expected_date: ago(-72).slice(0, 10), created_by: 'Ravi', created_at: ago(60) }],
  repair_events: [{ id: 're1', repair_id: 'rp1', status: 'open', note: 'Opened: Stone loose', actor: 'Ravi', created_at: ago(60) }, { id: 're2', repair_id: 'rp1', status: 'with_vendor', note: 'Sent to Karigar A', actor: 'Ravi', created_at: ago(50) }],
  buy_plans: [{ id: 'bp1', plan_no: 'BP-20261120-7HQ2', jewelcode: '00031', customer_name: 'Kavya Iyer', customer_phone: '98450 00000', total_amount: 180000, instalments: 6, instalment_amount: 30000, paid_amount: 60000, start_date: ago(600).slice(0, 10), status: 'active', location_id: 'KA-HSR', created_by: 'Asha', created_at: ago(600) }],
  buy_plan_payments: [{ id: 'bpp1', plan_id: 'bp1', amount: 30000, method: 'upi', paid_at: ago(600), recorded_by: 'Asha' }, { id: 'bpp2', plan_id: 'bp1', amount: 30000, method: 'cash', paid_at: ago(310), recorded_by: 'Asha' }],
  inventory_exchanges: [], stock_counts: [], stock_count_items: [], orders: []
})
const p = require.resolve(path.join(__dirname, '..', 'supabase.js'))
require.cache[p] = { id: p, filename: p, loaded: true, exports: fake }
const app = require('../index')
const port = process.env.PORT || 3100
app.listen(port, '0.0.0.0', () => console.log(`DEMO MODE on port ${port}: sample data in memory, resets on restart. Open /ims` +
  (process.env.IMS_STAFF_API_KEY === 'demo-staff' ? '  (staff key: demo-staff, admin key: demo-admin)' : '  (use IMS_STAFF_API_KEY / IMS_ADMIN_API_KEY to sign in)')))
