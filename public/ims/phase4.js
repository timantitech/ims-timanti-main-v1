'use strict'
/* Timanti IMS - Phase 4 screens: returns & exchanges, challans, buy plans, repairs, stock counts, reports.
   Loaded after app.js and uses its helpers (api, modal, drawer, fld, badge, scanInput, PAGES ...). */

const inr = v => v === null || v === undefined || v === '' ? '<span class="mut">-</span>' : '₹ ' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const sel = (name, pairs, cur) => `<select name="${name}">${pairs.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
const area = (label, name, ph, req) => `<label class="fld"><span>${esc(label)}</span><textarea name="${name}" rows="2" placeholder="${esc(ph || '')}" ${req ? 'required' : ''}></textarea></label>`
const tableHtml = (cols, rows, opts = {}) => `<div class="tw"><table><thead><tr>${cols.map(c => `<th class="${c.type === 'num' ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr ${opts.click ? `class="click" data-row="${esc(r[opts.click])}"` : ''}>${cols.map(c => `<td class="${c.type === 'num' ? 'num' : ''} ${/jewel|code|_no$/.test(c.key) ? 'mono' : ''}">${c.badge ? badge(r[c.key] || '-') : esc(r[c.key] ?? '')}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}">${empty('Nothing to show')}</td></tr>`}</tbody></table></div>`
const toCsv = (cols, rows) => [cols.map(c => csvCell(c.label)).join(','), ...rows.map(r => cols.map(c => csvCell(r[c.key])).join(','))].join('\n')
const reload = () => { closeLayer(); route() }
const tabsHtml = (id, tabs, on) => `<div class="tabs" id="${id}">${tabs.map(([v, l]) => `<button data-v="${v}" class="${v === on ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`
const wireTabs = (id, fn) => { $('#' + id).onclick = e => { const b = e.target.closest('button'); if (!b) return; document.querySelectorAll(`#${id} button`).forEach(x => x.classList.toggle('on', x === b)); fn(b.dataset.v) } }

/* ======================= Challan (printable delivery document) ======================= */
async function printChallan(id) {
  const r = await run(() => api('GET', `/transfers/${id}/challan`)); if (!r) return
  const c = r.challan, t = c.transfer, w = printWindow(); if (!w) return toast('Allow pop-ups to print the challan', 'bad')
  const n = (v, d = 3) => v == null || v === '' ? '' : Number(v).toFixed(d)
  w.document.write(`<title>Challan ${esc(c.challan_no || 'DRAFT')}</title><style>body{font:12px/1.45 system-ui,sans-serif;margin:24px;color:#14161c}h1{font-size:20px;margin:0}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border:1px solid #c9ccd5;padding:5px 7px;text-align:left}th{background:#f3f4f7}td.n,th.n{text-align:right}.hd{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;border-bottom:2px solid #fc7d27;padding-bottom:12px}.box{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:14px}.box div{border:1px solid #c9ccd5;border-radius:6px;padding:8px 10px}.mono{font-family:ui-monospace,monospace}.sig{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:48px}.sig div{border-top:1px solid #14161c;padding-top:6px}.draft{position:fixed;top:40%;left:0;right:0;text-align:center;font-size:90px;color:rgba(200,0,0,.08);transform:rotate(-18deg);pointer-events:none}.bad{color:#c2362c;font-weight:600}</style>
  ${c.draft ? '<div class="draft">DRAFT - NOT DISPATCHED</div>' : ''}
  <div class="hd"><div><img src="${location.origin}/ims/brand/logo-dark.png" style="height:46px"><div style="margin-top:6px;color:#4b5160">Stock transfer / delivery challan</div></div>
  <div style="text-align:right"><h1 class="mono">${esc(c.challan_no || 'DRAFT')}</h1><div>Date: ${esc(new Date(c.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }))}</div><div>Transfer: <span class="mono">${esc(t.transfer_no)}</span></div><div>Reason: ${esc(REASON_LABEL[t.reason] || 'Stock move')}${t.customer_name ? ' for ' + esc(t.customer_name) : ''}${t.order_ref ? ' · ' + esc(t.order_ref) : ''}</div></div></div>
  <div class="box"><div><b>From</b><br>${esc(c.from.location_id)} - ${esc(c.from.location_name || '')}<br>${esc(c.from.city || '')}</div><div><b>To</b><br>${esc(c.to.location_id)} - ${esc(c.to.location_name || '')}<br>${esc(c.to.city || '')}</div></div>
  <table><thead><tr><th>#</th><th>Jewel code</th><th>Style no</th><th>Item</th><th>SKU</th><th class="n">Gross g</th><th class="n">Net g</th><th class="n">Diamond ct</th><th>Certificate</th><th>Received</th></tr></thead><tbody>
  ${c.rows.map(x => `<tr><td>${x.line}</td><td class="mono"><b>${esc(x.jewelcode)}</b></td><td class="mono"><b>${esc(x.style_no || '')}</b></td><td>${esc(x.title || '')}${x.item_note ? `<br><i>Fix: ${esc(x.item_note)}</i>` : ''}</td><td class="mono">${esc(x.variant_sku || '')}</td><td class="n">${n(x.gross_wt_out ?? x.gross_wt_grams)}</td><td class="n">${n(x.net_wt_out ?? x.net_wt_grams)}</td><td class="n">${n(x.diamond_wt_out ?? x.diamond_wt_carats, 2)}</td><td>${esc(x.certificate_no || '')}</td><td>${x.condition === 'missing' ? '<span class="bad">MISSING</span>' : x.condition === 'damaged' ? `<span class="bad">DAMAGED</span> ${esc(x.condition_note || '')}` : x.item_status === 'received' ? 'OK' : ''}</td></tr>`).join('')}
  <tr><th colspan="5">Total: ${c.totals.pieces} piece(s)</th><th class="n">${n(c.totals.gross_wt_grams)}</th><th class="n">${n(c.totals.net_wt_grams)}</th><th class="n">${n(c.totals.diamond_wt_carats, 2)}</th><th colspan="2"></th></tr></tbody></table>
  ${t.reason === 'repair' ? `<div class="box" style="grid-template-columns:1fr"><div><b>Repair:</b> ${esc(({ resize: 'Resize / sizing', stone_loose: 'Stone loose', stone_replace: 'Stone missing / replace', polish: 'Polish / rhodium', solder: 'Broken / solder', clasp: 'Clasp / lock / screw', engraving: 'Engraving', recheck: 'Quality re-check', other: 'Other' })[t.repair_type] || 'not recorded')}${t.repair_details ? ' - ' + esc(t.repair_details) : ''}<br>Karigar / vendor: ${esc(t.repair_vendor || '-')} · Expected back: ${esc(t.repair_expected_date || '-')}${t.repair_estimated_cost != null ? ' · Estimated cost: ₹ ' + Number(t.repair_estimated_cost).toLocaleString('en-IN') : ''}<br><small>Weights are as sent. Check them when the pieces come back.</small></div></div>` : ''}
  ${t.notes ? `<p><b>Notes:</b> ${esc(t.notes)}</p>` : ''}${t.close_note ? `<p><b>Receipt note:</b> ${esc(t.close_note)}</p>` : ''}
  <div class="sig"><div>Dispatched by: ${esc(t.dispatched_by || '')}</div><div>Received by: ${esc(t.received_by || '')}</div></div>`)
  w.document.close(); setTimeout(() => w.print(), 400)
}

/* ======================= Returns & exchanges ======================= */
async function findOrderUi(prefill) {
  modal({ title: 'Find the original Shopify order', noFoot: true, wide: true, body: `<div class="row"><label class="fld" style="flex:1"><span>Order number or ID</span><input id="oq" value="${esc(prefill || '')}" placeholder="#1234 or 5512345678901"></label><button class="btn primary" id="ofind" style="align-self:flex-end;margin-bottom:14px">Find</button></div><div id="ores"></div>` })
  const go = () => run(async () => {
    const q = $('#oq').value.trim(); if (!q) return
    $('#ores').innerHTML = skel()
    const r = await api('GET', '/returns/order?q=' + encodeURIComponent(q))
    const imsByCode = new Map(r.pieces.map(p => [p.jewelcode, p]))
    $('#ores').innerHTML = `${r.shopify_error ? `<div class="alert warn"><span>Shopify: ${esc(r.shopify_error)}</span></div>` : ''}
      ${r.orders.map(o => `<div class="card pad" style="margin-bottom:10px"><b>${esc(o.name)}</b> <span class="mut">· ${esc(o.customer || '')} · ${esc(o.financial || '')} · ${esc(o.fulfillment || '')} · ${fdate(o.created_at)}</span>
        <div class="list" style="margin-top:8px">${o.lines.map(l => `<div><div class="t">${esc(l.title)}<div class="s mono">${esc(l.sku || '')} ${l.jewelcode ? '· ' + esc(l.jewelcode) : ''}</div></div>${l.jewelcode ? `${badge(imsByCode.get(l.jewelcode)?.status || 'not in IMS')} <button class="btn sm" data-ret="${esc(l.jewelcode)}" data-o="${esc(o.id)}" data-on="${esc(o.name)}">Return</button> <button class="btn sm" data-exc="${esc(l.jewelcode)}" data-o="${esc(o.id)}" data-on="${esc(o.name)}">Exchange</button>` : '<span class="mut sm">no jewel code on this line</span>'}</div>`).join('')}</div></div>`).join('')}
      ${r.pieces.length ? `<h3 style="font-size:13px;margin:10px 0 6px">Pieces IMS has on this order</h3><div class="list">${r.pieces.map(p => `<div><div class="t mono"><b>${esc(p.jewelcode)}</b><div class="s">${esc(p.variant_sku || '')}</div></div>${badge(p.status)} <button class="btn sm" data-ret="${esc(p.jewelcode)}" data-o="${esc(p.order_id)}">Return</button> <button class="btn sm" data-exc="${esc(p.jewelcode)}" data-o="${esc(p.order_id)}">Exchange</button></div>`).join('')}</div>` : ''}
      ${!r.orders.length && !r.pieces.length ? empty('No order found', 'Check the number, or scan the piece and its order is taken from IMS.') : ''}`
  })
  $('#ofind').onclick = go; $('#oq').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go() } }
  $('#ores').onclick = e => { const b = e.target.closest('button'); if (!b) return
    const o = { shopify_order_id: b.dataset.o, shopify_order_name: b.dataset.on || '' }
    if (b.dataset.ret) newReturn({ jewelcode: b.dataset.ret, ...o }); if (b.dataset.exc) newExchange({ jewelcode: b.dataset.exc, ...o }) }
  if (prefill) go()
}
function returnFields(o) {
  return fld('Jewel code (scan the returned piece)', 'jewelcode', { value: o.jewelcode || '', req: 1 }) + fld('Shopify order ID', 'shopify_order_id', { value: o.shopify_order_id || '', hint: 'Leave empty to use the order IMS has for this piece' }) +
    `<input type="hidden" name="shopify_order_name" value="${esc(o.shopify_order_name || '')}">` + fld('Received at', 'location_id', { options: locOpts(o.location_id) }) +
    area('Reason', 'reason', 'e.g. size too small, changed mind', 1) + (isAdmin() ? fld('Admin: continue even if the piece is not on this order (reason)', 'override_reason', { ph: 'only when IMS does not link the piece to the order' }) : '')
}
function newReturn(o = {}) {
  modal({ title: 'Receive a return', ok: 'Receive into QC', body: returnFields(o) + '<p class="hint">The piece is checked against the order, then set to returned_qc (not for sale) until it is inspected.</p>',
    onOk: v => api('POST', '/returns', v).then(r => { toast(`${r.return.return_no}: ${r.return.jewelcode} is waiting for QC`, 'ok'); closeLayer(); nav('returns'); setTimeout(() => openReturn(r.return.id), 300); return false }) })
}
function newExchange(o = {}) {
  modal({ title: 'Start an exchange', ok: 'Receive old piece', body: returnFields(o) + '<p class="hint">Step 1: the old piece is received into QC. Step 2: scan the replacement on the exchange.</p>',
    onOk: v => api('POST', '/exchanges', { ...v, old_jewelcode: v.jewelcode }).then(r => { toast(`${r.exchange.exchange_no} opened`, 'ok'); closeLayer(); nav('returns/exchanges'); setTimeout(() => openExchange(r.exchange.id), 300); return false }) })
}
async function openReturn(id) {
  drawer('Loading...', skel())
  const r = await api('GET', '/returns/' + id), x = r.return, open = ['qc_pending', 'on_hold'].includes(x.status)
  drawer(`<span class="mono">${esc(x.return_no)}</span> ${badge(x.status)} ${badge(x.kind)}`, `
    ${x.code_verified ? '' : `<div class="alert warn">${ic('alert')}<span>The piece was not linked to this order in IMS. Admin reason: ${esc(x.override_reason || '-')}</span></div>`}
    <dl class="kv"><dt>Piece</dt><dd><a href="#" data-piece="${esc(x.jewelcode)}" class="mono"><b>${esc(x.jewelcode)}</b></a> ${r.piece ? badge(r.piece.status) : ''}</dd><dt>Order</dt><dd>${esc(x.shopify_order_name || x.shopify_order_id || '-')}</dd>
    <dt>Reason</dt><dd>${esc(x.reason)}</dd><dt>Received at</dt><dd>${esc(x.received_at_location || '-')} · ${fdate(x.created_at)} by ${esc(x.created_by || '-')}</dd>
    <dt>QC</dt><dd>${x.qc_decision ? `${esc(x.qc_decision)} by ${esc(x.inspected_by)} · ${fdate(x.inspected_at)}<div class="mut">${esc(x.qc_notes || '')}</div>` : '<span class="mut">not inspected yet</span>'}</dd>
    <dt>Shopify refund</dt><dd>${x.refund_ref ? `${esc(x.refund_ref)} · ${inr(x.refund_amount)}` : '<span class="mut">not recorded</span>'}</dd></dl>
    ${r.exchange ? `<div class="alert info"><span>Part of exchange <b>${esc(r.exchange.exchange_no)}</b> (${esc(r.exchange.status.replace(/_/g, ' '))})</span><button class="btn sm" data-ex="${r.exchange.id}">Open</button></div>` : ''}
    ${open ? `<div class="card pad" style="margin-top:14px"><h3 style="font-size:14px;margin:0 0 10px">Inspect the piece</h3>
      <label class="fld"><span>Decision</span>${sel('decision', [['approve', 'Approve for resale (available)'], ['hold', 'Put on hold'], ['repair', 'Needs repair (open a repair job)']].filter(d => !(x.status === 'on_hold' && d[0] === 'hold')), 'approve')}</label>
      ${area('What did you find?', 'notes', 'needed for hold / repair')}${fld('Repair vendor (for repair)', 'vendor')}<button class="btn primary" id="qcGo">Save inspection</button></div>` : ''}
    ${x.kind === 'return' ? `<div class="card pad" style="margin-top:14px"><h3 style="font-size:14px;margin:0 0 10px">Record the Shopify refund</h3><p class="mut sm" style="margin:-4px 0 10px">Make the refund in Shopify, then record it here. A refund made in Shopify is also linked automatically by the refunds webhook.</p><div class="row">${fld('Refund reference', 'refund_ref', { value: x.refund_ref || '' })}${fld('Amount', 'amount', { type: 'number', value: x.refund_amount ?? '' })}</div><button class="btn" id="rfGo">Save refund</button></div>` : ''}`)
  const val = n => $(`#layer [name=${n}]`)?.value.trim()
  $('.drawer').onclick = e => { const pc = e.target.closest('[data-piece]'); if (pc) { e.preventDefault(); openPiece(pc.dataset.piece) } const ex = e.target.closest('[data-ex]'); if (ex) openExchange(ex.dataset.ex) }
  if ($('#qcGo')) $('#qcGo').onclick = () => run(async () => { const d = val('decision'); const y = await api('POST', `/returns/${id}/qc`, { decision: d, notes: val('notes'), vendor: val('vendor') || undefined })
    toast(d === 'approve' ? `${x.jewelcode} is back on sale` : d === 'hold' ? 'Put on hold' : `Repair job ${y.repair.repair_no} opened`, 'ok'); openReturn(id); if (cur === 'returns') PAGES.returns.render(S.retTab) })
  if ($('#rfGo')) $('#rfGo').onclick = () => run(async () => { await api('POST', `/returns/${id}/refund`, { refund_ref: val('refund_ref'), amount: val('amount') || null }); toast('Refund recorded', 'ok'); openReturn(id) })
}
async function openExchange(id) {
  drawer('Loading...', skel())
  const r = await api('GET', '/exchanges/' + id), x = r.exchange, open = ['open', 'replacement_allocated'].includes(x.status)
  const diff = Number(x.difference)
  drawer(`<span class="mono">${esc(x.exchange_no)}</span> ${badge(x.status)}`, `
    <dl class="kv"><dt>Order</dt><dd>${esc(x.shopify_order_name || x.shopify_order_id || '-')}</dd>
    <dt>Old piece</dt><dd><a href="#" data-piece="${esc(x.old_jewelcode)}" class="mono"><b>${esc(x.old_jewelcode)}</b></a> ${r.old_piece ? badge(r.old_piece.status) : ''} ${r.return ? `<a href="#" data-ret="${r.return.id}">QC: ${esc(r.return.status.replace(/_/g, ' '))}</a>` : ''}</dd>
    <dt>Replacement</dt><dd>${x.new_jewelcode ? `<a href="#" data-piece="${esc(x.new_jewelcode)}" class="mono"><b>${esc(x.new_jewelcode)}</b></a> ${r.new_piece ? badge(r.new_piece.status) : ''}` : '<span class="mut">not scanned yet</span>'}</dd>
    ${x.shopify_ref ? `<dt>Shopify record</dt><dd>${esc(x.shopify_ref)}</dd>` : ''}</dl>
    ${x.new_jewelcode ? `<div class="kv2"><div><small>Old piece value</small><b>${inr(x.old_value)}</b></div><div><small>Credit after ${Number(x.deduction_pct || 0)}% deduction</small><b>${inr(x.credit_value)}</b></div><div><small>Replacement value</small><b>${inr(x.new_value)}</b></div>
      <div><small>${diff > 0 ? 'Customer pays' : diff < 0 ? 'Refund to customer' : 'Difference'}</small><b style="color:${diff > 0 ? 'var(--bad)' : diff < 0 ? 'var(--ok)' : 'inherit'}">${inr(Math.abs(diff))}</b></div></div>` : ''}
    ${open ? `<div class="card pad" style="margin-top:12px"><h3 style="font-size:14px;margin:0 0 10px">${x.new_jewelcode ? 'Change the replacement' : 'Scan the replacement piece'}</h3><div class="row">${fld('Replacement jewel code', 'rep')}${fld('Value (optional)', 'nv', { type: 'number', hint: 'Default: the piece price in IMS' })}</div><button class="btn primary" id="repGo">Allocate replacement</button></div>` : ''}
    ${x.status === 'replacement_allocated' ? `<div class="card pad" style="margin-top:12px"><h3 style="font-size:14px;margin:0 0 10px">Settle in Shopify, then hand over</h3><p class="mut sm" style="margin:-4px 0 10px">Update the Shopify order (order edit, a draft order for the amount due, or a refund), then enter its reference. The replacement is marked sold.</p>${fld('Shopify order edit / draft / refund reference', 'sref', { req: diff !== 0 })}<button class="btn gold" id="doneGo">Complete exchange</button></div>` : ''}
    ${open ? '<button class="btn danger sm" id="exCancel" style="margin-top:14px">Cancel exchange</button>' : ''}`)
  const val = n => $(`#layer [name=${n}]`)?.value.trim()
  $('.drawer').onclick = e => { const pc = e.target.closest('[data-piece]'); if (pc) { e.preventDefault(); openPiece(pc.dataset.piece) } const rt = e.target.closest('[data-ret]'); if (rt) { e.preventDefault(); openReturn(rt.dataset.ret) } }
  if ($('#repGo')) $('#repGo').onclick = () => run(async () => { const y = await api('POST', `/exchanges/${id}/replacement`, { jewelcode: val('rep'), new_value: val('nv') || undefined }); toast(`${y.exchange.new_jewelcode} allocated`, 'ok'); openExchange(id) })
  if ($('#doneGo')) $('#doneGo').onclick = () => run(async () => { await api('POST', `/exchanges/${id}/complete`, { shopify_ref: val('sref') }); toast('Exchange completed', 'ok'); openExchange(id) })
  if ($('#exCancel')) $('#exCancel').onclick = () => confirmBox('Cancel this exchange?', 'The replacement goes back on sale. The old piece stays in QC.', 'Cancel exchange', () => api('POST', `/exchanges/${id}/cancel`).then(() => { toast('Exchange cancelled', 'ok'); reload() }), true)
}

