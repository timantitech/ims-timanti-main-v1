// Phase 4: returns, exchanges, challans, buy plans, repairs, stock counts, reports
process.env.IMS_TEST_ONLY = 'false'   // full live behaviour (KA-TEST lock is covered at the end)
process.env.IMS_STAFF_API_KEY = 'staff-key'
process.env.IMS_ADMIN_API_KEY = 'admin-key'
process.env.SHOPIFY_STORE_DOMAIN = 'p4-shop.myshopify.com'
process.env.SHOPIFY_ACCESS_TOKEN = 'tok'
process.env.DISABLE_WORKERS = 'true'
process.env.EXCHANGE_DEDUCTION_PERCENT = '10'
const test = require('node:test')
const assert = require('node:assert')
const http = require('http')
const { useFakeDb, piece } = require('./helpers')

const ago = d => new Date(Date.now() - d * 86400000).toISOString()
const fake = useFakeDb({
  inventory_locations: [
    { location_id: 'MH-HQ', location_name: 'HQ', is_active: true, fulfils_online: true },
    { location_id: 'KA-HSR', location_name: 'HSR', is_active: true, fulfils_online: true },
    { location_id: 'KA-TEST', location_name: 'Test', is_active: true, is_test: true }],
  inventory_pieces: [
    piece({ jewelcode: 'SOLD-001', status: 'sold', order_id: '9001', variant_price: 50000, location_id: 'MH-HQ' }),
    piece({ jewelcode: 'SOLD-002', status: 'sold', order_id: '9002', variant_price: 80000 }),
    piece({ jewelcode: 'SOLD-003', status: 'sold', order_id: '9003', variant_price: 40000 }),
    piece({ jewelcode: 'NEW-001', variant_price: 100000, category: 'Rings', gross_wt_grams: 4.25, net_wt_grams: 3.85, diamond_wt_carats: 0.4, received_at: ago(200) }),
    piece({ jewelcode: 'NEW-002', variant_price: 30000, gross_wt_grams: 2.1, received_at: ago(10) }),
    piece({ jewelcode: 'BP-PIECE', variant_price: 120000 }),
    piece({ jewelcode: 'RP-PIECE' }),
    piece({ jewelcode: 'TR-A' }), piece({ jewelcode: 'TR-B' }), piece({ jewelcode: 'TR-C' }),
    piece({ jewelcode: 'HSR-1', location_id: 'KA-HSR' }), piece({ jewelcode: 'HSR-2', location_id: 'KA-HSR' }), piece({ jewelcode: 'HSR-3', location_id: 'KA-HSR', status: 'hold', held_for: 'X' }),
    piece({ jewelcode: 'STRAY-1', location_id: 'MH-HQ' }),
    piece({ jewelcode: 'TMP-NOCODE-1', status: 'pending_receipt', code_status: 'missing', location_id: null, gati_ref: 'G9#001' })
  ],
  shopify_variants: [{ sku: 'RG00048|PG|18|VVS', shopify_variant_id: 'gid://shopify/ProductVariant/1' }],
  orders: [{ shopify_order_id: '9001', shopify_line_item_id: '77', jewelcode: 'SOLD-001', status: 'dispatched' }]
})
const realFetch = global.fetch
const tagged = []
global.fetch = async (url, opts) => {
  if (!String(url).includes('p4-shop.myshopify.com')) return realFetch(url, opts)
  const { query, variables } = JSON.parse(opts.body)
  let data = {}
  if (query.includes('tagsAdd')) { tagged.push(variables); data = { tagsAdd: { userErrors: [] } } }
  if (query.includes('orders(first: 5')) data = { orders: { nodes: variables.q === 'name:#1001' ? [{ id: 'gid://shopify/Order/9001', name: '#1001', createdAt: ago(5), displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED', customer: { displayName: 'Priya' },
    lineItems: { nodes: [{ id: 'gid://shopify/LineItem/77', title: 'Ring', sku: 'RG00048|PG|18|VVS', quantity: 1, customAttributes: [{ key: '_jewel_code', value: 'SOLD-001' }] }] } }] : [] } }
  return Response.json({ data })
}
const app = require('../index')
let server, base
test.before(async () => { server = http.createServer(app); await new Promise(r => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}` })
test.after(() => server.close())
const call = async (method, path, body, key = 'staff-key') => {
  const r = await realFetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-ims-key': key, 'x-staff-name': 'tester' }, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text(); let j; try { j = JSON.parse(text) } catch (_) { j = text }
  return { status: r.status, body: j }
}
const P = code => fake.tables.inventory_pieces.find(x => x.jewelcode === code)
const events = code => fake.tables.inventory_events.filter(e => e.jewelcode === code).map(e => e.action)

// ---------------- 8. Returns ----------------
test('return: find order, scan piece, verify code, reason -> returned_qc', async () => {
  const o = await call('GET', '/api/ims/returns/order?q=1001')
  assert.equal(o.status, 200); assert.equal(o.body.orders[0].id, '9001'); assert.equal(o.body.orders[0].lines[0].jewelcode, 'SOLD-001')
  assert.deepEqual(o.body.pieces.map(p => p.jewelcode), ['SOLD-001'])
  assert.equal((await call('POST', '/api/ims/returns', { shopify_order_id: '9001', jewelcode: 'SOLD-001', location_id: 'MH-HQ' })).status, 400)   // no reason
  const r = await call('POST', '/api/ims/returns', { shopify_order_id: '9001', shopify_order_name: '#1001', jewelcode: 'sold-001', reason: 'Size too small', location_id: 'MH-HQ' })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal(r.body.return.status, 'qc_pending'); assert.equal(r.body.return.code_verified, true); assert.equal(r.body.return.shopify_line_item_id, '77')
  assert.equal(P('SOLD-001').status, 'returned_qc'); assert.equal(P('SOLD-001').order_id, null)
  assert.equal(fake.tables.orders.find(x => x.jewelcode === 'SOLD-001').status, 'returned')
  const scan = await call('GET', '/api/ims/scan/SOLD-001')
  assert.ok(scan.body.actions.includes('qc')); assert.equal(scan.body.context.return.return_no, r.body.return.return_no)
})

test('return: a piece that is not on the order is refused unless an admin gives a reason', async () => {
  const wrong = await call('POST', '/api/ims/returns', { shopify_order_id: '9001', jewelcode: 'SOLD-003', reason: 'x', location_id: 'MH-HQ' })
  assert.equal(wrong.status, 409); assert.match(wrong.body.error, /not linked to order/)
  const staff = await call('POST', '/api/ims/returns', { shopify_order_id: '9001', jewelcode: 'SOLD-003', reason: 'x', location_id: 'MH-HQ', override_reason: 'gift' })
  assert.equal(staff.status, 409)
  assert.equal((await call('POST', '/api/ims/returns', { jewelcode: 'NEW-002', reason: 'x', location_id: 'MH-HQ' })).status, 409)   // not sold
})

test('return QC: available only after approval; refund is recorded separately', async () => {
  const ret = fake.tables.inventory_returns.find(r => r.jewelcode === 'SOLD-001')
  assert.equal((await call('POST', `/api/ims/pieces/SOLD-001/release`)).status, 409)        // cannot shortcut QC
  assert.equal((await call('POST', `/api/ims/returns/${ret.id}/qc`, { decision: 'hold' })).status, 400)   // notes needed
  const h = await call('POST', `/api/ims/returns/${ret.id}/qc`, { decision: 'hold', notes: 'scratch, ask manager' })
  assert.equal(h.status, 200); assert.equal(P('SOLD-001').status, 'hold'); assert.equal(h.body.return.status, 'on_hold')
  assert.equal((await call('POST', `/api/ims/pieces/SOLD-001/release`)).status, 409)        // QC hold is approved on the Returns page
  const a = await call('POST', `/api/ims/returns/${ret.id}/qc`, { decision: 'approve' })
  assert.equal(a.status, 200); assert.equal(P('SOLD-001').status, 'available'); assert.equal(a.body.return.status, 'approved'); assert.equal(P('SOLD-001').held_for, null)
  const rf = await call('POST', `/api/ims/returns/${ret.id}/refund`, { refund_ref: 'gid://shopify/Refund/5', amount: 50000 })
  assert.equal(rf.status, 200); assert.equal(rf.body.return.refund_amount, 50000)
  assert.ok(events('SOLD-001').includes('qc_approved'))
})

test('refunds/create webhook links the Shopify refund to the open return', async () => {
  const r = await call('POST', '/api/ims/returns', { jewelcode: 'SOLD-003', reason: 'Changed mind', location_id: 'MH-HQ' })   // order taken from the piece
  assert.equal(r.status, 201)
  fake.tables.orders.push({ shopify_order_id: '9003', shopify_line_item_id: '88', jewelcode: 'SOLD-003', status: 'returned' })
  const { handlers } = require('../src/modules/shopify/orderHandlers')
  const out = await handlers['refunds/create']({ id: 444, order_id: 9003, refund_line_items: [{ line_item_id: 88 }], transactions: [{ kind: 'refund', amount: '40000.00' }] })
  assert.equal(out.linked_returns, 1)
  const row = fake.tables.inventory_returns.find(x => x.jewelcode === 'SOLD-003')
  assert.equal(row.refund_ref, '444'); assert.equal(row.refund_amount, 40000)
})

test('return QC "repair" opens a repair job; closing it approves the return', async () => {
  const ret = fake.tables.inventory_returns.find(r => r.jewelcode === 'SOLD-003')
  const q = await call('POST', `/api/ims/returns/${ret.id}/qc`, { decision: 'repair', notes: 'prong loose' })
  assert.equal(q.status, 200, JSON.stringify(q.body)); assert.equal(P('SOLD-003').status, 'repair'); assert.equal(q.body.repair.source, 'return')
  const id = q.body.repair.id
  assert.equal((await call('POST', `/api/ims/repairs/${id}/progress`, { status: 'returned', qc_passed: true, condition_out: 'fixed' })).status, 200)
  assert.equal((await call('POST', `/api/ims/repairs/${id}/close`)).status, 200)
  assert.equal(P('SOLD-003').status, 'available')
  assert.equal(fake.tables.inventory_returns.find(r => r.id === ret.id).status, 'approved')
})

// ---------------- Exchanges ----------------
test('exchange: old piece into QC, replacement allocated, difference with the deduction rule, both codes linked', async () => {
  const e = await call('POST', '/api/ims/exchanges', { shopify_order_id: '9002', old_jewelcode: 'SOLD-002', reason: 'Wants bigger stone', location_id: 'MH-HQ' })
  assert.equal(e.status, 201, JSON.stringify(e.body))
  const ex = e.body.exchange
  assert.equal(P('SOLD-002').status, 'returned_qc'); assert.equal(e.body.return.kind, 'exchange'); assert.equal(ex.old_value, 80000)
  assert.equal((await call('POST', `/api/ims/exchanges/${ex.id}/complete`)).status, 409)    // replacement first
  const r = await call('POST', `/api/ims/exchanges/${ex.id}/replacement`, { jewelcode: 'NEW-001' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.exchange.credit_value, 72000); assert.equal(r.body.exchange.new_value, 100000); assert.equal(r.body.exchange.difference, 28000)
  assert.equal(r.body.exchange.new_jewelcode, 'NEW-001'); assert.equal(r.body.exchange.old_jewelcode, 'SOLD-002')
  assert.equal(P('NEW-001').status, 'allocated'); assert.equal(P('NEW-001').order_id, '9002')
  // swap the replacement: the first one goes back on sale
  const s = await call('POST', `/api/ims/exchanges/${ex.id}/replacement`, { jewelcode: 'NEW-002' })
  assert.equal(s.status, 200); assert.equal(P('NEW-001').status, 'available'); assert.equal(s.body.exchange.difference, -42000)
  assert.equal((await call('POST', `/api/ims/exchanges/${ex.id}/complete`)).status, 400)     // difference needs the Shopify reference
  const c = await call('POST', `/api/ims/exchanges/${ex.id}/complete`, { shopify_ref: 'Refund #R-17' })
  assert.equal(c.status, 200); assert.equal(c.body.exchange.status, 'completed'); assert.equal(P('NEW-002').status, 'sold')
  assert.ok(tagged.some(t => t.tags.includes('ims_exchange')))
  assert.ok(events('NEW-002').includes('exchange_handed_over'))
})

// ---------------- 9. Challans ----------------
test('challan: generated on dispatch with totals; damaged piece arrives as repair; partial receipt records missing', async () => {
  const t = (await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR' })).body.transfer
  for (const c of ['TR-A', 'TR-B', 'TR-C']) assert.equal((await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: c })).status, 201)
  const pre = await call('GET', `/api/ims/transfers/${t.id}/challan`)
  assert.equal(pre.body.challan.draft, true); assert.equal(pre.body.challan.totals.pieces, 3)
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/dispatch`)).status, 200)
  const ch = (await call('GET', `/api/ims/transfers/${t.id}/challan`)).body.challan
  assert.match(ch.challan_no, /^CH-\d{8}-/); assert.equal(ch.draft, false); assert.equal(ch.from.location_name, 'HQ')
  assert.ok(ch.rows.every(x => x.style_no), 'every challan line shows the style number')
  const det = await call('GET', `/api/ims/transfers/${t.id}`)
  assert.ok(det.body.items.every(i => i.style_no && i.variant_sku), 'transfer items carry style number and SKU')
  const list = (await call('GET', '/api/ims/transfers')).body.transfers.find(x => x.id === t.id)
  assert.equal(list.piece_count, 3); assert.ok(list.style_nos.length >= 1, 'the transfer list shows style numbers')
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/receive`, { jewelcode: 'TR-A' })).status, 200)
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/receive`, { jewelcode: 'TR-B', condition: 'damaged' })).status, 400)
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/receive`, { jewelcode: 'TR-B', condition: 'damaged', condition_note: 'bent shank' })).status, 200)
  assert.equal(P('TR-B').status, 'repair'); assert.equal(P('TR-A').status, 'available')
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/close`)).status, 400)        // note needed for the missing piece
  const cl = await call('POST', `/api/ims/transfers/${t.id}/close`, { note: 'not in the parcel' })
  assert.equal(cl.status, 200); assert.deepEqual(cl.body.missing, ['TR-C']); assert.equal(cl.body.transfer.status, 'received_with_issues')
  assert.equal(P('TR-C').status, 'missing')
  const items = fake.tables.inventory_transfer_items.filter(i => i.transfer_id === t.id)
  assert.equal(items.find(i => i.jewelcode === 'TR-B').condition, 'damaged'); assert.equal(items.find(i => i.jewelcode === 'TR-C').condition, 'missing')
  assert.ok(events('TR-C').includes('transfer_missing'))
})