PAGES.returns = { title: 'Returns & exchanges', sub: 'Scan returned jewellery, inspect it, and keep old and replacement pieces traceable', async render(arg) {
  const tab = S.retTab = arg === 'exchanges' ? 'exchanges' : arg || S.retTab || 'open'
  const [r, x] = await Promise.all([api('GET', '/returns' + (tab === 'open' ? '?open=1' : '')), api('GET', '/exchanges' + (tab === 'open' ? '?open=1' : ''))])
  if (cur !== 'returns') return
  setView(`<div class="row" style="margin-bottom:16px"><button class="btn primary" id="nr">${ic('undo')} New return</button><button class="btn" id="nx">New exchange</button><button class="btn" id="fo">${ic('search')} Find order</button></div>
  <div class="card">${tabsHtml('rtabs', [['open', 'Open'], ['all', 'All returns'], ['exchanges', 'Exchanges']], tab)}
  ${tab !== 'exchanges' ? `<div class="tw"><table><thead><tr><th>Return</th><th>Piece</th><th>Order</th><th>Reason</th><th>QC</th><th>Refund</th><th>Received</th></tr></thead><tbody>${r.returns.map(t => `<tr class="click" data-r="${t.id}"><td class="mono"><b>${esc(t.return_no)}</b> ${t.kind === 'exchange' ? badge('exchange') : ''}</td><td class="mono">${esc(t.jewelcode)}</td><td>${esc(t.shopify_order_name || t.shopify_order_id || '')}</td><td>${esc(t.reason)}</td><td>${badge(t.status)}</td><td>${t.refund_ref ? inr(t.refund_amount) : t.kind === 'return' ? '<span class="mut">-</span>' : ''}</td><td class="mut">${ago(t.created_at)}</td></tr>`).join('') || `<tr><td colspan="7">${empty('No returns', 'Use New return or Find order to receive a returned piece.')}</td></tr>`}</tbody></table></div>`
  : `<div class="tw"><table><thead><tr><th>Exchange</th><th>Order</th><th>Old piece</th><th>Replacement</th><th class="num">Difference</th><th>Status</th></tr></thead><tbody>${x.exchanges.map(e => `<tr class="click" data-x="${e.id}"><td class="mono"><b>${esc(e.exchange_no)}</b></td><td>${esc(e.shopify_order_name || e.shopify_order_id || '')}</td><td class="mono">${esc(e.old_jewelcode)}</td><td class="mono">${esc(e.new_jewelcode || '-')}</td><td class="num">${e.difference == null ? '-' : inr(e.difference)}</td><td>${badge(e.status)}</td></tr>`).join('') || `<tr><td colspan="6">${empty('No exchanges')}</td></tr>`}</tbody></table></div>`}</div>`)
  wireTabs('rtabs', v => nav('returns/' + v))
  $('#nr').onclick = () => newReturn(); $('#nx').onclick = () => newExchange(); $('#fo').onclick = () => findOrderUi()
  $('#view').querySelector('.card').onclick = e => { const tr = e.target.closest('tr[data-r],tr[data-x]'); if (!tr) return; tr.dataset.r ? openReturn(tr.dataset.r) : openExchange(tr.dataset.x) }
} }

/* ======================= Repairs ======================= */
function newRepair(p = {}) {
  modal({ title: 'Open a repair job', ok: 'Open repair job', body: fld('Jewel code (scan the piece)', 'jewelcode', { value: p.jewelcode || '', req: 1 }) + area('Repair reason', 'reason', 'e.g. stone loose, resize to 14', 1) + area('Condition when received', 'condition_in', 'scratches, missing stones, weight ...') +
    `<div class="row">${fld('Vendor / karigar', 'vendor')}${fld('Expected back', 'expected_date', { type: 'date' })}${fld('Estimated cost', 'estimated_cost', { type: 'number' })}</div>` + (p.status === 'sold' ? fld('Customer name', 'customer_name') : ''),
    onOk: v => api('POST', '/repairs', v).then(r => { toast(`${r.repair.repair_no} opened`, 'ok'); closeLayer(); nav('repairs'); setTimeout(() => openRepairJob(r.repair.id), 300); return false }) })
}
async function openRepairJob(id) {
  drawer('Loading...', skel())
  const r = await api('GET', '/repairs/' + id), j = r.repair
  drawer(`<span class="mono">${esc(j.repair_no)}</span> ${badge(j.status)}`, `
    <dl class="kv"><dt>Piece</dt><dd><a href="#" data-piece="${esc(j.jewelcode)}" class="mono"><b>${esc(j.jewelcode)}</b></a> ${r.piece ? badge(r.piece.status) : ''}</dd><dt>Source</dt><dd>${esc(j.source)}${j.customer_name ? ' · ' + esc(j.customer_name) : ''}${j.shopify_order_id ? ' · order ' + esc(j.shopify_order_id) : ''}</dd>
    <dt>Reason</dt><dd>${esc(j.reason)}</dd><dt>Condition in</dt><dd>${esc(j.condition_in || '-')}</dd><dt>Vendor</dt><dd>${esc(j.vendor || '-')}${j.expected_date ? ' · expected ' + esc(j.expected_date) : ''}</dd>
    <dt>Cost</dt><dd>${inr(j.final_cost ?? j.estimated_cost)}${j.final_cost == null && j.estimated_cost != null ? ' (estimate)' : ''}</dd><dt>Condition out</dt><dd>${esc(j.condition_out || '-')}${j.qc_passed === true ? ' ' + badge('approved') : j.qc_passed === false ? ' ' + badge('failed') : ''}</dd>
    <dt>After closing</dt><dd>${['sold', 'hold'].includes(j.previous_status) ? `goes back to <b>${esc(j.previous_status)}</b>` : 'becomes <b>available</b>'}</dd></dl>
    <div class="row" style="margin:14px 0">${j.status === 'open' || j.status === 'returned' && !j.qc_passed ? `<button class="btn" id="rpVendor">${j.status === 'returned' ? 'Send back to vendor' : 'Sent to vendor'}</button>` : ''}
    ${['open', 'with_vendor'].includes(j.status) ? '<button class="btn primary" id="rpBack">Received back &amp; inspected</button>' : ''}${j.status === 'returned' && j.qc_passed ? '<button class="btn gold" id="rpClose">Close repair job</button>' : ''}${j.status === 'open' ? '<button class="btn danger" id="rpCancel">Cancel</button>' : ''}</div>
    <h3 style="font-size:14px;margin:18px 0 8px">Progress</h3><div class="tl">${r.events.map(e => `<div><b>${esc(String(e.status).replace(/_/g, ' '))}</b> <span class="mut">${esc(e.note || '')}</span><div class="mut sm">${esc(e.actor || '')} · ${fdate(e.created_at)}</div></div>`).join('')}</div>`)
  $('.drawer').onclick = e => { const pc = e.target.closest('[data-piece]'); if (pc) { e.preventDefault(); openPiece(pc.dataset.piece) } }
  const after = msg => () => { toast(msg, 'ok'); openRepairJob(id); if (cur === 'repairs') PAGES.repairs.render() }
  if ($('#rpVendor')) $('#rpVendor').onclick = () => modal({ title: 'Sent to vendor', ok: 'Save', body: fld('Vendor / karigar', 'vendor', { value: j.vendor || '' }) + fld('Expected back', 'expected_date', { type: 'date' }) + area('Note', 'note'),
    onOk: v => api('POST', `/repairs/${id}/progress`, { status: 'with_vendor', ...v }).then(after('Marked with vendor')).then(() => false) })
  if ($('#rpBack')) $('#rpBack').onclick = () => modal({ title: 'Received back - inspect the piece', ok: 'Save inspection', body: `<label class="fld"><span>Inspection</span>${sel('qc', [['true', 'Passed - repair done well'], ['false', 'Failed - needs more work']], 'true')}</label>` + area('Condition now', 'condition_out', 'what you checked: stones, finish, weight') + fld('Final cost', 'final_cost', { type: 'number' }),
    onOk: v => api('POST', `/repairs/${id}/progress`, { status: 'returned', qc_passed: v.qc === 'true', condition_out: v.condition_out, final_cost: v.final_cost || null }).then(after('Inspection saved')).then(() => false) })
  if ($('#rpClose')) $('#rpClose').onclick = () => confirmBox('Close this repair job?', 'The piece leaves repair with the same jewel code.', 'Close job', () => api('POST', `/repairs/${id}/close`).then(after('Repair job closed')).then(() => false))
  if ($('#rpCancel')) $('#rpCancel').onclick = () => confirmBox('Cancel this repair job?', 'The piece goes back to its previous status.', 'Cancel job', () => api('POST', `/repairs/${id}/cancel`).then(after('Cancelled')).then(() => false), true)
}
PAGES.repairs = { title: 'Repairs', sub: 'Repair jobs from scan to inspection, without losing the jewel code', async render() {
  const tab = S.rpTab || 'open'
  const r = await api('GET', '/repairs' + (tab === 'open' ? '?open=1' : '')); if (cur !== 'repairs') return
  setView(`<div class="row" style="margin-bottom:16px"><button class="btn primary" id="nrp">${ic('tool')} New repair job</button></div><div class="card">${tabsHtml('rptabs', [['open', 'Open'], ['all', 'All']], tab)}
  <div class="tw"><table><thead><tr><th>Job</th><th>Piece</th><th>Reason</th><th>Vendor</th><th>Status</th><th>Expected</th><th>Opened</th></tr></thead><tbody>${r.repairs.map(j => `<tr class="click" data-j="${j.id}"><td class="mono"><b>${esc(j.repair_no)}</b><div class="mut sm">${esc(j.source)}${j.customer_name ? ' · ' + esc(j.customer_name) : ''}</div></td><td class="mono">${esc(j.jewelcode)}</td><td>${esc(j.reason)}</td><td>${esc(j.vendor || '-')}</td><td>${badge(j.status)}${j.status === 'returned' ? ` ${badge(j.qc_passed ? 'approved' : 'failed')}` : ''}</td><td class="mut">${esc(j.expected_date || '')}</td><td class="mut">${ago(j.created_at)}</td></tr>`).join('') || `<tr><td colspan="7">${empty('No repair jobs', 'Scan a piece and choose Repair job, or use New repair job.')}</td></tr>`}</tbody></table></div></div>`)
  wireTabs('rptabs', v => { S.rpTab = v; route() })
  $('#nrp').onclick = () => newRepair()
  $('tbody').onclick = e => { const tr = e.target.closest('tr[data-j]'); if (tr) openRepairJob(tr.dataset.j) }
} }