// ---------------- 10. Buy plans ----------------
test('buy plan: lock blocks other sales, payments tracked, complete puts it on hold for the customer', async () => {
  assert.equal((await call('POST', '/api/ims/buy-plans', { jewelcode: 'BP-PIECE', customer_name: 'Anita', total_amount: 0 })).status, 400)
  const b = await call('POST', '/api/ims/buy-plans', { jewelcode: 'BP-PIECE', customer_name: 'Anita', total_amount: 120000, instalments: 3, first_payment: { amount: 40000, method: 'upi' } })
  assert.equal(b.status, 201, JSON.stringify(b.body)); const plan = b.body.plan
  assert.equal(P('BP-PIECE').status, 'locked'); assert.equal(plan.paid_amount, 40000); assert.equal(plan.balance, 80000); assert.equal(plan.instalment_amount, 40000)
  assert.equal((await call('POST', '/api/ims/sales/drafts/scan', { jewelcode: 'BP-PIECE' })).status, 409)     // cannot be sold
  const t = (await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR' })).body.transfer
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: 'BP-PIECE' })).status, 409)  // cannot be moved
  assert.equal((await call('POST', `/api/ims/buy-plans/${plan.id}/payments`, { amount: 90000 })).status, 422)    // more than the balance
  assert.equal((await call('POST', `/api/ims/buy-plans/${plan.id}/complete`)).status, 422)                       // not fully paid
  assert.equal((await call('POST', `/api/ims/buy-plans/${plan.id}/payments`, { amount: 40000 })).status, 201)
  const p2 = await call('POST', `/api/ims/buy-plans/${plan.id}/payments`, { amount: 40000, reference: 'UTR123' })
  assert.equal(p2.body.plan.balance, 0); assert.equal(p2.body.plan.percent_paid, 100); assert.equal(p2.body.payments.length, 3)
  const c = await call('POST', `/api/ims/buy-plans/${plan.id}/complete`)
  assert.equal(c.status, 200); assert.equal(P('BP-PIECE').status, 'hold'); assert.equal(P('BP-PIECE').held_for, 'Anita')
  assert.equal((await call('POST', '/api/ims/pieces/BP-PIECE/release')).status, 403)          // staff cannot release a paid piece
})