/* ======================= Buy plans ======================= */
function newPlan(p = {}) {
  modal({ title: 'New buy plan', ok: 'Lock piece', body: fld('Jewel code (scan the piece)', 'jewelcode', { value: p.jewelcode || '', req: 1 }) + `<div class="row">${fld('Customer name', 'customer_name', { req: 1, value: p.held_for || '' })}${fld('Phone', 'customer_phone')}</div>` +
    `<div class="row">${fld('Total amount', 'total_amount', { type: 'number', req: 1, value: p.variant_price || '' })}${fld('Instalments', 'instalments', { type: 'number', ph: 'e.g. 6' })}${fld('Final due date', 'due_date', { type: 'date' })}</div>` +
    `<div class="row">${fld('First payment (optional)', 'first', { type: 'number' })}${fld('Method', 'method', { options: '<option>cash</option><option>upi</option><option>card</option><option>bank</option>' })}${fld('Reference', 'reference')}</div>` + area('Notes', 'notes') +
    '<p class="hint">The piece is locked: nobody can sell, reserve or move it until the plan is completed or an admin releases it.</p>',
    onOk: v => api('POST', '/buy-plans', { ...v, first_payment: v.first ? { amount: v.first, method: v.method, reference: v.reference } : undefined }).then(r => { toast(`${r.plan.plan_no}: ${r.plan.jewelcode} locked for ${r.plan.customer_name}`, 'ok'); closeLayer(); nav('plans'); setTimeout(() => openPlan(r.plan.id), 300); return false }) })
}
async function openPlan(id) {
  drawer('Loading...', skel())
  const r = await api('GET', '/buy-plans/' + id), b = r.plan, act = b.status === 'active'
  drawer(`<span class="mono">${esc(b.plan_no)}</span> ${badge(b.status)} ${b.overdue ? badge('overdue') : ''}`, `
    <dl class="kv"><dt>Customer</dt><dd><b>${esc(b.customer_name)}</b> ${esc(b.customer_phone || '')}</dd><dt>Piece</dt><dd><a href="#" data-piece="${esc(b.jewelcode)}" class="mono"><b>${esc(b.jewelcode)}</b></a> ${r.piece ? badge(r.piece.status) : ''}</dd>
    <dt>Plan</dt><dd>${b.instalments ? `${b.instalments} × ${inr(b.instalment_amount)}` : 'flexible'}${b.due_date ? ' · due ' + esc(b.due_date) : ''} · started ${esc(b.start_date || '')}</dd>${b.notes ? `<dt>Notes</dt><dd>${esc(b.notes)}</dd>` : ''}</dl>
    <div class="kv2"><div><small>Total</small><b>${inr(b.total_amount)}</b></div><div><small>Paid</small><b>${inr(b.paid_amount)}</b></div><div><small>Balance</small><b>${inr(b.balance)}</b></div><div><small>Progress</small><b>${b.percent_paid}%</b><div class="prog"><i style="width:${b.percent_paid}%"></i></div></div></div>
    ${act ? `<div class="card pad"><h3 style="font-size:14px;margin:0 0 10px">Record a payment</h3><div class="row">${fld('Amount', 'amount', { type: 'number', value: b.instalment_amount && b.instalment_amount <= b.balance ? b.instalment_amount : b.balance })}${fld('Method', 'method', { options: '<option>cash</option><option>upi</option><option>card</option><option>bank</option>' })}${fld('Reference', 'reference')}</div><button class="btn primary" id="payGo">Save payment</button></div>
      <div class="row" style="margin:14px 0"><button class="btn gold" id="bpDone">${b.balance > 0 ? 'Complete early (admin)' : 'Complete plan'}</button>${isAdmin() ? '<button class="btn danger" id="bpRel">Release lock</button>' : ''}</div>` : ''}
    ${b.status === 'completed' ? `<div class="alert ok"><span>Completed. The piece is on hold for ${esc(b.customer_name)}: open it and choose <b>Sell (draft order)</b> to invoice it.</span></div>` : ''}
    <h3 style="font-size:14px;margin:18px 0 8px">Payments</h3><div class="tw"><table><thead><tr><th>Date</th><th class="num">Amount</th><th>Method</th><th>Reference</th><th>By</th></tr></thead><tbody>${r.payments.map(x => `<tr><td>${fdate(x.paid_at)}</td><td class="num">${inr(x.amount)}</td><td>${esc(x.method || '')}</td><td>${esc(x.reference || '')}</td><td class="mut">${esc(x.recorded_by || '')}</td></tr>`).join('') || `<tr><td colspan="5" class="mut">No payments yet</td></tr>`}</tbody></table></div>`)
  const val = n => $(`#layer [name=${n}]`)?.value.trim()
  const after = msg => () => { toast(msg, 'ok'); openPlan(id); if (cur === 'plans') PAGES.plans.render() }
  $('.drawer').onclick = e => { const pc = e.target.closest('[data-piece]'); if (pc) { e.preventDefault(); openPiece(pc.dataset.piece) } }
  if ($('#payGo')) $('#payGo').onclick = () => run(() => api('POST', `/buy-plans/${id}/payments`, { amount: val('amount'), method: val('method'), reference: val('reference') }).then(after('Payment recorded')))
  if ($('#bpDone')) $('#bpDone').onclick = () => modal({ title: 'Complete buy plan', ok: 'Complete', body: `<p class="mut" style="margin-bottom:12px">The lock ends and the piece goes <b>on hold for ${esc(b.customer_name)}</b>, ready to invoice with a draft order.</p>` + (b.balance > 0 ? fld(`Reason for completing with ${b.balance} unpaid (admin)`, 'reason', { req: 1 }) : ''),
    onOk: v => api('POST', `/buy-plans/${id}/complete`, v).then(after('Plan completed')).then(() => false) })
  if ($('#bpRel')) $('#bpRel').onclick = () => modal({ title: 'Release the lock', ok: 'Release lock', danger: true, body: `<p class="mut" style="margin-bottom:12px">The piece goes back on sale. ${inr(b.paid_amount)} has been paid: settle it with the customer outside IMS.</p>` + fld('Reason', 'reason', { req: 1 }),
    onOk: v => api('POST', `/buy-plans/${id}/release`, v).then(after('Lock released')).then(() => false) })
}
PAGES.plans = { title: 'Buy plans', sub: 'Lock a piece for a customer while they pay in instalments', async render() {
  const tab = S.bpTab || 'active'
  const r = await api('GET', '/buy-plans' + (tab === 'all' ? '' : '?status=' + tab)); if (cur !== 'plans') return
  setView(`<div class="row" style="margin-bottom:16px"><button class="btn primary" id="nbp">${ic('wallet')} New buy plan</button></div><div class="card">${tabsHtml('bptabs', [['active', 'Active'], ['completed', 'Completed'], ['released', 'Released'], ['all', 'All']], tab)}
  <div class="tw"><table><thead><tr><th>Plan</th><th>Customer</th><th>Piece</th><th class="num">Total</th><th class="num">Balance</th><th>Paid</th><th>Last payment</th><th>Status</th></tr></thead><tbody>${r.plans.map(b => `<tr class="click" data-b="${b.id}"><td class="mono"><b>${esc(b.plan_no)}</b></td><td>${esc(b.customer_name)}<div class="mut sm">${esc(b.customer_phone || '')}</div></td><td class="mono">${esc(b.jewelcode)}</td><td class="num">${inr(b.total_amount)}</td><td class="num">${inr(b.balance)}</td><td><div class="prog"><i style="width:${b.percent_paid}%"></i></div><span class="mut sm">${b.percent_paid}%</span></td><td class="mut">${b.last_payment_at ? ago(b.last_payment_at) : 'none'}</td><td>${badge(b.status)} ${b.overdue ? badge('overdue') : ''}</td></tr>`).join('') || `<tr><td colspan="8">${empty('No buy plans', 'Scan a piece and choose Buy plan, or use New buy plan.')}</td></tr>`}</tbody></table></div></div>`)
  wireTabs('bptabs', v => { S.bpTab = v; route() })
  $('#nbp').onclick = () => newPlan()
  $('tbody').onclick = e => { const tr = e.target.closest('tr[data-b]'); if (tr) openPlan(tr.dataset.b) }
} }