test('buy plan release is admin-only and needs a reason', async () => {
  const b = await call('POST', '/api/ims/buy-plans', { jewelcode: 'STRAY-1', customer_name: 'Ravi', total_amount: 10000 })
  assert.equal(b.status, 201)
  assert.equal((await call('POST', `/api/ims/buy-plans/${b.body.plan.id}/release`, { reason: 'stopped paying' })).status, 403)
  assert.equal((await call('POST', `/api/ims/buy-plans/${b.body.plan.id}/release`, {}, 'admin-key')).status, 400)
  const r = await call('POST', `/api/ims/buy-plans/${b.body.plan.id}/release`, { reason: 'stopped paying' }, 'admin-key')
  assert.equal(r.status, 200); assert.equal(P('STRAY-1').status, 'available'); assert.equal(P('STRAY-1').held_for, null)
})

// ---------------- 10. Repairs ----------------
test('repair: job keeps the jewel code, tracks progress, cannot close before passing inspection', async () => {
  const j = await call('POST', '/api/ims/repairs', { jewelcode: 'RP-PIECE', reason: 'Stone loose', condition_in: 'one side stone loose', vendor: 'Karigar A' })
  assert.equal(j.status, 201); const id = j.body.repair.id
  assert.equal(P('RP-PIECE').status, 'repair'); assert.equal(j.body.repair.jewelcode, 'RP-PIECE')
  assert.equal((await call('POST', '/api/ims/repairs', { jewelcode: 'RP-PIECE', reason: 'again' })).status, 409)
  assert.equal((await call('POST', '/api/ims/pieces/RP-PIECE/release')).status, 409)        // must go through the job
  assert.deepEqual((await call('GET', '/api/ims/scan/RP-PIECE')).body.actions.slice(0, 1), ['repair_job'])
  assert.equal((await call('POST', `/api/ims/repairs/${id}/close`)).status, 409)
  assert.equal((await call('POST', `/api/ims/repairs/${id}/progress`, { status: 'with_vendor' })).status, 200)
  assert.equal((await call('POST', `/api/ims/repairs/${id}/progress`, { status: 'returned' })).status, 400)      // inspection result needed
  assert.equal((await call('POST', `/api/ims/repairs/${id}/progress`, { status: 'returned', qc_passed: false })).status, 200)
  assert.equal((await call('POST', `/api/ims/repairs/${id}/close`)).status, 422)
  assert.equal((await call('POST', `/api/ims/repairs/${id}/progress`, { status: 'with_vendor', note: 'redo' })).status, 200)
  assert.equal((await call('POST', `/api/ims/repairs/${id}/progress`, { status: 'returned', qc_passed: true, final_cost: 1500 })).status, 200)
  const c = await call('POST', `/api/ims/repairs/${id}/close`)
  assert.equal(c.status, 200); assert.equal(P('RP-PIECE').status, 'available')
  const d = await call('GET', `/api/ims/repairs/${id}`)
  assert.equal(d.body.events.length, 6); assert.equal(d.body.repair.final_cost, 1500)
})

test('repair of a customer piece (sold) goes back to sold when closed', async () => {
  fake.tables.inventory_pieces.push(piece({ jewelcode: 'CUST-1', status: 'sold', order_id: '7000' }))
  const j = await call('POST', '/api/ims/repairs', { jewelcode: 'CUST-1', reason: 'Polish', customer_name: 'Meera' })
  assert.equal(j.body.repair.source, 'customer'); assert.equal(j.body.repair.previous_status, 'sold')
  await call('POST', `/api/ims/repairs/${j.body.repair.id}/progress`, { status: 'returned', qc_passed: true })
  await call('POST', `/api/ims/repairs/${j.body.repair.id}/close`)
  assert.equal(P('CUST-1').status, 'sold')
})

// ---------------- 11. Stock counts ----------------
test('stock count: expected loaded, scans compared, duplicates flagged, supervisor approves adjustments', async () => {
  const c = await call('POST', '/api/ims/stock-counts', { location_id: 'KA-HSR' })
  assert.equal(c.status, 201, JSON.stringify(c.body)); const id = c.body.count.id
  assert.equal((await call('POST', '/api/ims/stock-counts', { location_id: 'KA-HSR' })).status, 409)    // one at a time per location
  const expected = c.body.expected
  assert.ok(expected >= 3)
  assert.equal((await call('POST', `/api/ims/stock-counts/${id}/scan`, { jewelcode: 'HSR-1' })).body.result, 'matched')
  assert.equal((await call('POST', `/api/ims/stock-counts/${id}/scan`, { jewelcode: 'HSR-1' })).body.result, 'duplicate')
  assert.equal((await call('POST', `/api/ims/stock-counts/${id}/scan`, { jewelcode: 'HSR-3' })).body.result, 'matched')
  const u = await call('POST', `/api/ims/stock-counts/${id}/scan`, { jewelcode: 'NEW-001' })   // in IMS at MH-HQ
  assert.equal(u.body.result, 'unexpected'); assert.match(u.body.message, /MH-HQ/)
  assert.equal((await call('POST', `/api/ims/stock-counts/${id}/scan`, { jewelcode: 'ZZZ-404' })).body.result, 'unknown')
  const live = (await call('GET', `/api/ims/stock-counts/${id}`)).body
  assert.equal(live.summary.duplicates, 1); assert.equal(live.summary.unexpected, 1); assert.equal(live.summary.unknown, 1)
  assert.equal((await call('POST', `/api/ims/stock-counts/${id}/approve`, {}, 'admin-key')).status, 409)   // submit first
  const s = await call('POST', `/api/ims/stock-counts/${id}/submit`)
  assert.equal(s.status, 200); assert.equal(s.body.summary.missing, expected - 2)
  assert.equal((await call('POST', `/api/ims/stock-counts/${id}/scan`, { jewelcode: 'HSR-2' })).status, 409)  // scanning closed
  assert.equal((await call('POST', `/api/ims/stock-counts/${id}/approve`, {})).status, 403)                 // supervisor only
  const a = await call('POST', `/api/ims/stock-counts/${id}/approve`, { decisions: { 'HSR-2': 'mark_missing', 'NEW-001': 'move_here' } }, 'admin-key')
  assert.equal(a.status, 200, JSON.stringify(a.body))
  assert.ok(a.body.marked_missing.includes('HSR-2')); assert.deepEqual(a.body.moved_here, ['NEW-001'])
  assert.equal(P('HSR-2').status, 'missing'); assert.equal(P('NEW-001').location_id, 'KA-HSR'); assert.equal(P('NEW-001').status, 'available')
  assert.equal(a.body.count.status, 'applied')
  const rep = await call('GET', `/api/ims/reports/stock-counts?id=${id}`)
  assert.ok(rep.body.rows.some(r => r.jewelcode === 'HSR-1' && r.scans === 2))
})