/* ======================= Stock counts ======================= */
PAGES.counts = { title: 'Stock counts', sub: 'Count a location, compare with IMS, approve and apply the differences', async render(id) {
  if (id) return countDetail(id)
  S.scLast = null; S.scFilter = null
  const r = await api('GET', '/stock-counts'); if (cur !== 'counts') return
  setView(`<div class="card"><div class="card-h"><h2>Count sessions</h2><button class="btn primary" id="nc">${ic('plus')} Start a count</button></div><div class="tw"><table><thead><tr><th>Count</th><th>Location</th><th>Status</th><th class="num">Expected</th><th class="num">Matched</th><th class="num">Missing</th><th class="num">Unexpected</th><th>Started</th></tr></thead><tbody>
  ${r.counts.map(c => `<tr class="click" data-c="${c.id}"><td class="mono"><b>${esc(c.count_no)}</b></td><td>${esc(c.location_id)}</td><td>${badge(c.status)}</td><td class="num">${c.expected_total ?? ''}</td><td class="num">${c.status === 'open' ? '' : c.matched ?? ''}</td><td class="num">${c.status === 'open' ? '' : c.missing ?? ''}</td><td class="num">${c.status === 'open' ? '' : c.unexpected ?? ''}</td><td class="mut">${fdate(c.created_at)} · ${esc(c.created_by || '')}</td></tr>`).join('') || `<tr><td colspan="8">${empty('No stock counts yet', 'Start one to compare the shelf with IMS.')}</td></tr>`}</tbody></table></div></div>`)
  $('#nc').onclick = () => modal({ title: 'Start a stock count', ok: 'Start count', body: fld('Location', 'location_id', { options: locOpts() }) + area('Notes', 'notes', 'e.g. monthly count, showroom only') + '<p class="hint">IMS loads every piece it expects on the shelf there (available, reserved, allocated, hold, repair, returned, locked). Then scan everything you find.</p>',
    onOk: v => api('POST', '/stock-counts', v).then(x => { toast(`${x.count.count_no}: ${x.expected} pieces expected`, 'ok'); closeLayer(); nav('counts/' + x.count.id); return false }) })
  $('tbody').onclick = e => { const tr = e.target.closest('tr[data-c]'); if (tr) nav('counts/' + tr.dataset.c) }
} }
async function countDetail(id) {
  const r = await api('GET', '/stock-counts/' + id), c = r.count, s = r.summary, open = c.status === 'open', review = c.status === 'submitted'
  const f = S.scFilter || (open ? 'all' : 'issues')
  const show = r.items.filter(i => f === 'all' || (f === 'issues' ? ['missing', 'unexpected', 'unknown'].includes(i.result) || i.duplicate : f === 'duplicate' ? i.duplicate : i.result === f))
  const sc = scanInput(`Scan every piece at ${c.location_id}`, code => api('POST', `/stock-counts/${id}/scan`, { jewelcode: code }).then(x => {
    const box = $('#scanRes'); if (box) { box.className = 'scanres ' + x.result; box.innerHTML = `<span class="mono">${esc(x.item.jewelcode)}</span>: ${esc(x.message)}` }
    S.scLast = x; countDetail(id) }).catch(e => toast(e.message, 'bad')))
  const DEC = [['mark_missing', 'Mark missing'], ['move_here', `Move to ${c.location_id}`], ['ignore', 'Ignore']]
  setView(`<p style="margin-bottom:12px"><a href="#counts" style="color:var(--ink2);text-decoration:none">&larr; All counts</a></p>
  <div class="card pad"><div class="row" style="align-items:center"><div><h2 style="font-size:18px" class="mono">${esc(c.count_no)}</h2><div class="mut">${esc(c.location_id)} · started ${fdate(c.created_at)} by ${esc(c.created_by || '-')}${c.notes ? ' · ' + esc(c.notes) : ''}</div></div><span class="sp"></span>${badge(c.status)}
  ${open ? '<button class="btn danger" id="scCancel">Cancel</button><button class="btn primary" id="scSubmit">Finish &amp; compare</button>' : ''}${review && isAdmin() ? '<button class="btn gold" id="scApprove">Approve &amp; apply</button>' : ''}${c.status === 'applied' && isAdmin() ? '<button class="btn" id="scRec">Check against Shopify</button>' : ''}</div></div>
  <div class="grid g5" style="margin-top:16px">${kpi('Expected', s.expected)}${kpi('Matched', s.matched, s.progress + '% of expected')}${kpi('Missing', s.missing, open ? 'not scanned yet' : 'not found', !open && s.missing ? 'bad' : '')}${kpi('Unexpected', s.unexpected + s.unknown, s.unknown ? s.unknown + ' not in IMS' : '', s.unexpected + s.unknown ? 'bad' : '')}${kpi('Duplicate scans', s.duplicates, 'scanned more than once', s.duplicates ? 'bad' : '')}</div>
  ${open ? `<div class="card pad" style="margin-top:16px">${sc.html}<div id="scanRes" class="${S.scLast ? 'scanres ' + S.scLast.result : ''}">${S.scLast ? `<span class="mono">${esc(S.scLast.item.jewelcode)}</span>: ${esc(S.scLast.message)}` : ''}</div></div>` : ''}
  ${review ? `<div class="alert ${isAdmin() ? 'warn' : 'info'}" style="margin-top:16px">${ic('alert')}<span>${isAdmin() ? 'Choose what to do with each difference below, then Approve &amp; apply.' : 'Waiting for a supervisor (admin) to approve the differences.'}</span></div>` : ''}
  <div class="card" style="margin-top:16px">${tabsHtml('scf', [['issues', 'Differences'], ['all', 'All'], ['matched', 'Matched'], ['missing', 'Missing'], ['unexpected', 'Unexpected'], ['duplicate', 'Duplicates']], f)}
  <div class="tw"><table><thead><tr><th>Jewel code</th><th>Result</th><th class="num">Scans</th><th>IMS status</th><th>IMS location</th>${review ? '<th>Decision</th>' : c.status === 'applied' ? '<th>Applied</th>' : '<th></th>'}</tr></thead><tbody>
  ${show.slice(0, 500).map(i => `<tr><td class="mono"><a href="#" data-piece="${esc(i.jewelcode)}"><b>${esc(i.jewelcode)}</b></a></td><td>${i.result ? badge(i.result) : '<span class="mut">not scanned</span>'} ${i.duplicate ? badge('duplicate') : ''}</td><td class="num">${i.scan_count}</td><td>${esc(i.expected_status || i.found_status || '')}</td><td>${esc(i.expected ? c.location_id : i.found_location || '')}</td>
    <td>${review && ['missing', 'unexpected', 'unknown'].includes(i.result) && isAdmin() ? `<select data-dec="${esc(i.jewelcode)}">${DEC.filter(d => d[0] === 'ignore' || (i.result === 'missing' ? d[0] === 'mark_missing' : i.result === 'unexpected' && d[0] === 'move_here')).map(d => `<option value="${d[0]}" ${d[0] === i.decision ? 'selected' : ''}>${esc(d[1])}</option>`).join('')}</select>` : review ? esc(i.decision || '') : c.status === 'applied' ? (i.applied ? esc(i.decision) : '') : open && i.scan_count ? `<button class="btn sm ghost" data-undo="${esc(i.jewelcode)}">Undo scan</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="6">${empty(f === 'issues' ? 'No differences' : 'Nothing here')}</td></tr>`}</tbody></table></div>${show.length > 500 ? `<div class="tfoot">Showing 500 of ${show.length}</div>` : ''}</div>`)
  if (open) sc.wire()
  wireTabs('scf', v => { S.scFilter = v; countDetail(id) })
  $('#view').onclick = e => { const pc = e.target.closest('[data-piece]'); if (pc) { e.preventDefault(); openPiece(pc.dataset.piece) }
    const u = e.target.closest('[data-undo]'); if (u) run(async () => { await api('DELETE', `/stock-counts/${id}/scan/${encodeURIComponent(u.dataset.undo)}`); S.scLast = null; countDetail(id) }, 'Scan removed') }
  if (open) { $('#scSubmit').onclick = () => confirmBox('Finish this count?', `${s.expected - s.matched} expected piece(s) were not scanned and will be listed as missing. Scanning closes.`, 'Finish & compare', () => api('POST', `/stock-counts/${id}/submit`).then(() => { S.scFilter = 'issues'; S.scLast = null; reload() }))
    $('#scCancel').onclick = () => confirmBox('Cancel this count?', 'Nothing is changed in IMS.', 'Cancel count', () => api('POST', `/stock-counts/${id}/cancel`).then(() => nav('counts')), true) }
  if ($('#scApprove')) $('#scApprove').onclick = () => { const decisions = {}; document.querySelectorAll('[data-dec]').forEach(x => decisions[x.dataset.dec] = x.value)
    const n = Object.values(decisions).filter(v => v !== 'ignore').length
    confirmBox('Approve and apply?', `${n} adjustment(s) will be made in IMS (missing pieces are marked missing, found pieces are moved to ${c.location_id}). Shopify stock follows through the sync queue.`, 'Approve & apply',
      () => api('POST', `/stock-counts/${id}/approve`, { decisions }).then(x => { toast(`${x.marked_missing.length} marked missing, ${x.moved_here.length} moved here${x.errors.length ? `, ${x.errors.length} not changed` : ''}`, x.errors.length ? 'bad' : 'ok'); if (x.errors.length) setTimeout(() => modal({ title: 'Not changed', noFoot: true, body: `<pre>${esc(x.errors.map(e => `${e.jewelcode}: ${e.error}`).join('\n'))}</pre>` }), 400); reload() })) }
  if ($('#scRec')) $('#scRec').onclick = () => nav('sync')
}

/* ======================= Reports ======================= */
PAGES.reports = { title: 'Reports', sub: 'Inventory position without checking several systems', async render(name) {
  if (name) return reportView(name)
  const r = await api('GET', '/reports'); if (cur !== 'reports') return
  setView(`<div class="rep-grid">${r.reports.map(x => `<div class="card pad" data-rep="${esc(x.name)}"><b>${esc(x.title)}</b><p class="mut sm" style="margin:6px 0 0">${esc(x.description)}</p></div>`).join('')}</div>`)
  $('.rep-grid').onclick = e => { const c = e.target.closest('[data-rep]'); if (c) nav('reports/' + c.dataset.rep) }
} }
async function reportView(name) {
  const back = '<p style="margin-bottom:12px"><a href="#reports" style="color:var(--ink2);text-decoration:none">&larr; All reports</a></p>'
  if (name === 'gati-reconciliation') return gatiView(back)
  const q = S.repQ?.[name] || {}
  const r = await api('GET', `/reports/${name}?${new URLSearchParams(q)}`); if (cur !== 'reports') return
  const cols = r.columns.map(c => ({ ...c, badge: c.key === 'status' }))
  const filters = name === 'movement' ? `<div class="row" style="align-items:flex-end">${fld('From', 'from', { type: 'date', value: r.summary.from })}${fld('To', 'to', { type: 'date', value: r.summary.to })}<button class="btn" id="rApply" style="margin-bottom:14px">Apply</button></div>`
    : name === 'stock-by-category' ? `<div class="row" style="align-items:flex-end"><label class="fld"><span>Count</span>${sel('status', [['', 'All stock not sold'], ['available', 'Available only']], q.status || '')}</label><button class="btn" id="rApply" style="margin-bottom:14px">Apply</button></div>` : ''
  setView(`${back}<div class="card"><div class="card-h"><h2>${esc(r.title)}</h2><span class="s">${esc(r.description)}</span><button class="btn sm" id="rCsv">${ic('download')} CSV</button></div><div class="pad">
    ${filters}<div class="chips">${Object.entries(r.summary || {}).map(([k, v]) => `<span>${esc(k.replace(/_/g, ' '))}<b>${esc(typeof v === 'number' ? v.toLocaleString('en-IN') : v)}</b></span>`).join('')}</div></div>
    ${tableHtml(cols, r.rows, name === 'stock-counts' && !q.id ? { click: 'id' } : {})}</div>
    ${r.extra ? `<div class="card" style="margin-top:16px"><div class="card-h"><h2>${esc(r.extra.title)}</h2></div>${tableHtml(r.extra.columns.map(c => ({ ...c, badge: c.key === 'status' })), r.extra.rows, { click: 'jewelcode' })}</div>` : ''}
    <p class="mut sm" style="margin-top:10px">Generated ${fdate(r.generated_at)}</p>`)
  $('#rCsv').onclick = () => download(`${name}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(r.columns, r.rows))
  if ($('#rApply')) $('#rApply').onclick = () => { const v = {}; $('#view').querySelectorAll('.pad [name]').forEach(el => { if (el.value) v[el.name] = el.value }); S.repQ = { ...(S.repQ || {}), [name]: v }; route() }
  $('#view').onclick = e => { const tr = e.target.closest('tr[data-row]'); if (!tr) return
    if (name === 'stock-counts' && !q.id) nav('counts/' + tr.dataset.row); else openPiece(tr.dataset.row) }
}
function gatiView(back) {
  setView(`${back}<div class="card"><div class="card-h"><h2>Gati reconciliation</h2></div><div class="pad"><p class="mut" style="margin-bottom:12px">Export your stock from Gati as CSV (same columns as the Gati import: jewelcode, gati_ref, tag_barcode, variant_sku, weights, certificate_no, location_id). IMS shows pieces only in Gati, only in IMS, and fields that differ. Nothing is changed.</p>
  <div class="row"><label class="fld"><span>Gati CSV</span><input type="file" id="gf" accept=".csv"></label><button class="btn primary" id="gGo" style="align-self:flex-end;margin-bottom:14px">Compare</button></div><div id="gOut"></div></div></div>`)
  let rows = []
  $('#gf').onchange = async e => { const f = e.target.files[0]; if (f) { rows = parseCsv(await f.text()); toast(`${rows.length} rows read`, 'ok') } }
  $('#gGo').onclick = () => run(async () => {
    if (!rows.length) throw new Error('Choose the Gati CSV first')
    const r = await api('POST', '/reports/gati-reconciliation', { rows }), s = r.summary
    const sec = (title, cols, list, file) => `<div class="card" style="margin-top:16px"><div class="card-h"><h2>${esc(title)} (${list.length})</h2>${list.length ? `<button class="btn sm" data-csv="${file}">${ic('download')} CSV</button>` : ''}</div>${tableHtml(cols, list.slice(0, 300))}${list.length > 300 ? `<div class="tfoot">Showing 300 of ${list.length} - download the CSV for all</div>` : ''}</div>`
    const C = { diff: [{ key: 'jewelcode', label: 'Jewel code' }, { key: 'field', label: 'Field' }, { key: 'gati', label: 'Gati' }, { key: 'ims', label: 'IMS' }, { key: 'line', label: 'CSV line', type: 'num' }],
      gati: [{ key: 'line', label: 'CSV line', type: 'num' }, { key: 'jewelcode', label: 'Jewel code' }, { key: 'gati_ref', label: 'Gati ref' }, { key: 'gati_id', label: 'Gati ID' }, { key: 'variant_sku', label: 'SKU' }],
      ims: [{ key: 'jewelcode', label: 'Jewel code' }, { key: 'gati_ref', label: 'Gati ref' }, { key: 'variant_sku', label: 'SKU' }, { key: 'status', label: 'Status', badge: 1 }, { key: 'location_id', label: 'Location' }] }
    $('#gOut').innerHTML = `<div class="grid g5">${kpi('Gati rows', s.gati_rows)}${kpi('Matched', s.matched)}${kpi('Only in Gati', s.only_in_gati, '', s.only_in_gati ? 'bad' : '')}${kpi('Only in IMS', s.only_in_ims, 'in stock in IMS', s.only_in_ims ? 'bad' : '')}${kpi('Differences', s.differences, 'fields that differ', s.differences ? 'bad' : '')}</div>` +
      sec('Fields that differ', C.diff, r.differences, 'diff') + sec('Only in Gati', C.gati, r.only_in_gati, 'gati') + sec('Only in IMS (in stock)', C.ims, r.only_in_ims, 'ims')
    $('#gOut').onclick = e => { const b = e.target.closest('[data-csv]'); if (!b) return; const k = b.dataset.csv; download(`gati-${k}.csv`, toCsv(C[k], k === 'diff' ? r.differences : k === 'gati' ? r.only_in_gati : r.only_in_ims)) }
  })
}