// ---------------- 12. Reports ----------------
test('reports: every report runs, CSV export works', async () => {
  const list = (await call('GET', '/api/ims/reports')).body.reports.map(r => r.name)
  for (const n of ['stock-by-location', 'stock-by-category', 'weights', 'ageing', 'movement', 'mto', 'missing-codes', 'returns', 'stock-counts', 'gati-reconciliation']) assert.ok(list.includes(n), n)
  for (const n of list.filter(n => n !== 'gati-reconciliation')) {
    const r = await call('GET', '/api/ims/reports/' + n)
    assert.equal(r.status, 200, n + ' ' + JSON.stringify(r.body)); assert.ok(Array.isArray(r.body.rows), n); assert.ok(r.body.columns.length, n)
  }
  const loc = (await call('GET', '/api/ims/reports/stock-by-location')).body
  assert.ok(loc.rows.find(r => r.location_id === 'KA-HSR').missing >= 1)
  const cat = (await call('GET', '/api/ims/reports/stock-by-category')).body
  assert.ok(cat.rows.find(r => r.category === 'Rings'))
  const age = (await call('GET', '/api/ims/reports/ageing')).body
  assert.equal(age.extra.rows[0].jewelcode, 'NEW-001')
  const mv = (await call('GET', '/api/ims/reports/movement')).body
  assert.ok(mv.rows.find(r => r.location_id === 'KA-HSR').transferred_in >= 2)
  assert.ok(mv.rows.find(r => r.location_id === 'MH-HQ').returned >= 3)
  assert.equal((await call('GET', '/api/ims/reports/missing-codes')).body.summary.missing, 1)
  const csv = await call('GET', '/api/ims/reports/weights?format=csv')
  assert.equal(csv.status, 200); assert.match(csv.body, /^"Location","Category","Pieces"/)
  assert.equal((await call('GET', '/api/ims/reports/nope')).status, 404)
  const d = (await call('GET', '/api/ims/dashboard')).body
  assert.equal(d.phase4.openCounts, 0); assert.ok(d.phase4.missingPieces >= 2)
})