/* ======================= Piece drawer actions (called from app.js pieceAction) ======================= */
window.P4_ACTIONS = {
  qc: async p => { const r = await run(() => api('GET', '/returns?open=1')); const x = (r?.returns || []).find(t => t.jewelcode === p.jewelcode); x ? openReturn(x.id) : toast('No open return found for this piece', 'bad') },
  return: p => newReturn({ jewelcode: p.jewelcode, shopify_order_id: p.order_id || '' }),
  exchange: p => newExchange({ jewelcode: p.jewelcode, shopify_order_id: p.order_id || '' }),
  buy_plan: p => newPlan(p),
  buy_plan_view: async p => { const r = await run(() => api('GET', '/buy-plans?status=active')); const x = (r?.plans || []).find(b => b.jewelcode === p.jewelcode); x ? openPlan(x.id) : toast('No active buy plan found', 'bad') },
  repair: p => newRepair(p),
  repair_job: async p => { const r = await run(() => api('GET', '/repairs?open=1&jewelcode=' + encodeURIComponent(p.jewelcode))); const x = r?.repairs?.[0]; x ? openRepairJob(x.id) : toast('No open repair job found', 'bad') },
  count: async p => { const r = await run(() => api('GET', `/stock-counts?status=open&location=${encodeURIComponent(p.location_id)}`)); const c = r?.counts?.[0]; if (!c) return toast('No open count at ' + p.location_id, 'bad')
    const x = await run(() => api('POST', `/stock-counts/${c.id}/scan`, { jewelcode: p.jewelcode })); if (x) toast(`${c.count_no}: ${x.message}`, x.result === 'matched' ? 'ok' : 'bad') }
}

/* ======================= Jewel codes: Missing Jewel Code screen (Phase 1, item 2) ======================= */
{
  const base = PAGES.codes.render
  PAGES.codes.sub = 'Pieces that need a jewel code, duplicates and history, plus every code saved in Shopify'
  PAGES.codes.render = async function () {
    await base.apply(this, arguments)
    if (cur !== 'codes') return
    $('#view').insertAdjacentHTML('afterbegin', `<div class="card" id="mjc" style="margin-bottom:16px"><div class="card-h"><h2>IMS pieces that need a jewel code</h2><span><button class="btn sm" id="jdup">Check duplicates</button> <button class="btn sm" id="jhis">Code history</button></span></div><div class="pad" id="mjcBody">${skel()}</div></div>`)
    const load = async () => {
      const [sum, m] = await Promise.all([api('GET', '/jewel-codes/summary'), api('GET', '/jewel-codes/missing?limit=100')])
      $('#mjcBody').innerHTML = `<div class="grid g3" style="margin-bottom:12px">${kpi('Verified', sum.verified)}${kpi('Unverified', sum.unverified, 'code to be checked', sum.unverified ? 'bad' : '')}${kpi('Missing', sum.missing, 'temporary TMP- code', sum.missing ? 'bad' : '')}</div>
        <div class="tw"><table><thead><tr><th>Current code</th><th>Status</th><th>Variant SKU</th><th>Gati</th><th>Suggested (Shopify)</th><th></th></tr></thead><tbody>${m.pieces.map(p => `<tr><td class="mono"><a href="#" data-piece="${esc(p.jewelcode)}"><b>${esc(p.jewelcode)}</b></a></td><td>${badge(p.code_status)}</td><td class="mono sm">${esc(p.variant_sku || '')}</td><td class="sm">${esc([p.gati_id, p.gati_ref].filter(Boolean).join(' · '))}</td><td class="mono">${esc(p.suggested_jewelcode || '')}</td>
          <td style="text-align:right;white-space:nowrap">${isAdmin() ? `${p.code_status === 'unverified' ? `<button class="btn sm" data-ver="${esc(p.jewelcode)}">Verify</button> ` : ''}<button class="btn sm primary" data-asg="${esc(p.jewelcode)}" data-sug="${esc(p.suggested_jewelcode || '')}">Assign code</button>` : '<span class="mut sm">admin assigns</span>'}</td></tr>`).join('') || `<tr><td colspan="6">${empty('Every piece has a verified jewel code')}</td></tr>`}</tbody></table></div>${m.total > m.pieces.length ? `<div class="tfoot">Showing ${m.pieces.length} of ${m.total}</div>` : ''}`
    }
    await run(load)
    $('#mjc').onclick = e => {
      const pc = e.target.closest('[data-piece]'); if (pc) { e.preventDefault(); return openPiece(pc.dataset.piece) }
      const a = e.target.closest('[data-asg]'), v = e.target.closest('[data-ver]')
      if (a) modal({ title: `Assign a jewel code to ${a.dataset.asg}`, ok: 'Check and assign', body: fld('New jewel code', 'new_code', { value: a.dataset.sug, req: 1, hint: 'Checked for format and duplicates before saving. Who assigned it is kept in the history.' }) + fld('Reason', 'reason', { ph: 'e.g. verified against tag' }) + '<div id="jchk" class="hint"></div>',
        onOk: async x => { const c = await api('GET', '/jewel-codes/check?code=' + encodeURIComponent(x.new_code)); if (!c.valid) throw new Error(c.problem); if (c.exists) throw new Error(`${c.code} is already used by another piece`)
          await api('POST', '/jewel-codes/assign', { jewelcode: a.dataset.asg, new_code: x.new_code, reason: x.reason }); toast(`Assigned ${c.code}`, 'ok'); load() } })
      if (v) confirmBox(`Verify ${v.dataset.ver}?`, 'You confirm this is the correct code printed on the piece.', 'Verify code', () => api('POST', '/jewel-codes/verify', { jewelcode: v.dataset.ver }).then(() => { toast('Verified', 'ok'); load() }))
      if (e.target.closest('#jdup')) run(async () => { const d = await api('GET', '/jewel-codes/duplicates'); modal({ title: `Possible duplicates (${d.duplicates.length})`, noFoot: true, wide: true, body: d.duplicates.length ? d.duplicates.map(g => `<div class="card pad" style="margin-bottom:8px">${g.map(p => `<span class="mono"><b>${esc(p.jewelcode)}</b></span> ${badge(p.status)} <span class="mut sm">${esc(p.variant_sku || '')}</span>`).join('<br>')}</div>`).join('') : empty('No duplicates', 'No two codes differ only by case, spaces or separators.') }) })
      if (e.target.closest('#jhis')) {
        modal({ title: 'Jewel code history', noFoot: true, wide: true, body: `<div class="row"><input id="hq" placeholder="Jewel code (empty = latest 100)" style="flex:1"><button class="btn" id="hgo">Show</button></div><div id="hout" style="margin-top:10px"></div>` })
        const go = () => run(async () => { const h = await api('GET', '/jewel-codes/history?jewelcode=' + encodeURIComponent($('#hq').value.trim()))
          $('#hout').innerHTML = tableHtml([{ key: 'created_at', label: 'When' }, { key: 'action', label: 'Action' }, { key: 'jewelcode_old', label: 'Old code' }, { key: 'jewelcode_new', label: 'New code' }, { key: 'actor', label: 'Who' }, { key: 'reason', label: 'Reason' }], h.history.map(x => ({ ...x, created_at: fdate(x.created_at) }))) })
        $('#hgo').onclick = go; go()
      }
    }
  }
}