test('Gati reconciliation: only in Gati, only in IMS and field differences', async () => {
  const r = await call('POST', '/api/ims/reports/gati-reconciliation', { rows: [
    { jewelcode: 'TR-A', gross_wt_grams: '9.999' },             // weight differs
    { gati_ref: 'G9#001', variant_sku: 'RG00048|PG|18|VVS' },     // matched by gati_ref, same SKU
    { jewelcode: 'GATI-ONLY-1', variant_sku: 'X|1' }] })
  assert.equal(r.status, 200)
  assert.equal(r.body.summary.matched, 2); assert.equal(r.body.only_in_gati[0].jewelcode, 'GATI-ONLY-1')
  assert.deepEqual(r.body.differences.map(d => d.field), ['gross_wt_grams'])
  assert.ok(r.body.only_in_ims.some(p => p.jewelcode === 'STRAY-1'))
})

test('KA-TEST testing mode: stock counts and returns at live locations are refused', async () => {
  const config = require('../src/config')
  config.testOnly = true
  try {
    const c = await call('POST', '/api/ims/stock-counts', { location_id: 'MH-HQ' })
    assert.equal(c.status, 403); assert.match(c.body.error, /KA-TEST testing mode/)
    const b = await call('POST', '/api/ims/buy-plans', { jewelcode: 'STRAY-1', customer_name: 'x', total_amount: 5 })
    assert.equal(b.status, 403)
    assert.equal(P('STRAY-1').status, 'available')
  } finally { config.testOnly = false }
})