/* ======================= Dashboard: after-sales & stock control queue ======================= */
{
  const base = PAGES.dashboard.render
  PAGES.dashboard.render = async function () {
    await base.apply(this, arguments)
    const q = S.dash?.phase4; if (cur !== 'dashboard' || !q) return
    if (Object.values(q).every(v => v === null)) return $('#view').insertAdjacentHTML('beforeend', `<div class="alert warn" style="margin-top:16px">${ic('alert')}<span>Returns, repairs, buy plans and stock counts need <b>db/migrations/007_ims_phase4.sql</b> in the Supabase SQL editor.</span></div>`)
    const row = (t, n, page, cls) => `<div><div class="t">${t}</div><b class="${cls || ''}">${n ?? '-'}</b><button class="btn sm" onclick="nav('${page}')">Open</button></div>`
    $('#view').insertAdjacentHTML('beforeend', `<div class="card" style="margin-top:16px"><div class="card-h"><h2>After-sales &amp; stock control</h2><button class="btn sm" onclick="nav('reports')">Reports</button></div><div class="grid g2e" style="padding:0 18px 14px"><div class="list">
      ${row('Returns waiting for QC', q.openReturns, 'returns')}${row('Open exchanges', q.openExchanges, 'returns/exchanges')}${row('Open repair jobs', q.openRepairs, 'repairs')}</div><div class="list">
      ${row('Active buy plans', q.activePlans, 'plans')}${row('Stock counts in progress', q.openCounts, 'counts')}${row('Pieces recorded missing', q.missingPieces, 'reports/stock-by-location', q.missingPieces ? 'bad' : '')}</div></div></div>`)
  }
}