// Pieces made by "Receive stock" are saved as <jewel code>-001, -002 ...: scanning the plain code must find them
test('transfer scan: a plain jewel code picks the next available received unit (021799 -> 021799-001)', async () => {
  fake.tables.inventory_pieces.push(piece({ jewelcode: '021799-001', location_id: 'MH-HQ', variant_sku: 'RG00021|Y|18|VVS', design_code: 'RG00021' }),
    piece({ jewelcode: '021799-002', location_id: 'MH-HQ', variant_sku: 'RG00021|Y|18|VVS', design_code: 'RG00021' }),
    piece({ jewelcode: '021799-003', location_id: 'MH-HQ', status: 'sold' }))
  const t = (await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR' })).body.transfer
  const a = await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: '021799' })
  assert.equal(a.status, 201, JSON.stringify(a.body)); assert.equal(a.body.piece.jewelcode, '021799-001')
  const b = await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: '021799' })
  assert.equal(b.body.piece.jewelcode, '021799-002')
  const c = await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: '021799' })
  assert.equal(c.status, 409); assert.match(c.body.error, /none is available at MH-HQ/)
  assert.equal(a.body.items.find(i => i.jewelcode === '021799-001').style_no, 'RG00021')
  const scan = await call('GET', '/api/ims/scan/021799')
  assert.equal(scan.status, 409); assert.match(scan.body.error, /Scan the full code/)
  const miss = await call('POST', `/api/ims/transfers/${t.id}/items`, { jewelcode: 'ZZ99999' })
  assert.equal(miss.status, 404); assert.match(miss.body.error, /not found/)
  // receiving at the destination with the plain code picks the unit on this transfer
  assert.equal((await call('POST', `/api/ims/transfers/${t.id}/dispatch`)).status, 200)
  const r1 = await call('POST', `/api/ims/transfers/${t.id}/receive`, { jewelcode: '021799' })
  assert.equal(r1.status, 200, JSON.stringify(r1.body)); assert.equal(r1.body.piece.jewelcode, '021799-001')
  const r2 = await call('POST', `/api/ims/transfers/${t.id}/receive`, { jewelcode: '021799' })
  assert.equal(r2.body.piece.jewelcode, '021799-002')
})

test('repair transfer: choose pieces when creating, repair details, weights sent, repair job on arrival', async () => {
  fake.tables.inventory_pieces.push(piece({ jewelcode: 'RPT-1', location_id: 'MH-HQ', design_code: 'RG00021', gross_wt_grams: 4.2, net_wt_grams: 3.9 }),
    piece({ jewelcode: 'RPT-2', location_id: 'MH-HQ', design_code: 'ER00006' }), piece({ jewelcode: 'RPT-3', location_id: 'MH-HQ', status: 'sold' }))
  const base = { from_location: 'MH-HQ', to_location: 'KA-HSR', reason: 'repair' }
  assert.equal((await call('POST', '/api/ims/transfers', base)).status, 400)                      // kind of repair is required
  assert.equal((await call('POST', '/api/ims/transfers', { ...base, repair_type: 'other' })).status, 400)   // "other" needs a description
  const r = await call('POST', '/api/ims/transfers', { ...base, repair_type: 'resize', repair_details: 'resize 13 to 15', repair_vendor: 'Karigar A',
    repair_expected_date: '2026-12-30', repair_estimated_cost: 800,
    pieces: [{ jewelcode: 'RPT-1', net_wt_out: 3.88, note: 'check prongs' }, 'RPT-2', 'RPT-3'] })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.deepEqual(r.body.added, ['RPT-1', 'RPT-2']); assert.equal(r.body.errors.length, 1); assert.equal(r.body.errors[0].jewelcode, 'RPT-3')
  const it1 = r.body.items.find(i => i.jewelcode === 'RPT-1')
  assert.equal(it1.net_wt_out, 3.88); assert.equal(it1.gross_wt_out, 4.2); assert.equal(it1.item_note, 'check prongs'); assert.equal(it1.style_no, 'RG00021')
  assert.equal(r.body.transfer.repair_type, 'resize'); assert.equal(r.body.transfer.repair_vendor, 'Karigar A')
  const ch = (await call('GET', `/api/ims/transfers/${r.body.transfer.id}/challan`)).body.challan
  assert.equal(ch.rows.find(x => x.jewelcode === 'RPT-1').net_wt_out, 3.88)
  assert.equal((await call('POST', `/api/ims/transfers/${r.body.transfer.id}/dispatch`)).status, 200)
  const rec = await call('POST', `/api/ims/transfers/${r.body.transfer.id}/receive`, { jewelcode: 'RPT-1' })
  assert.equal(rec.status, 200, JSON.stringify(rec.body)); assert.equal(rec.body.piece.status, 'repair')
  assert.ok(rec.body.repair, 'a repair job is opened on arrival')
  assert.match(rec.body.repair.reason, /Resize .* resize 13 to 15 .* check prongs/)
  assert.match(rec.body.repair.condition_in, /3.88 g net/); assert.equal(rec.body.repair.vendor, 'Karigar A')
  // a plain stock move creates no repair job
  const sm = await call('POST', '/api/ims/transfers', { from_location: 'MH-HQ', to_location: 'KA-HSR', pieces: ['STRAY-1'] })
  assert.equal(sm.status, 201); assert.deepEqual(sm.body.added, ['STRAY-1'])
})
