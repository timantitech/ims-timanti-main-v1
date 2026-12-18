'use strict'
/* Timanti IMS - staff web app (vanilla JS, no build step) */
const $ = (s, r = document) => r.querySelector(s)
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
// Storage can be blocked when the IMS runs inside the Shopify admin frame, so every read and write is guarded
const ss = { get: k => { try { return sessionStorage.getItem(k) || '' } catch (_) { return '' } }, set: (k, v) => { try { sessionStorage.setItem(k, v) } catch (_) {} }, clear: () => { try { sessionStorage.clear() } catch (_) {} } }
const S = { key: ss.get('ims_key'), name: ss.get('ims_name'), role: '', locations: [],
  // Opened from Shopify admin: App Bridge is loaded and signs each request with a Shopify session token (no access key)
  embedded: !!(window.shopify && document.querySelector('meta[name="shopify-api-key"]')) }
const isAdmin = () => S.role === 'admin'

/* ---------- icons ---------- */
const P = {
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3.3 7L12 12l8.7-5M12 22V12"/>',
  tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  truck: '<path d="M1 3h15v13H1zM16 8h4l3 3v5h-7z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/>',
  clip: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>',
  refresh: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="M21 21l-4.3-4.3"/>',
  menu: '<path d="M3 12h18M3 6h18M3 18h18"/>', x: '<path d="M18 6L6 18M6 6l12 12"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  print: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  cam: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9z"/><path d="M11 3L8 9l4 13 4-13-3-6M2 9h20"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>', list: '<path d="M9 6h12M9 12h12M9 18h12"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>', tool: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.8-.7-.7-2.8z"/>',
  wallet: '<path d="M20 7H5a2 2 0 0 1 0-4h13v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15V7"/><circle cx="16" cy="14" r="1.5"/>'
}
const ic = n => `<svg class="ic" viewBox="0 0 24 24">${P[n] || ''}</svg>`

/* ---------- helpers ---------- */
async function api(method, path, body) {
  const headers = { 'content-type': 'application/json' }
  if (S.embedded) headers.authorization = 'Bearer ' + await window.shopify.idToken()   // a fresh token each time (they last 1 minute)
  else { headers['x-ims-key'] = S.key; headers['x-staff-name'] = S.name }
  const r = await fetch('/api/ims' + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({ success: false, error: `Server returned HTTP ${r.status}` }))
  if (r.status === 401 && S.key && !S.embedded) { signOut(); throw new Error('Session expired') }
  if (!r.ok || j.success === false) { const e = new Error(j.error || `HTTP ${r.status}`); e.details = j.details; e.status = r.status; throw e }
  return j
}
function toast(msg, kind) { const t = document.createElement('div'); t.className = 'toast ' + (kind || ''); t.textContent = msg; $('#toasts').appendChild(t); setTimeout(() => t.remove(), kind === 'bad' ? 6500 : 3200) }
const run = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok, 'ok'); return r } catch (e) { toast(e.message, 'bad') } }
const badge = s => `<span class="b ${esc(s)}">${esc(String(s).replace(/_/g, ' '))}</span>`
const fdate = v => v ? new Date(v).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
const ago = v => { if (!v) return ''; const s = (Date.now() - new Date(v)) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago` }
const wt = (v, u) => v == null || v === '' ? '<span class="mut">-</span>' : `${Number(v).toFixed(u === 'ct' ? 2 : 3)} ${u}`
const empty = (t, s) => `<div class="empty"><b>${esc(t)}</b>${esc(s || '')}</div>`
const skel = () => '<div class="card pad"><div class="skel" style="width:40%"></div><div class="skel"></div><div class="skel"></div><div class="skel" style="width:70%"></div></div>'
const isTestLoc = id => !!S.locations.find(l => l.location_id === id && l.is_test)
const editable = loc => !S.testOnly || !loc || isTestLoc(loc)
const locOpts = (sel, all) => (all ? '<option value="">All locations</option>' : '') + S.locations.filter(l => l.is_active !== false && (all || !S.testOnly || l.is_test)).map(l => `<option value="${esc(l.location_id)}" ${l.location_id === sel ? 'selected' : ''}>${esc(l.location_id)} - ${esc(l.location_name)}</option>`).join('')
const fld = (label, name, o = {}) => `<label class="fld"><span>${esc(label)}</span>${o.options ? `<select name="${name}">${o.options}</select>` : `<input name="${name}" type="${o.type || 'text'}" value="${esc(o.value || '')}" placeholder="${esc(o.ph || '')}" ${o.req ? 'required' : ''}>`}${o.hint ? `<div class="hint">${esc(o.hint)}</div>` : ''}</label>`
const download = (name, text, type = 'text/csv') => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click() }
const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`

/* ---------- overlays ---------- */
function closeLayer() { $('#layer').innerHTML = ''; stopCam() }
function modal({ title, body, ok = 'Save', danger, wide, onOk, noFoot }) {
  $('#layer').innerHTML = `<div class="ov"><div class="modal ${wide ? 'wide' : ''}" role="dialog"><h2>${esc(title)}</h2><div class="mb">${body}</div>${noFoot ? '' : `<div class="mf"><button class="btn" data-x>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button></div>`}</div></div>`
  const ov = $('#layer .ov'); ov.onclick = e => { if (e.target === ov || e.target.hasAttribute('data-x')) closeLayer() }
  const first = $('#layer input,#layer select'); first && first.focus()
  const okb = $('[data-ok]'); if (okb) okb.onclick = async () => {
    const v = {}; $('#layer .modal').querySelectorAll('[name]').forEach(el => v[el.name] = el.value.trim())
    okb.disabled = true; try { const r = await onOk(v); if (r !== false) closeLayer() } catch (e) { toast(e.message, 'bad') } finally { okb.disabled = false }
  }
}
function drawer(title, body) {
  $('#layer').innerHTML = `<div class="ov drawer-ov"><div class="drawer"><div class="dh"><h2>${title}</h2><button class="icon-btn" data-x aria-label="Close">${ic('x')}</button></div><div class="db">${body}</div></div></div>`
  const ov = $('#layer .ov'); ov.onclick = e => { if (e.target === ov || e.target.closest('[data-x]')) closeLayer() }
}
const confirmBox = (title, text, ok, fn, danger) => modal({ title, body: `<p style="color:var(--ink2)">${esc(text)}</p>`, ok, danger, onOk: fn })

/* ---------- Code 39 reader that survives dotted / broken thin bars (Gati tags) ---------- */
const C39 = { nnnwwnwnn: '0', wnnwnnnnw: '1', nnwwnnnnw: '2', wnwwnnnnn: '3', nnnwwnnnw: '4', wnnwwnnnn: '5', nnwwwnnnn: '6', nnnwnnwnw: '7', wnnwnnwnn: '8', nnwwnnwnn: '9',
  wnnnnwnnw: 'A', nnwnnwnnw: 'B', wnwnnwnnn: 'C', nnnnwwnnw: 'D', wnnnwwnnn: 'E', nnwnwwnnn: 'F', nnnnnwwnw: 'G', wnnnnwwnn: 'H', nnwnnwwnn: 'I', nnnnwwwnn: 'J',
  wnnnnnnww: 'K', nnwnnnnww: 'L', wnwnnnnwn: 'M', nnnnwnnww: 'N', wnnnwnnwn: 'O', nnwnwnnwn: 'P', nnnnnnwww: 'Q', wnnnnnwwn: 'R', nnwnnnwwn: 'S', nnnnwnwwn: 'T',
  wwnnnnnnw: 'U', nwwnnnnnw: 'V', wwwnnnnnn: 'W', nwnnwnnnw: 'X', wwnnwnnnn: 'Y', nwwnwnnnn: 'Z', nwnnnnwnw: '-', wwnnnnwnn: '.', nwwnnnwnn: ' ', nwnnwnwnn: '*',
  nwnwnwnnn: '$', nwnwnnnwn: '/', nwnnnwnwn: '+', nnnwnwnwn: '%' }
function c39Char(r, i) {      // 9 runs starting at i -> character, or null
  const w = r.slice(i, i + 9); if (w.length < 9) return null
  const s = [...w].sort((a, b) => a - b), narrow = (s[0] + s[1] + s[2] + s[3] + s[4] + s[5]) / 6, wide = (s[6] + s[7] + s[8]) / 3
  if (wide < narrow * 1.6 || s[5] * 1.35 > s[6]) return null      // narrow and wide bars must be clearly different
  const cut = (s[5] + s[6]) / 2
  return C39[w.map(x => x > cut ? 'w' : 'n').join('')] || null
}
function c39Runs(runs) {      // runs: alternating bar / space widths -> text between the two * markers
  for (let i = 0; i + 19 <= runs.length; i++) {
    if (c39Char(runs, i) !== '*') continue
    let out = '', j = i + 10
    for (; j + 9 <= runs.length; j += 10) { const c = c39Char(runs, j); if (c === null) { out = null; break } if (c === '*') break; out += c }
    if (out && out.length >= 3 && j + 9 <= runs.length && c39Char(runs, j) === '*') return out
  }
  return null
}
function c39Profile(p) {      // p: darkness per column (0..255) -> text or null
  const n = p.length, sorted = Float32Array.from(p).sort(), lo = sorted[Math.floor(n * 0.08)], hi = sorted[Math.floor(n * 0.97)]
  if (hi - lo < 40) return null
  for (const f of [0.3, 0.42, 0.55]) {
    const t = lo + (hi - lo) * f, runs = []; let dark = false, len = 0, first = true
    for (let x = 0; x < n; x++) {
      const d = p[x] > t
      if (first) { if (!d) continue; first = false; dark = true; len = 1; continue }
      if (d === dark) len++; else { runs.push(len); dark = d; len = 1 }
    }
    runs.push(len)
    const m = runs
    for (const r of [m, m.slice().reverse()]) { const a = c39Runs(r); if (a) return a }   // also tries the tag upside-down
  }
  return null
}
function c39Gray(g, w, h) {   // g: Uint8 luminance w*h, bars vertical -> text or null (tries many short horizontal bands)
  const p = new Float32Array(w)
  for (const bh of [11, 21]) {      // short windows: the bars are only a few dozen pixels tall
    for (let y = 0; y + bh <= h; y += 4) {
      p.fill(0)
      for (let yy = y; yy < y + bh; yy++) { const o = yy * w; for (let x = 0; x < w; x++) { const d = 255 - g[o + x]; if (d > p[x]) p[x] = d } }
      const t = c39Profile(p); if (t) return t
    }
  }
  return null
}
function c39Any(g, w, h) {    // also tries the picture turned sideways
  let t = c39Gray(g, w, h); if (t) return t
  const tr = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) tr[x * h + y] = g[y * w + x]
  return c39Gray(tr, h, w)
}


/* ---------- ZXing (@zxing/library, the engine under @zxing/browser) + frame preparation ---------- */
// Why plain ZXing fails on the Gati tags: their thin bars are printed as rows of dots, so a scan line crosses gaps and the bar is lost.
// Taking the darkest pixel in a short vertical window turns every dotted bar solid again; ZXing then reads it normally.
let zxPromise = null
function loadZX() {
  if (zxPromise) return zxPromise
  const load = src => new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = src; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc) })
  zxPromise = (window.ZXing ? Promise.resolve() : load('vendor/zxing-library.min.js').catch(() => load('https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js')))
    .then(() => {
      const Z = window.ZXing, F = Z.BarcodeFormat, hints = new Map()
      hints.set(Z.DecodeHintType.TRY_HARDER, true)
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.CODE_128, F.CODE_39, F.CODE_93, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.ITF, F.CODABAR, F.QR_CODE])
      const reader = new Z.MultiFormatReader(); reader.setHints(hints)
      return { Z, reader }
    }).catch(e => { zxPromise = null; throw e })
  return zxPromise
}
function zxTry(zx, g, w, h) {   // g: Uint8 luminance, w*h
  const { Z, reader } = zx
  try { return reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(new Uint8ClampedArray(g.buffer, g.byteOffset, w * h), w, h)))).getText() }
  catch { return null } finally { reader.reset() }
}
function darkestVertical(g, w, h, k) {   // each pixel becomes the darkest pixel within k rows above/below it
  const o = Uint8Array.from(g)
  for (let d = 1; d <= k; d++) for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - d) * w, b = Math.min(h - 1, y + d) * w, r = y * w
    for (let x = 0; x < w; x++) { const m = g[a + x] < g[b + x] ? g[a + x] : g[b + x]; if (m < o[r + x]) o[r + x] = m }
  }
  return o
}
function turn90(g, w, h) { const o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + (h - 1 - y)] = g[y * w + x]; return o }
const pause = () => new Promise(r => setTimeout(r, 0))
// Reads a barcode from one grey picture: upright, sideways, plain and with the dotted bars joined up. Returns text or null.
function stretchContrast(g) {   // glare or a dim room gives a flat picture: spread the used brightness range over 0..255. Returns [picture, looksWashedOut]
  const hist = new Uint32Array(256); let sum = 0; for (let i = 0; i < g.length; i += 7) { hist[g[i]]++; sum++ }
  let lo = 0, hi = 255, acc = 0
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= sum * 0.01) { lo = v; break } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= sum * 0.01) { hi = v; break } }
  let mean = 0; for (let v = 0; v < 256; v++) mean += v * hist[v]; mean /= sum
  const washed = lo > 40 || mean > 175
  if (hi - lo >= 200 || hi - lo < 12) return [g, washed]
  const o = new Uint8Array(g.length), k = 255 / (hi - lo); for (let i = 0; i < g.length; i++) { const x = (g[i] - lo) * k; o[i] = x < 0 ? 0 : x > 255 ? 255 : x }
  return [o, washed]
}
function darkenMidtones(g) { const lut = new Uint8Array(256); for (let v = 0; v < 256; v++) lut[v] = 255 * (v / 255) ** 2; const o = new Uint8Array(g.length); for (let i = 0; i < g.length; i++) o[i] = lut[g[i]]; return o }
// Reads a barcode from one grey picture: upright, sideways, plain and with the dotted bars joined up. Returns text or null.
async function readBarcode(g, w, h) {
  const zx = await loadZX(); let t
  const [base, washed] = stretchContrast(g)
  const views = [base]; if (washed) views.push(darkenMidtones(base))     // glare / bright room: darken mid-tones so thin bars come back
  for (const v of views) { if ((t = zxTry(zx, v, w, h))) return t; await pause(); if ((t = zxTry(zx, darkestVertical(v, w, h, 6), w, h))) return t; await pause() }
  for (const v of views) { const r = turn90(v, w, h); if ((t = zxTry(zx, r, h, w))) return t; await pause(); if ((t = zxTry(zx, darkestVertical(r, h, w, 6), h, w))) return t; await pause() }
  return c39Any(g, w, h)      // last resort: our own Code 39 reader
}
function grayOf(imgData, w, h) { const d = imgData.data, g = new Uint8Array(w * h); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; return g }

/* ---------- camera ---------- */
let scanTimer, camStream
function stopCam() { clearTimeout(scanTimer); scanTimer = null; const st = camStream; camStream = null; try { st?.getTracks().forEach(t => t.stop()) } catch {}; const v = document.querySelector('#cam'); if (v) try { v.srcObject = null } catch {} }
let lastEmit = { code: '', at: 0 }
const BARCODE_FORMATS = ['qr_code', 'code_128', 'code_39', 'code_93', 'codabar', 'ean_13', 'ean_8', 'itf', 'upc_a', 'upc_e', 'data_matrix']
function camModal(onCode) {
  modal({ title: 'Scan with camera', noFoot: true, body: '<video id="cam" playsinline muted style="width:100%;border-radius:10px;background:#000;display:none"></video><div id="h5" style="position:relative"></div><div id="camZoom" style="display:none;margin-top:10px;align-items:center;gap:10px"><span class="s">Zoom</span><input id="camZoomR" type="range" style="flex:1"></div><div class="row" style="margin-top:10px;align-items:center;gap:10px"><label class="btn sm" style="cursor:pointer">Scan from a photo<input id="camPhoto" type="file" accept="image/*" capture="environment" style="display:none"></label><span class="s">Take a close, sharp photo of the tag: it reads better than the live picture.</span></div><div id="h5f" style="display:none"></div><div class="row" style="margin-top:12px"><input id="camType" placeholder="Not reading? Type the code printed on the tag and press Enter" autocomplete="off" style="flex:1"></div><p class="hint">Reads QR codes and tag barcodes (Code 128, Code 39, EAN and more). Hold the tag flat and still, about 15-20 cm away, with the barcode bars standing upright (turn a sideways tag), until the bars look sharp (a laptop webcam cannot focus up close). Keep the barcode across the middle. Good light helps. A USB / Bluetooth scanner is faster for many tags.</p>' })
  let last = '', hits = 0
  // a 1D barcode must read the same twice in a row (avoids misreads on tiny tags); QR codes are accepted at once
  const seen = (value, isQr) => { if (isQr) return true; hits = value === last ? hits + 1 : 1; last = value; return hits >= 2 }
  let fired = false
  const done = c => {   // one scan = one event: ignore anything that arrives after the first read, or the same code again within 1.5 s
    const code = String(c).trim(); if (fired || !code) return; fired = true
    if (lastEmit.code === code && Date.now() - lastEmit.at < 1500) return closeLayer()
    lastEmit = { code, at: Date.now() }; closeLayer(); onCode(code)
  }
  const loadLib = async () => {
    const load = src => new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = src; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc) })
    if (!window.Html5Qrcode) await load('vendor/html5-qrcode.min.js').catch(() => load('https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js')).catch(() => { throw new Error('could not load the scanner library') })
  }
  const formats = () => { const F = window.Html5QrcodeSupportedFormats; return F ? { formatsToSupport: [F.CODE_128, F.CODE_39, F.CODE_93, F.CODABAR, F.EAN_13, F.EAN_8, F.ITF, F.UPC_A, F.UPC_E, F.QR_CODE].filter(x => x !== undefined) } : {} }
  const showZoom = (min, max, step, cur, apply) => { const box = $('#camZoom'), r = $('#camZoomR'); if (!box || !r || !(max > min)) return
    r.min = min; r.max = max; r.step = step || (max - min) / 20; r.value = cur ?? min; box.style.display = 'flex'; r.oninput = () => apply(Number(r.value)) }
  setTimeout(() => {
    const t = $('#camType'); if (t) t.onkeydown = e => { if (e.key === 'Enter' && t.value.trim()) done(t.value) }
    const ph = $('#camPhoto'); if (ph) ph.onchange = async () => {
      const f = ph.files[0]; if (!f) return
      try {
        const bmp = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(f) })
        const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height)), pw = Math.round(bmp.width * k), phh = Math.round(bmp.height * k)
        const pc = document.createElement('canvas'); pc.width = pw; pc.height = phh; const px = pc.getContext('2d', { willReadFrequently: true }); px.drawImage(bmp, 0, 0, pw, phh)
        const pd = px.getImageData(0, 0, pw, phh).data, pg = new Uint8Array(pw * phh)
        for (let i = 0; i < pg.length; i++) pg[i] = (pd[i * 4] * 77 + pd[i * 4 + 1] * 150 + pd[i * 4 + 2] * 29) >> 8
        const tz = await readBarcode(pg, pw, phh); if (tz) return done(tz)
        await loadLib()
        // tags are often printed sideways: try the photo as taken, then turned 90 and 270 degrees
        const turn = (file, deg) => new Promise((ok, no) => { const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = im.height; c.height = im.width; const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(im, -im.width / 2, -im.height / 2); c.toBlob(b => ok(new File([b], 'turned.png', { type: 'image/png' })), 'image/png') }; im.onerror = no; im.src = URL.createObjectURL(file) })
        let code = null
        for (const deg of [0, 90, 270]) {
          try { code = await new Html5Qrcode('h5f', { verbose: false, ...formats() }).scanFile(deg ? await turn(f, deg) : f, false); if (code) break } catch {}
        }
        if (!code) throw new Error('none')
        done(code)
      } catch { toast('Could not read a barcode in that photo. Get closer so the bars fill the width, and keep it sharp.', 'bad') }
      ph.value = ''
    }
  }, 0)
  ;(async () => {
    try {
      let native = null
      if ('BarcodeDetector' in window) {
        try { const sup = await BarcodeDetector.getSupportedFormats(); const f = BARCODE_FORMATS.filter(x => sup.includes(x)); if (f.length) native = new BarcodeDetector({ formats: f }) } catch {}
      }
      // One camera path for every browser: our own stream (so zoom, focus and torch work). Every frame goes to the browser's built-in detector when it has one,
      // then to ZXing (plain, then with the dotted bars joined up, upright and sideways).
      if (!navigator.mediaDevices?.getUserMedia || (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(location.hostname))) throw Object.assign(new Error('insecure'), { name: 'InsecureContext' })
      const want = { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      try { camStream = await navigator.mediaDevices.getUserMedia({ video: want }) }
      catch (e) { if (e.name === 'OverconstrainedError' || e.name === 'ConstraintNotSatisfiedError') camStream = await navigator.mediaDevices.getUserMedia({ video: true }); else throw e }
      let track = camStream.getVideoTracks()[0]
      try {   // automatic camera selection: on a phone with several cameras, make sure it is a rear one
        if (track.getSettings?.().facingMode !== 'environment') {
          const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput')
          const rear = cams.find(d => /back|rear|environment/i.test(d.label))
          if (rear && rear.deviceId !== track.getSettings?.().deviceId) {
            const s2 = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: rear.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } } })
            camStream.getTracks().forEach(t => t.stop()); camStream = s2; track = s2.getVideoTracks()[0]
          }
        }
      } catch {}
      const caps = track.getCapabilities?.() || {}
      try { if (caps.focusMode?.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }) } catch {}
      try { const z = caps.zoom; if (z) showZoom(z.min, z.max, z.step, track.getSettings?.().zoom, val => track.applyConstraints({ advanced: [{ zoom: val }] }).catch(() => {})) } catch {}
      const v = $('#cam'); if (!v) return stopCam()      // closed while the camera was starting
      v.srcObject = camStream; v.style.display = 'block'; await v.play()
      if (caps.torch) {   // torch / flashlight, only where the device offers it
        v.insertAdjacentHTML('afterend', '<div style="margin-top:10px"><button class="btn sm" id="camTorch">Torch off</button></div>')
        let on = false; $('#camTorch').onclick = async () => { try { await track.applyConstraints({ advanced: [{ torch: !on }] }); on = !on; $('#camTorch').textContent = on ? 'Torch on' : 'Torch off' } catch { toast('Torch not available on this camera', 'bad') } }
      }
      const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true })
      const tick = async () => {
        if (!camStream || fired) return
        try {
          let text = null, qr = false
          if (native) { const r = await native.detect(v); if (r[0]) { text = r[0].rawValue; qr = r[0].format === 'qr_code' } }
          if (!text && v.videoWidth) {
            const sc = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight)), w = Math.round(v.videoWidth * sc), h = Math.round(v.videoHeight * sc)
            cv.width = w; cv.height = h; cx.drawImage(v, 0, 0, w, h)
            text = await readBarcode(grayOf(cx.getImageData(0, 0, w, h), w, h), w, h)
          }
          if (text && camStream && seen(text, qr)) return done(text)
        } catch {}
        if (camStream && !fired) scanTimer = setTimeout(tick, 100)
      }
      scanTimer = setTimeout(tick, 300)
    } catch (e) {
      stopCam()
      const why = e.name === 'NotAllowedError' || e.name === 'SecurityError' || e.name === 'NotSupportedError' ? 'Camera permission was blocked. Click the camera icon in the browser address bar, allow the camera for this site, then open the scanner again.'
        : e.name === 'NotFoundError' || e.name === 'DevicesNotFoundError' ? 'No camera was found on this device.'
        : e.name === 'NotReadableError' || e.name === 'TrackStartError' ? 'The camera is being used by another app or tab. Close it and try again.'
        : e.name === 'InsecureContext' ? 'The camera only works on a secure (https) page.'
        : e.message
      toast('Camera not available: ' + why, 'bad')
    }
  })()
}
function scanInput(placeholder, onCode) {
  const html = `<div class="scanbox"><input id="scanIn" placeholder="${esc(placeholder)}" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="btn" id="camBtn">${ic('cam')} Camera</button></div><div id="scanLast" class="hint" style="margin-top:6px"></div>`
  return { html, wire() {
    const i = $('#scanIn'); i.focus()
    let timer, lastKey = 0, burst = 0
    // scanners type a whole code in a few milliseconds; some end it with Enter, some with Tab, some with nothing at all
    const clean = v => String(v).replace(/^\][A-Za-z]\d/, '').replace(/[\r\n\t]+/g, '').trim()    // also drops an AIM prefix such as ]C0
    const handle = raw => { const v = clean(raw); if (!v) return; $('#scanLast').innerHTML = `Scanned: <b class="mono">${esc(v)}</b>`; onCode(v) }
    const submit = () => { clearTimeout(timer); const v = i.value; i.value = ''; burst = 0; handle(v) }
    i.onkeydown = e => {
      if ((e.key === 'Enter' || e.key === 'Tab') && i.value.trim()) { e.preventDefault(); submit(); return }
      if (e.key.length === 1) { const n = Date.now(); burst = n - lastKey < 40 ? burst + 1 : 0; lastKey = n }
    }
    i.oninput = () => { clearTimeout(timer); if (burst >= 3 && i.value.trim().length >= 3) timer = setTimeout(submit, 150) }   // fast burst that stops = a scan without Enter
    $('#camBtn').onclick = () => camModal(handle)
    i.onblur = () => setTimeout(() => { if (document.activeElement === document.body && !$('#layer .ov')) i.focus() }, 60)   // keeps USB scanners typing into the box
  } }
}


/* ---------- Code 39 barcode (SVG): same format as the Gati tags, so the camera reads our labels as well ---------- */
const C39_ENC = Object.fromEntries(Object.entries(C39).map(([p, c]) => [c, p]))
function code39svg(text, h = 46) {
  const t = '*' + String(text).toUpperCase().replace(/[^0-9A-Z.\- $\/+%]/g, '-') + '*'
  let x = 10, bars = ''
  for (let c = 0; c < t.length; c++) {
    const pat = C39_ENC[t[c]]
    for (let i = 0; i < 9; i++) { const n = pat[i] === 'w' ? 3 : 1; if (i % 2 === 0) bars += `<rect x="${x}" y="0" width="${n}" height="${h}"/>`; x += n }
    x += 1     // gap between characters
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + 9} ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px;fill:#000;shape-rendering:crispEdges">${bars}</svg>`
}
function printJewelLabels(rows) {
  const list = rows.filter(r => r.jewel_code); if (!list.length) return toast('None of the shown products has a jewel code', 'bad')
  const win = printWindow(); if (!win) return toast('Allow pop-ups to print labels', 'bad')
  win.document.write(`<title>Jewel code labels</title><style>body{font:11px system-ui;margin:8px}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px}.l{border:1px dashed #999;padding:6px 8px;break-inside:avoid;text-align:center}.l b{font:700 15px ui-monospace,monospace;letter-spacing:1px}.t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style><div class="g">${list.map(r => `<div class="l">${code39svg(r.jewel_code)}<b>${esc(r.jewel_code)}</b><div class="t">${esc(r.sku || '')}</div><div class="t">${esc(r.product?.title || r.title || '')}</div></div>`).join('')}</div>`)
  win.document.close(); setTimeout(() => win.print(), 300)
}

/* ---------- labels ---------- */
async function printLabels(codes) {
  const r = await run(() => api('GET', '/scan/labels/data?codes=' + encodeURIComponent(codes.join(',')))); if (!r) return
  const win = printWindow(); if (!win) return toast('Allow pop-ups to print labels', 'bad')
  win.document.write(`<title>Labels</title><style>body{font:12px system-ui;margin:8px}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:6px}.l{border:1px dashed #999;padding:6px;display:flex;gap:8px;align-items:center;break-inside:avoid}.l svg{width:72px;height:72px;flex:none}b{font-size:14px}</style><div class="g">${r.labels.map(l => `<div class="l">${l.svg}<div><b>${esc(l.jewelcode)}</b><br>${esc(l.variant_sku || '')}<br>${l.gross_wt_grams != null ? 'G ' + Number(l.gross_wt_grams).toFixed(3) + 'g' : ''} ${l.diamond_wt_carats ? 'D ' + Number(l.diamond_wt_carats).toFixed(2) + 'ct' : ''}<br>${esc(l.certificate_no || '')}</div></div>`).join('')}</div>`)
  win.document.close(); setTimeout(() => win.print(), 300)
  api('POST', '/scan/labels/printed', { codes }).catch(() => {})
}

/* ---------- transfer form (used on Transfers page and in the scan panel) ---------- */
const REASONS = [['stock_move', 'Stock move'], ['customer_collection', 'Customer collection'], ['repair', 'Repair']]
const REASON_LABEL = Object.fromEntries(REASONS)
const REASON_HINT = { stock_move: 'Pieces become available for sale when scanned in.', customer_collection: 'Pieces go ON HOLD for this customer when scanned in, so nobody else can buy them.', repair: 'Pieces are marked "repair" when scanned in, and a repair job is opened for each one with these details.' }
const REPAIR_TYPES = [['resize', 'Resize / sizing'], ['stone_loose', 'Stone loose'], ['stone_replace', 'Stone missing / replace'], ['polish', 'Polish / rhodium'], ['solder', 'Broken / solder'], ['clasp', 'Clasp / lock / screw'], ['engraving', 'Engraving'], ['recheck', 'Quality re-check'], ['other', 'Other']]
const REPAIR_LABEL = Object.fromEntries(REPAIR_TYPES)
const reasonTag = t => `<span class="b ${esc(t.reason || 'stock_move')}">${esc(REASON_LABEL[t.reason] || 'Stock move')}</span>`
function transferFields(fromLoc) {
  const ok = l => l.is_active !== false && (!S.testOnly || l.is_test)
  const from = fromLoc || (S.testOnly ? (S.locations.find(ok) || {}).location_id : 'MH-HQ')
  const to = (S.locations.find(l => l.location_id !== from && ok(l)) || {}).location_id
  return (fromLoc ? `<input type="hidden" name="from" value="${esc(fromLoc)}">` : fld('From', 'from', { options: locOpts(from) })) +
    fld('To', 'to', { options: locOpts(fromLoc || S.testOnly ? to : 'KA-HSR') }) +
    fld('Reason', 'reason', { options: REASONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('') }) +
    `<p class="hint" id="rsHint" style="margin:-4px 0 12px">${REASON_HINT.stock_move}</p>` +
    `<div id="custF" class="hidden">${fld('Customer name', 'customer_name', { ph: 'Who is collecting the piece' })}${fld('Order / invoice no. (optional)', 'order_ref', { ph: 'e.g. #1301' })}</div>` +
    `<div id="repF" class="hidden"><div class="row">${fld('Kind of repair', 'repair_type', { options: '<option value="">Choose...</option>' + REPAIR_TYPES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('') })}${fld('Karigar / vendor', 'repair_vendor', { ph: 'Who will repair it' })}</div>` +
    `${fld('What needs fixing', 'repair_details', { ph: 'e.g. resize from 13 to 15, re-set the centre stone' })}<div class="row">${fld('Expected back', 'repair_expected_date', { type: 'date' })}${fld('Estimated cost (₹)', 'repair_estimated_cost', { type: 'number' })}</div></div>` +
    fld('Notes (optional)', 'notes')
}
function wireTransferFields() {
  const rs = $('#layer [name=reason]'); if (!rs) return
  const upd = () => { $('#custF').classList.toggle('hidden', rs.value !== 'customer_collection'); $('#repF').classList.toggle('hidden', rs.value !== 'repair'); $('#rsHint').textContent = REASON_HINT[rs.value]; if (window.__tpRedraw) window.__tpRedraw() }
  rs.onchange = upd; upd()
}
async function createTransfer(v, pieces) {
  if (v.reason === 'customer_collection' && !v.customer_name) throw new Error('Enter the customer name')
  if (v.reason === 'repair' && !v.repair_type) throw new Error('Choose the kind of repair')
  const rep = v.reason === 'repair' ? { repair_type: v.repair_type, repair_details: v.repair_details, repair_vendor: v.repair_vendor, repair_expected_date: v.repair_expected_date || null, repair_estimated_cost: v.repair_estimated_cost || null } : {}
  const r = await api('POST', '/transfers', { from_location: v.from, to_location: v.to, reason: v.reason, customer_name: v.reason === 'customer_collection' ? v.customer_name : undefined, order_ref: v.reason === 'customer_collection' ? v.order_ref : undefined, notes: v.notes, ...rep, pieces })
  return pieces ? r : r.transfer
}

// "Choose pieces" in New transfer: available pieces at the From location, with style no, SKU and weights.
// For a repair, the weights when sent can be corrected and a note added per piece.
function piecePicker() {
  return `<div class="tp"><div class="row" style="align-items:center;margin:6px 0 8px"><b style="flex:1">Pieces to send <span class="mut" id="tpFrom"></span></b><span class="b" id="tpCount">0 chosen</span></div>
    <input id="tpQ" placeholder="Search jewel code, style no (RG00021), SKU or title" style="width:100%;margin-bottom:8px">
    <div class="tw tp-list"><table><thead id="tpHead"></thead><tbody id="tpBody"><tr><td>${skel()}</td></tr></tbody></table></div>
    <p class="hint" style="margin:6px 0 0">Only pieces that are <b>available</b> at the From location are listed. You can also scan more pieces after creating the transfer.</p></div>`
}
function wirePiecePicker() {
  const sel = new Map(), from = () => $('#layer [name=from]')?.value, isRep = () => $('#layer [name=reason]')?.value === 'repair'
  let rows = [], t
  const sty = p => p.design_code || String(p.variant_sku || '').split('|')[0]
  const draw = () => {
    if (!$('#tpBody')) return
    $('#tpFrom').textContent = `(available at ${from() || '-'})`
    $('#tpCount').textContent = `${sel.size} chosen`
    $('#tpHead').innerHTML = `<tr><th></th><th>Jewel code</th><th>Style no</th><th>Variant SKU</th><th class="num">Gross g</th><th class="num">Net g</th><th class="num">Dia ct</th>${isRep() ? '<th>What to fix on this piece</th>' : ''}</tr>`
    const list = [...[...sel.values()].filter(s => !rows.some(r => r.jewelcode === s.jewelcode)), ...rows]   // chosen pieces stay visible while you search
    $('#tpBody').innerHTML = list.map(p => { const on = sel.has(p.jewelcode), s = sel.get(p.jewelcode) || {}
      const wt = (k, v) => isRep() && on ? `<input class="tp-in" data-c="${esc(p.jewelcode)}" data-k="${k}" type="number" step="0.001" value="${esc(s[k] ?? v ?? '')}">` : (v ?? '-')
      return `<tr class="${on ? 'on' : ''}"><td><input type="checkbox" data-pick="${esc(p.jewelcode)}" ${on ? 'checked' : ''}></td><td class="mono"><b>${esc(p.jewelcode)}</b><div class="mut sm">${esc(p.title || '')}</div></td>
        <td class="mono"><b>${esc(sty(p) || '-')}</b></td><td class="mono sm">${esc(p.variant_sku || '-')}</td><td class="num">${wt('gross_wt_out', p.gross_wt_grams)}</td><td class="num">${wt('net_wt_out', p.net_wt_grams)}</td><td class="num">${wt('diamond_wt_out', p.diamond_wt_carats)}</td>
        ${isRep() ? `<td>${on ? `<input class="tp-in" data-c="${esc(p.jewelcode)}" data-k="note" placeholder="optional" value="${esc(s.note || '')}" style="width:180px">` : ''}</td>` : ''}</tr>` }).join('')
      || `<tr><td colspan="8">${empty('No available pieces here', 'Nothing is available at this location in IMS, or nothing matches the search.')}</td></tr>`
  }
  const load = () => run(async () => {
    const qs = new URLSearchParams({ status: 'available', location: from() || '', limit: 50, q: $('#tpQ').value.trim() }); [...qs].forEach(([k, v]) => !v && qs.delete(k))
    rows = (await api('GET', '/pieces?' + qs)).pieces; draw()
  })
  $('#tpQ').oninput = () => { clearTimeout(t); t = setTimeout(load, 300) }
  $('#layer [name=from]').addEventListener('change', () => { sel.clear(); load() })
  $('#tpBody').onchange = e => {
    const cb = e.target.closest('[data-pick]')
    if (cb) { const p = rows.find(r => r.jewelcode === cb.dataset.pick) || sel.get(cb.dataset.pick); cb.checked ? sel.set(p.jewelcode, { ...p }) : sel.delete(p.jewelcode); return draw() }
    const inp = e.target.closest('.tp-in'); if (inp && sel.has(inp.dataset.c)) sel.get(inp.dataset.c)[inp.dataset.k] = inp.value
  }
  window.__tpRedraw = draw
  load()
  return () => [...sel.values()].map(s => ({ jewelcode: s.jewelcode, gross_wt_out: s.gross_wt_out ?? s.gross_wt_grams, net_wt_out: s.net_wt_out ?? s.net_wt_grams, diamond_wt_out: s.diamond_wt_out ?? s.diamond_wt_carats, note: s.note }))
}

/* ---------- piece drawer (shared by every page) ---------- */
const EVENT_LABEL = { receive: 'Received into stock', create: 'Created', gati_import: 'Imported from Gati', code_assigned: 'Jewel code assigned', code_verified: 'Jewel code verified', code_changed: 'Jewel code changed', transfer_listed: 'Added to transfer', transfer_unlisted: 'Removed from transfer', transfer_dispatched: 'Dispatched', transfer_received: 'Received at destination', transfer_received_hold: 'Arrived - on hold for customer', transfer_received_repair: 'Arrived for repair', hold_released: 'Hold released (back on sale)', barcode_linked: 'Tag barcode linked', barcode_unlinked: 'Tag barcode removed', repair_returned: 'Back from repair', draft_reserved: 'Reserved for draft order', draft_line_added: 'Added to draft order', draft_converted: 'Draft converted to order', reservation_expired: 'Reservation expired', allocate: 'Allocated to order', order_cancelled: 'Order cancelled', dispatch: 'Sold / shipped', mto_allocated: 'Linked to made-to-order', edit: 'Details edited', refund_recorded: 'Refund recorded',
  return_received: 'Returned by customer (QC)', exchange_returned: 'Returned for exchange (QC)', qc_approved: 'QC approved - back on sale', qc_hold: 'QC - put on hold', qc_hold_ended: 'QC hold ended',
  exchange_opened: 'Exchange opened', exchange_allocated: 'Allocated as exchange replacement', exchange_handed_over: 'Exchange replacement handed over', exchange_replacement_released: 'No longer the exchange replacement', exchange_cancelled: 'Exchange cancelled',
  repair_opened: 'Repair job opened', repair_with_vendor: 'Sent for repair', repair_received: 'Back from repair (inspected)', repair_closed: 'Repair job closed', repair_cancelled: 'Repair job cancelled',
  buy_plan_locked: 'Locked on buy plan', buy_plan_payment: 'Buy plan payment', buy_plan_completed: 'Buy plan completed (on hold for customer)', buy_plan_released: 'Buy plan lock released',
  transfer_received_damaged: 'Arrived DAMAGED (repair)', transfer_missing: 'Missing on transfer', count_marked_missing: 'Marked missing (stock count)', count_found_here: 'Found in stock count' }
function notFound(scanned) {
  if (cur === 'scan') { S.pendingQuery = scanned; toast('Not in the IMS database - searching Shopify...'); closeLayer(); return nav('receive') }   // the Scan page only knows IMS pieces: look the code up in Shopify instead
  drawer(`<span class="mono">${esc(scanned)}</span> ${badge('not_found')}`, `
    <div class="alert warn">${ic('alert')}<span>The scanner read <b class="mono">${esc(scanned)}</b>, but no IMS piece has this jewel code or tag barcode.</span></div>
    <button class="btn primary" id="toShop" style="margin-bottom:14px">Search ${esc(scanned)} in Shopify</button>
    <p class="mut" style="margin-bottom:14px">If this is the barcode printed on a tag (for example a Gati tag number), link it to the piece once. After that, scanning the tag opens the piece everywhere: scan page, transfers and draft orders.</p>
    ${isAdmin() ? `<div class="card pad">${fld('Jewel code of the piece this tag belongs to', 'jc', { ph: 'e.g. RG00157-001' })}<button class="btn primary" id="lnk">Link barcode ${esc(scanned)}</button></div>`
      : '<div class="alert info">Ask an admin to link this barcode to its piece.</div>'}`)
  const ts = $('#toShop'); if (ts) ts.onclick = () => { S.pendingQuery = scanned; closeLayer(); nav('receive') }
  const b = $('#lnk'); if (b) b.onclick = () => run(async () => {
    const jc = $('#layer [name=jc]').value.trim(); if (!jc) throw new Error('Enter the jewel code')
    const r = await api('POST', `/pieces/${encodeURIComponent(jc)}/barcode`, { barcode: scanned })
    toast('Barcode linked', 'ok'); openPiece(r.piece.jewelcode)
  })
}
async function openPiece(code) {
  drawer('Loading...', skel())
  let r
  try { r = await api('GET', '/scan/' + encodeURIComponent(code)) } catch (e) {
    if (e.status !== 404) { toast(e.message, 'bad'); return closeLayer() }
    return notFound(String(code).trim())
  }
  const p = r.piece, ev = (await run(() => api('GET', '/pieces/' + encodeURIComponent(p.jewelcode))))?.events || []
  const A = editable(p.location_id) ? r.actions : [], btns = [
    A.includes('receive') && `<button class="btn primary" data-a="receive">Receive into stock</button>`,
    A.includes('transfer') && `<button class="btn primary" data-a="transfer">Add to transfer</button>`,
    A.includes('sell') && `<button class="btn gold" data-a="sell">Sell (draft order)</button>`,
    A.includes('release') && `<button class="btn" data-a="release">${p.status === 'repair' ? 'Back from repair' : 'Release hold'}</button>`,
    A.includes('verify_code') && isAdmin() && `<button class="btn primary" data-a="codes">Verify / assign code</button>`,
    A.includes('qc') && `<button class="btn primary" data-a="qc">Inspect return (QC)</button>`,
    A.includes('return') && `<button class="btn" data-a="return">Return</button>`,
    A.includes('exchange') && `<button class="btn" data-a="exchange">Exchange</button>`,
    A.includes('buy_plan') && `<button class="btn" data-a="buy_plan">Buy plan</button>`,
    A.includes('buy_plan_view') && `<button class="btn primary" data-a="buy_plan_view">Open buy plan</button>`,
    A.includes('repair') && `<button class="btn" data-a="repair">Repair job</button>`,
    A.includes('repair_job') && `<button class="btn primary" data-a="repair_job">Open repair job</button>`,
    A.includes('count') && r.context.stock_count && `<button class="btn" data-a="count">Count in ${esc(r.context.stock_count.count_no)}</button>`,
    `<button class="btn" data-a="label">${ic('print')} Label</button>`,
    isAdmin() && `<button class="btn" data-a="barcode">${p.tag_barcode ? 'Change tag barcode' : 'Link tag barcode'}</button>`].filter(Boolean).join('')
  drawer(`<span class="mono">${esc(p.jewelcode)}</span> ${badge(p.status)}`, `
    <div class="row" style="margin-bottom:18px">${btns}</div>
    ${editable(p.location_id) ? '' : `<div class="alert info">${ic('shield')}<span>View only: this piece is at live location <b>${esc(p.location_id)}</b>. In KA-TEST testing mode only test locations can be changed.</span></div>`}
    ${p.status === 'hold' ? `<div class="alert warn">${ic('alert')}<span><b>On hold for ${esc(p.held_for || 'a customer')}</b>${p.held_order_ref ? ` · order ${esc(p.held_order_ref)}` : ''}${p.held_since ? ` · since ${fdate(p.held_since)}` : ''}. Not for sale to anyone else.</span></div>` : ''}
    ${p.status === 'repair' ? `<div class="alert bad">${ic('alert')}<span>At ${esc(p.location_id || '-')} for repair. Not for sale until marked back from repair.</span></div>` : ''}
    ${p.status === 'locked' ? `<div class="alert warn">${ic('alert')}<span><b>Locked on buy plan ${esc(r.context.buy_plan?.plan_no || p.held_order_ref || '')}</b> for ${esc(p.held_for || 'a customer')}. It cannot be sold, moved or reserved.</span></div>` : ''}
    ${p.status === 'returned_qc' ? `<div class="alert warn">${ic('alert')}<span><b>Returned - waiting for inspection</b>${r.context.return ? ` (${esc(r.context.return.return_no)}: ${esc(r.context.return.reason)})` : ''}. Not for sale until approved.</span></div>` : ''}
    ${p.status === 'missing' ? `<div class="alert bad">${ic('alert')}<span><b>Recorded as missing</b> (last seen at ${esc(p.location_id || '-')}). Scan it in a stock count at the location where it is found.</span></div>` : ''}
    ${r.context.repair ? `<div class="alert info"><span>Repair job <b>${esc(r.context.repair.repair_no)}</b> · ${esc(String(r.context.repair.status).replace(/_/g, ' '))} · ${esc(r.context.repair.reason)}</span></div>` : ''}
    ${r.context.transfer ? `<div class="alert warn">On transfer ${esc(r.context.transfer.transfer_no)} (${esc(r.context.transfer.from_location)} to ${esc(r.context.transfer.to_location)})</div>` : ''}
    <dl class="kv"><dt>Title</dt><dd>${esc(p.title || '-')}</dd><dt>Design code</dt><dd>${esc(p.design_code || '-')}</dd><dt>Variant SKU</dt><dd class="mono">${esc(p.variant_sku || '-')}</dd>
    <dt>Location</dt><dd>${esc(p.location_id || '-')}</dd><dt>Gross weight</dt><dd>${wt(p.gross_wt_grams, 'g')}</dd><dt>Net weight</dt><dd>${wt(p.net_wt_grams, 'g')}</dd>
    <dt>Diamond</dt><dd>${wt(p.diamond_wt_carats, 'ct')}${p.diamond_pcs ? ` (${p.diamond_pcs} pcs)` : ''}</dd><dt>Certificate</dt><dd>${esc(p.certificate_no || '-')}</dd>
    <dt>Metal</dt><dd>${esc([p.metal_quality, p.metal_tone].filter(Boolean).join(' ') || '-')}</dd><dt>Gati ID</dt><dd>${esc(p.gati_id || '-')}</dd><dt>Tag barcode</dt><dd class="mono">${esc(p.tag_barcode || '-')}</dd><dt>PPL / PO code</dt><dd>${esc([p.ppl_code, p.po_code].map(x => x || '-').join(' / '))}</dd>
    <dt>Code status</dt><dd>${badge(p.code_status)}</dd><dt>Order</dt><dd>${esc(p.order_id || '-')}</dd></dl>
    <h3 style="margin:24px 0 8px;font-size:14px">History</h3><div class="tl">${ev.map(e => `<div><b>${esc(EVENT_LABEL[e.action] || e.action)}</b> <span class="mut">${esc(e.metadata?.to_location ? 'at ' + e.metadata.to_location : '')}</span><div class="mut sm">${esc(e.metadata?.actor || e.source || '')} · ${fdate(e.timestamp)}</div></div>`).join('') || '<span class="mut">No history yet.</span>'}</div>`)
  $('.drawer').onclick = e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a) pieceAction(a, p) }
}
async function pieceAction(a, p) {
  if (window.P4_ACTIONS && P4_ACTIONS[a]) return P4_ACTIONS[a](p)   // Phase 4 actions live in phase4.js
  if (a === 'label') return printLabels([p.jewelcode])
  if (a === 'codes') { closeLayer(); return nav('codes') }
  const refresh = () => { closeLayer(); route() }
  if (a === 'receive') modal({ title: `Receive ${p.jewelcode}`, ok: 'Confirm received', body: fld('Receive into location', 'loc', { options: locOpts(p.location_id) }),
    onOk: v => api('POST', `/pieces/${encodeURIComponent(p.jewelcode)}/receive`, { location_id: v.loc }).then(() => { toast('Piece received', 'ok'); refresh() }) })
  if (a === 'transfer') {
    const t = ((await run(() => api('GET', '/transfers?status=draft')))?.transfers || []).filter(x => x.from_location === p.location_id)
    const opts = t.map(x => `<option value="${x.id}">${esc(x.transfer_no)}: to ${esc(x.to_location)} · ${esc(REASON_LABEL[x.reason] || 'Stock move')}${x.customer_name ? ' for ' + esc(x.customer_name) : ''}</option>`).join('')
    modal({ title: `Move ${p.jewelcode} from ${p.location_id}`, ok: 'Add piece',
      body: fld('Transfer', 'tid', { options: `<option value="new">+ New transfer</option>${opts}` }) + `<div id="newT">${transferFields(p.location_id)}</div>`,
      onOk: async v => {
        let id = v.tid
        if (id === 'new') { const nt = await createTransfer(v); id = nt.id }
        await api('POST', `/transfers/${id}/items`, { jewelcode: p.jewelcode })
        toast('Added to transfer. Open it to dispatch.', 'ok'); closeLayer(); nav('transfers/' + id); return false
      } })
    const sel = $('#layer [name=tid]'); if (t.length) sel.value = t[0].id
    const upd = () => $('#newT').classList.toggle('hidden', sel.value !== 'new'); sel.onchange = upd; upd(); wireTransferFields()
  }
  if (a === 'barcode') {
    modal({ title: `Tag barcode for ${p.jewelcode}`, ok: 'Save',
      body: `<p class="mut" style="margin-bottom:12px">Scan the barcode on the tag (or type it). After this, scanning the tag opens this piece. Leave empty to remove the link.</p>` + fld('Tag barcode', 'barcode', { value: p.tag_barcode || '', ph: 'Scan the tag now' }),
      onOk: v => api('POST', `/pieces/${encodeURIComponent(p.jewelcode)}/barcode`, { barcode: v.barcode || null }).then(() => { toast(v.barcode ? 'Barcode linked' : 'Barcode removed', 'ok'); openPiece(p.jewelcode); return false }) })
  }
  if (a === 'release') {
    const repair = p.status === 'repair'
    if (p.status === 'hold' && /^RT-/.test(p.held_order_ref || '')) { closeLayer(); return nav('returns') }
    modal({ title: repair ? `${p.jewelcode} back from repair` : `Release hold on ${p.jewelcode}`, ok: repair ? 'Mark available' : 'Release hold',
      body: `<p class="mut" style="margin-bottom:12px">${repair ? 'The piece becomes available for sale again.' : `The piece is no longer kept for ${esc(p.held_for || 'the customer')} and becomes available for sale.`}</p>` + fld('Note (optional)', 'note', { ph: repair ? 'e.g. stone reset' : 'e.g. customer cancelled' }),
      onOk: v => api('POST', `/pieces/${encodeURIComponent(p.jewelcode)}/release`, { note: v.note }).then(() => { toast(repair ? 'Back in stock' : 'Hold released', 'ok'); refresh() }) })
  }
  if (a === 'sell') {
    const d = (await run(() => api('GET', '/sales/drafts')))?.drafts || []
    modal({ title: 'Sell with a draft order', ok: 'Reserve and add', body: fld('Draft order', 'did', { options: '<option value="">New draft order</option>' + d.map(x => `<option value="${x.draft_id}">${esc(x.draft_name)} (${x.pieces.length} pieces)</option>`).join('') }) + '<p class="hint">The piece is reserved for 24 hours so nobody else can sell it.</p>',
      onOk: v => api('POST', '/sales/drafts/scan', { jewelcode: p.jewelcode, draft_id: v.did || undefined }).then(x => { toast(`Added to ${x.draft_name}`, 'ok'); closeLayer(); nav('sales') }) })
  }
}

/* ---------- shell / router ---------- */
const NAV = [
  ['Overview', [['dashboard', 'Dashboard', 'grid'], ['reports', 'Reports', 'chart']]],
  ['Inventory', [['products', 'Products (Shopify)', 'box'], ['receive', 'Receive stock', 'download'], ['scan', 'Scan (IMS pieces)', 'scan'], ['pieces', 'Pieces (IMS database)', 'box'], ['stock', 'Stock by location (Shopify)', 'box'], ['codes', 'Jewel codes', 'tag'], ['locations', 'Locations', 'pin'], ['transfers', 'Transfers', 'truck'], ['counts', 'Stock counts', 'list']]],
  ['Sales', [['sales', 'Draft orders', 'cart'], ['mto', 'Made-to-order', 'clip']]],
  ['After-sales', [['returns', 'Returns & exchanges', 'undo'], ['repairs', 'Repairs', 'tool'], ['plans', 'Buy plans', 'wallet']]],
  ['System', [['sync', 'Shopify sync', 'refresh'], ['import', 'Import', 'upload'], ['setup', 'Setup check', 'shield']]]
]
const PAGES = {}
const nav = p => { location.hash = p }
let cur = ''
// Turn database/setup errors into a plain next step
function explain(msg) {
  const m = String(msg || '')
  if (/schema cache|does not exist|relation .* does not exist|Could not find the (table|column)/i.test(m))
    return 'The database setup is not finished. In Supabase > SQL Editor, run every file in db/migrations in order (001 to 007), then reload this page.'
  if (/Invalid API key|JWT|apikey/i.test(m)) return 'Supabase rejected the key. In Render > Environment, check SUPABASE_SERVICE_KEY (use the secret / service_role key).'
  if (/fetch failed|ENOTFOUND|getaddrinfo/i.test(m)) return 'The server cannot reach Supabase. In Render > Environment, check SUPABASE_URL.'
  return ''
}
function sysBanner(msg) {
  let b = $('#sysBanner')
  if (!msg) { if (b) b.remove(); return }
  if (!b) { b = document.createElement('div'); b.id = 'sysBanner'; b.className = 'alert bad'; b.style.margin = '16px 28px 0'; $('#view').before(b) }
  const hint = explain(msg)
  b.innerHTML = `${ic('alert')}<span>${hint ? `<b>${esc(hint)}</b><br>` : ''}<span class="sm">Details: ${esc(msg)}</span>${isAdmin() ? ' · <a href="#setup">Open Setup check</a>' : ''}</span>`
}
async function route() {
  const [page, arg] = (location.hash.slice(1) || 'dashboard').split('/')
  const key = PAGES[page] ? page : 'dashboard'
  cur = key; stopCam(); closeLayer()
  document.querySelectorAll('.nav').forEach(n => n.classList.toggle('on', n.dataset.p === key))
  $('#side').classList.remove('open'); $('#scrim').classList.remove('open')
  $('#view').innerHTML = skel()
  const meta = PAGES[key]
  $('#pgTitle').textContent = meta.title; $('#pgSub').textContent = meta.sub || ''
  try { await meta.render(arg) } catch (e) { if (cur === key) $('#view').innerHTML = `<div class="card pad">${empty('Something went wrong', explain(e.message) || e.message)}${explain(e.message) ? `<p class="hint" style="text-align:center">Details: ${esc(e.message)}</p>` : ''}</div>` }
  window.scrollTo(0, 0)
}
const setView = h => { $('#view').innerHTML = h }
function signOut() { ss.clear(); S.key = ''; location.hash = ''; location.reload() }
// A window to print into. Inside the Shopify admin frame a pop-up can be blocked: then print from a hidden frame instead.
function printWindow() {
  let w = null; try { w = window.open('', '_blank') } catch (_) {}
  if (w) return w
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0;left:-9999px'; document.body.appendChild(f)
  setTimeout(() => f.remove(), 60000)
  return f.contentWindow
}

async function boot() {
  if (!S.key && !S.embedded) { $('#login').classList.remove('hidden'); $('#app').classList.add('hidden'); return }
  try { const me = await api('GET', '/me'); S.role = me.role; S.demo = !!me.demo; S.testOnly = !!me.test_only; if (S.embedded) S.name = me.actor || 'Shopify user' }
  catch (e) {
    if (S.embedded) { S.embedded = false; $('#lgErr').textContent = `Could not sign in through Shopify (${e.message}). Use your IMS access key instead.` }
    $('#login').classList.remove('hidden'); return
  }
  if (S.testOnly && !S.demo && !$('#demoTag')) { const d = document.createElement('div'); d.id = 'demoTag'; d.className = 'demo-tag test'; d.title = 'Showing your real data from every location. Changes (receive, transfer, sell) are only allowed at KA-TEST / KA-TEST-2 until IMS_TEST_ONLY=false is set in Render.'; d.textContent = 'Live data · changes limited to KA-TEST'; document.body.appendChild(d) }
  if (S.demo && !$('#demoTag')) { const d = document.createElement('div'); d.id = 'demoTag'; d.className = 'demo-tag'; d.title = 'Sample data in memory. It resets whenever the server restarts or redeploys.'; d.textContent = 'Demo mode · sample data'; document.body.appendChild(d) }
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden')
  let bootErr = null
  try { S.locations = (await api('GET', '/locations')).locations || [] } catch (e) { S.locations = []; bootErr = e.message }
  $('#side').innerHTML = `<div class="brand"><img src="brand/logo-light.png" alt="Timanti Fine Jewellery" width="132" height="67"><small>Inventory system</small></div>` +
    NAV.map(([g, items]) => `<div class="ngrp">${g}</div>` + items.filter(i => i[0] !== 'setup' || isAdmin()).map(([k, l, i]) => `<button class="nav" data-p="${k}">${ic(i)}<span>${l}</span><span class="pill-n hidden" id="nb-${k}"></span></button>`).join('')).join('') +
    `<div class="side-foot">${esc(S.name)} · ${S.role}${S.embedded ? '<br><span style="color:#8a90a0">Signed in through Shopify</span>' : `<br><button class="btn ghost sm" id="so" style="padding:6px 0;color:#c9cdd8">${ic('out')} Sign out</button>`}</div>`
  $('#side').onclick = e => { const n = e.target.closest('.nav'); if (n) nav(n.dataset.p); if (e.target.closest('#so')) signOut() }
  $('#menuBtn').innerHTML = ic('menu'); $('#gsIc').innerHTML = ic('search')
  $('#menuBtn').onclick = () => { $('#side').classList.toggle('open'); $('#scrim').classList.toggle('open') }; $('#scrim').onclick = () => { $('#side').classList.remove('open'); $('#scrim').classList.remove('open') }
  $('#user').innerHTML = `<div class="uname">${esc(S.name)}<small>${S.role === 'admin' ? 'Administrator' : 'Staff'}</small></div><div class="avatar">${esc(S.name.slice(0, 1).toUpperCase())}</div>`
  $('#gform').onsubmit = e => { e.preventDefault(); const v = $('#gs').value.trim(); if (v) { $('#gs').value = ''; if (cur === 'receive' && window.__rcSearch) window.__rcSearch(v); else { S.pendingQuery = v; nav('receive') } } }
  addEventListener('hashchange', route)
  sysBanner(bootErr)
  route()
}
$('#loginForm').onsubmit = async e => {
  e.preventDefault(); $('#lgErr').textContent = ''; S.key = $('#lgKey').value.trim(); S.name = $('#lgName').value.trim(); $('#lgBtn').disabled = true
  try { await api('GET', '/me'); ss.set('ims_key', S.key); ss.set('ims_name', S.name); boot() }
  catch (err) { S.key = ''; $('#lgErr').textContent = err.message === 'Invalid or missing API key' ? 'That access key is not valid.' : err.message } finally { $('#lgBtn').disabled = false }
}

/* ======================= PAGES ======================= */
const kpi = (l, v, d, cls) => `<div class="card kpi ${cls || ''}"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d || '&nbsp;'}</div></div>`

PAGES.dashboard = { title: 'Dashboard', sub: 'Live overview from Shopify', async render() {
  const n = x => Number(x || 0).toLocaleString('en-IN')
  // Speed: draw the page as soon as IMS answers; the Shopify numbers fill in when Shopify answers (never block on Shopify)
  const lsP = api('GET', '/shopify/location-stock').catch(e => ({ error: e.message, locations: [] }))
  const jcP = api('GET', '/shopify/jewel-codes?limit=1').catch(() => null)
  const d = await api('GET', '/dashboard')
  if (cur !== 'dashboard') return
  S.dash = d   // phase4.js adds the after-sales work queue from this
  const alerts = (d.failedSync || d.failedHooks) ? `<div class="alert bad">${ic('alert')}<span>${d.failedSync} failed sync job(s) and ${d.failedHooks} failed webhook(s).</span><button class="btn sm" onclick="nav('sync')">Open sync</button></div>` : ''
  const wait = '<span class="mut" style="font-size:15px">loading...</span>'
  setView(`${alerts}<div id="lsErr"></div>
  <div class="grid g5" id="dashKpi">${kpi('Variants in Shopify', wait, 'all products')}${kpi('With a jewel code', wait, '')}${kpi('Available', wait, 'units, all locations')}${kpi('Committed', wait, 'held for orders')}${kpi('On hand', wait, 'units, all locations')}</div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><div class="card-h"><h2>Stock by location (Shopify)</h2><button class="btn sm" onclick="nav('locations')">View all</button></div><div class="pad" id="dashLoc">${skel()}</div></div>
    <div class="card"><div class="card-h"><h2>Work queue</h2></div><div class="list">
      <div><div class="t">Open draft orders</div><b>${d.openDrafts}</b><button class="btn sm" onclick="nav('sales')">Open</button></div>
      <div><div class="t">Made-to-order in progress</div><b>${d.openMto}</b><button class="btn sm" onclick="nav('mto')">Open</button></div>
      <div><div class="t">Receive stock</div><b></b><button class="btn sm" onclick="nav('receive')">Open</button></div></div></div></div>
  <div id="shopLive" class="card" style="margin-top:16px"><div class="card-h"><h2>Live from Shopify</h2></div><div class="pad mut">Loading from Shopify...</div></div>`)
  Promise.all([lsP, jcP]).then(([ls, jc]) => {
    if (cur !== 'dashboard' || !$('#dashKpi')) return
    const sum = k => ls.locations.reduce((a, l) => a + (l[k] || 0), 0), max = Math.max(1, ...ls.locations.map(l => l.available))
    if (ls.error) $('#lsErr').innerHTML = `<div class="alert bad">${ic('alert')}<span>Could not read stock from Shopify: ${esc(ls.error)}</span></div>`
    $('#dashKpi').innerHTML = `${kpi('Variants in Shopify', jc ? n(jc.variants_total) : '-', 'all products')}${kpi('With a jewel code', jc ? n(jc.variants_with_code) : '-', jc ? n(jc.distinct_codes) + ' different codes' : '')}${kpi('Available', n(sum('available')), 'units, all locations')}${kpi('Committed', n(sum('committed')), 'held for orders')}${kpi('On hand', n(sum('on_hand')), 'units, all locations')}`
    $('#dashLoc').innerHTML = ls.locations.map(l => `<div class="bar-row"><b>${esc(l.name)}</b><div class="bar"><i style="width:${Math.round(l.available / max * 100)}%"></i></div><span>${n(l.available)}</span></div>`).join('') || empty('No locations', ls.error ? 'Shopify could not be read.' : 'Shopify returned no active locations.')
  })
  api('GET', '/shopify/live').then(x => {
    const money = o => { const m = o.currentTotalPriceSet?.shopMoney; return m ? `${m.currencyCode} ${Number(m.amount).toLocaleString('en-IN')}` : '' }
    $('#shopLive').innerHTML = `<div class="card-h"><h2>Live from Shopify</h2><span class="s">${esc(x.shop.name)} · ${esc(x.shop.myshopifyDomain)} · ${ago(x.fetched_at)}</span><button class="btn sm" id="shRef">Refresh</button></div>
    <div class="grid g3 pad"><div><div class="mut">Products</div><b>${x.products_count ?? '-'}</b></div><div><div class="mut">Orders</div><b>${x.orders_count ?? '-'}</b></div><div><div class="mut">Active locations</div><b>${x.locations.filter(l => l.isActive).length}</b></div></div>
    <div class="grid g2e pad"><div><h3>Recently updated products</h3><div class="list">${x.recent_products.map(p => `<div><div class="t">${esc(p.title)}<div class="s">${esc(p.status)}</div></div><b>${p.totalInventory ?? 0}</b></div>`).join('') || empty('No products')}</div></div>
    <div><h3>Latest orders</h3><div class="list">${x.recent_orders.map(o => `<div><div class="t"><b>${esc(o.name)}</b><div class="s">${esc(o.displayFinancialStatus || '')} · ${esc(o.displayFulfillmentStatus || '')} · ${ago(o.createdAt)}</div></div><b>${esc(money(o))}</b></div>`).join('') || empty(x.orders_error ? 'Orders unavailable' : 'No orders', x.orders_error || '')}</div></div></div>`
    $('#shRef').onclick = () => api('GET', '/shopify/live?refresh=1').then(() => route())
  }).catch(e => { $('#shopLive').innerHTML = `<div class="card-h"><h2>Live from Shopify</h2></div><div class="pad"><div class="alert bad"><span>Shopify is not connected: ${esc(e.message)}</span><button class="btn sm" onclick="nav('setup')">Setup check</button></div></div>` })
} }

PAGES.scan = { title: 'Scan', sub: 'Scan a label to look up a piece and act on it', render() {
  const sc = scanInput('Scan or type a jewel code, then press Enter', async code => {
    await openPiece(code)
    $('#scanIn')?.focus()
  })
  setView(`<div class="card pad">${sc.html}<p class="hint" style="margin-top:10px">Works with USB or Bluetooth scanners (keep this page open) and with your phone camera.</p></div>
  <div class="grid g3" style="margin-top:16px">
    <div class="card pad"><b>Receive</b><p class="mut">Scan a new piece, pick the location, and it becomes available stock.</p></div>
    <div class="card pad"><b>Transfer</b><p class="mut">Create a transfer, scan pieces out, then scan them in at the destination.</p></div>
    <div class="card pad"><b>Sell</b><p class="mut">Scan the exact piece into a Shopify draft order. It is reserved instantly.</p></div></div>`)
  sc.wire()
} }

/* ---------- Products: every variant in Shopify, live ---------- */
PAGES.products = { title: 'Products', sub: 'Live from Shopify: every variant with its jewel code (custom.jewel_code), SKU and stock', async render() {
  const loc = await api('GET', '/shopify/locations'); if (cur !== 'products') return
  const locs = loc.locations
  const money = v => v == null || v === '' ? '<span class="mut">-</span>' : 'Rs ' + Number(v).toLocaleString('en-IN')
  let rows = [], cursor = null, total = 0, q = '', timer, seq = 0
  setView(`<div class="card"><div class="toolbar"><input class="grow" id="pq" placeholder="Search SKU (e.g. BG00044), jewel code, barcode or product name" autocomplete="off"><button class="btn" id="pr">${ic('refresh')} Refresh</button><button class="btn" id="pl">Print barcode labels</button></div>
    <div id="pc" class="hint" style="padding:0 16px 8px"></div><div class="tw" id="pt"></div><div class="pad" id="pm" style="text-align:center"></div></div>`)
  const draw = () => {
    $('#pc').textContent = `${rows.length} shown${total ? ' of ' + total : ''} variants in Shopify${q ? ' matching "' + q + '"' : ''} · live`
    $('#pt').innerHTML = rows.length ? `<table><thead><tr><th></th><th>Product</th><th>Jewel code</th><th>SKU</th><th>Status</th><th class="num">Price</th>${locs.map(l => `<th class="num">${esc(l.name)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="click" style="cursor:pointer" data-v="${esc(r.id.split('/').pop())}">
      <td>${r.image ? `<img src="${esc(r.image)}" alt="" style="width:40px;height:40px;object-fit:cover;border-radius:6px">` : ''}</td>
      <td><b>${esc(r.product.title || r.title)}</b><div class="s">${esc(r.options.map(o => o.value).join(' / '))}</div></td>
      <td class="mono"><b>${esc(r.jewel_code || '')}</b>${r.jewel_code ? '' : '<span class="mut">-</span>'}</td><td class="mono s">${esc(r.sku || '')}</td><td>${badge((r.product.status || '').toLowerCase())}</td><td class="num">${money(r.price)}</td>
      ${locs.map(l => `<td class="num">${r.stock[l.id] ?? '<span class="mut">-</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table>` : empty(q ? 'Nothing found in Shopify' : 'No products in Shopify', q ? `No variant matches "${q}".` : '')
    $('#pm').innerHTML = cursor ? '<button class="btn" id="pmore">Load more</button>' : ''
    if (cursor) $('#pmore').onclick = () => load(true)
  }
  async function load(more) {
    const my = ++seq
    if (!more) { $('#pt').innerHTML = skel(); rows = []; cursor = null }
    const r = await api('GET', `/shopify/products?size=50&q=${encodeURIComponent(q)}${more && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`).catch(e => { if (my === seq) $('#pt').innerHTML = `<div class="alert bad">${ic('alert')}<span>${esc(e.message)}</span></div>`; return null })
    if (!r || my !== seq || cur !== 'products') return
    const have = new Set(rows.map(x => x.id)); rows = rows.concat(r.rows.filter(x => !have.has(x.id)))
    cursor = r.has_next ? r.next_cursor : null; total = r.total; draw()
  }
  $('#pt').onclick = e => { const t = e.target.closest('[data-v]'); if (t) nav('receive/' + t.dataset.v) }
  $('#pq').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); load(false) }, 350) }
  $('#pr').onclick = () => load(false)
  $('#pl').onclick = () => printJewelLabels(rows)
  $('#pq').focus(); load(false)
} }

/* ---------- Receive at Bangalore: live Shopify lookup -> confirm -> Shopify inventory moves Mumbai -> Bangalore ---------- */
PAGES.receive = { title: 'Receive stock', sub: 'Scan a barcode or search a SKU, check the Shopify details, confirm, and the stock is added in Shopify.', async render(arg) {
  const loc = await api('GET', '/shopify/locations')
  if (!$('#rcvPhone')) { const st = document.createElement('style'); st.id = 'rcvPhone'   // phones only: nothing changes on a laptop
    st.textContent = '@media(max-width:860px){#view:has(#rc) .scanbox{flex-wrap:wrap}#view:has(#rc) .scanbox #scanIn{flex:1 1 100%;font-size:17px;padding:14px 14px}#view:has(#rc) .scanbox #scanIn::placeholder{font-size:15px}#view:has(#rc) .scanbox #camBtn{flex:1 1 100%;justify-content:center}#view:has(#rc) #invT{overflow-x:auto}#view:has(#rc) #invT .tbl th,#view:has(#rc) #invT .tbl td{padding:10px 8px;font-size:13px}#view:has(#rc) #invT .tbl th{white-space:nowrap}#view:has(#rc) #rc .row{flex-wrap:wrap}#view:has(#rc) #rc .row .fld{flex:1 1 100%;max-width:none!important}#view:has(#rc) #rc .btn.primary{width:100%;justify-content:center}}'
    document.head.appendChild(st) }
  S.shopLocs = loc.locations; S.shopSuggest = loc.suggested
  const locName = id => (S.shopLocs.find(l => l.id === id) || {}).name || ''
  const money = v => v == null || v === '' ? '<span class="mut">-</span>' : 'Rs ' + Number(v).toLocaleString('en-IN')
  const thumb = (u, s = 64) => u ? `<img src="${esc(u)}" alt="" style="width:${s}px;height:${s}px;object-fit:cover;border-radius:8px;background:#f1f2f6">` : `<div style="width:${s}px;height:${s}px;border-radius:8px;background:#f1f2f6"></div>`

  const sc = scanInput('Scan or type the code, press Enter', q => search(q, 'jewel_code'))
  setView(`<div class="card pad">${sc.html}<p class="hint" style="margin-top:10px">A scan is matched against the <b class="mono">custom.jewel_code</b> variant metafield, then the tag's Gati ID (<b class="mono">custom.gati_id</b>) in Shopify. Works with USB / Bluetooth scanners and the phone camera.</p>
    <div class="row" style="margin-top:14px;align-items:flex-end"><label class="fld grow"><span>Or search by SKU</span><input id="skuIn" placeholder="e.g. BG00001" autocomplete="off"></label><button class="btn" id="skuGo">${ic('search')} Search SKU</button></div></div>
  <div id="rc" style="margin-top:16px"></div><div id="rl" style="margin-top:16px"></div>`)
  sc.wire(); recentReceipts()
  const skuGo = () => { const v = $('#skuIn').value.trim(); if (v) search(v, 'sku') }
  $('#skuGo').onclick = skuGo; $('#skuIn').onkeydown = e => { if (e.key === 'Enter') skuGo() }
  window.__rcSearch = search
  if (arg && /^\d+$/.test(arg)) detail('gid://shopify/ProductVariant/' + arg, null)
  else if (S.pendingQuery) { const pq = S.pendingQuery, pm = S.pendingMode || 'auto'; S.pendingQuery = ''; S.pendingMode = ''; search(pq, pm) }

  async function recentReceipts() {
    const r = await api('GET', '/shopify/receipts').catch(() => null); if (!r || cur !== 'receive') return
    if (!r.available) { $('#rl').innerHTML = `<div class="alert warn">${ic('alert')}<span>Receipt history is off. Run <b>db/migrations/005_shopify_receipts.sql</b> in Supabase to keep a log and block double submits.</span></div>`; return }
    $('#rl').innerHTML = `<div class="card"><div class="card-h"><h2>Recently received</h2></div><div class="list">${r.receipts.map(x => `<div><div class="t"><b>${esc(x.product_title || '')}</b> <span class="mono">${esc(x.sku || '')}</span><div class="s">${x.from_location_name ? esc(x.from_location_name) + ' to ' : 'added at '}${esc(x.to_location_name || '')} · ${esc(x.actor || '')} · ${ago(x.created_at)}</div></div><b>x${x.quantity}</b></div>`).join('') || empty('Nothing received yet')}</div></div>`
  }

  async function search(q, mode = 'auto') {
    const box = $('#rc'); box.innerHTML = skel()
    let r; try { r = await api('GET', '/shopify/lookup?mode=' + mode + '&q=' + encodeURIComponent(q)) } catch (e) { box.innerHTML = `<div class="alert bad">${ic('alert')}<span>${esc(e.message)}</span></div>`; return }
    $('#scanIn')?.focus()
    if (!r.matches.length) {
      const d = r.diag, why = d ? `<div class="hint" style="margin-top:12px;text-align:left"><b>What Shopify returned:</b> ${d.variants_read} variants read; <b>${d.variants_with_code}</b> have a value in <span class="mono">${esc(d.metafield)}</span> (${d.distinct_codes} different codes).${d.variants_with_code ? ` Example codes: <span class="mono">${esc(d.sample_codes.join(', '))}</span>.` : ' <b>None of your variants has a jewel code in this field</b>: check the field name, and that it is a variant metafield.'}${d.similar.length ? ` Similar codes: <span class="mono">${esc(d.similar.join(', '))}</span>.` : ''}</div>` : ''
      box.innerHTML = `<div class="card pad">${empty('Not found in Shopify', mode === 'jewel_code' ? `No variant in Shopify has custom.jewel_code = "${q}".` : mode === 'sku' ? `No variant has a SKU starting with "${q}".` : `Nothing matches "${q}" as a jewel code, barcode or SKU.`)}${why}</div>`; return }
    if (r.matches.length === 1) return detail(r.matches[0].id, r.matched_by)
    box.innerHTML = `<div class="card"><div class="card-h"><h2>${r.matches.length} variants match "${esc(q)}"</h2><span class="s">Pick the one in your hand</span></div><div class="list">${r.matches.map(m => `<div class="click" style="cursor:pointer;gap:12px" data-v="${esc(m.id)}">${thumb(m.image, 48)}<div class="t"><b>${esc(m.product.title || m.title)}</b><div class="s"><span class="mono">${esc(m.sku || '')}</span>${m.jewel_code ? ' · code <span class="mono">' + esc(m.jewel_code) + '</span>' : ''}${m.options.length ? ' · ' + esc(m.options.map(o => o.value).join(' / ')) : ''}</div></div><span>${money(m.price)}</span><b title="Total stock">${m.total_inventory ?? ''}</b></div>`).join('')}</div></div>`
    box.onclick = e => { const c = e.target.closest('[data-v]'); if (c) detail(c.dataset.v) }
  }

  async function detail(id, matchedBy) {
    const box = $('#rc'); box.onclick = null; box.innerHTML = skel()
    let d; try { d = await api('GET', '/shopify/variant?id=' + encodeURIComponent(id)) } catch (e) { box.innerHTML = `<div class="alert bad">${ic('alert')}<span>${esc(e.message)}</span></div>`; return }
    const v = d.variant, p = d.product
    const inv = d.inventory
    const sug = S.shopSuggest || {}
    // metafields: custom.* are the jewellery details (readable names, grouped); everything else (SEO, Google, colour links) sits in a collapsed list
    if (!$('#mfStyle')) { const st = document.createElement('style'); st.id = 'mfStyle'
      st.textContent = '.mfs{padding:0 20px 18px}.mfs h3{margin:18px 0 4px;font-size:14px}.mfr{display:flex;justify-content:space-between;align-items:baseline;gap:18px;padding:9px 0;border-bottom:1px solid #eceef3;font-size:13.5px}.mfr:last-child{border-bottom:0}.mfr>span{color:#6b7280;flex:0 1 55%;overflow-wrap:anywhere}.mfr>b{font-weight:600;text-align:right;flex:1 1 40%;overflow-wrap:anywhere}.mfs details summary{cursor:pointer;color:#6b7280;margin-top:16px;font-size:13px}.mfs details .mfr>span{font-family:ui-monospace,monospace;font-size:12px}'
      document.head.appendChild(st) }
    const rs = n => 'Rs ' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const mfVal = m => { let x = String(m.value ?? '').trim()
      if (/gid:\/\/shopify\//.test(x)) { try { const a = JSON.parse(x); return Array.isArray(a) ? `${a.length} linked value${a.length === 1 ? '' : 's'}` : 'linked value' } catch { return 'linked value' } }
      if (/^\[.*\]$/.test(x)) { try { const a = JSON.parse(x); if (Array.isArray(a)) return a.join(', ') } catch {} }
      x = x.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      if (/^custom\.price_/.test(m.key) && x !== '' && !isNaN(x)) return rs(x)
      return x.length > 160 ? x.slice(0, 160) + '...' : x }
    const mfName = k => k.replace(/^custom\./, '').replace(/^price_/, '').replace(/[._]/g, ' ').replace(/ g$/, ' (g)').replace(/^./, c => c.toUpperCase())
    const mfRow = (m, raw) => `<div class="mfr"><span>${esc(raw ? m.key : mfName(m.key))}</span><b>${esc(mfVal(m))}</b></div>`
    const allMf = [...v.metafields, ...p.metafields].filter(m => m.value !== null && m.value !== '' && m.key !== 'custom.jewel_code')
    const mfPrice = allMf.filter(m => m.key.startsWith('custom.price_'))
    const mfCustom = allMf.filter(m => m.key.startsWith('custom.') && !m.key.startsWith('custom.price_')), mfOther = allMf.filter(m => !m.key.startsWith('custom.'))
    const mfBlock = `<div class="mfs">${mfCustom.length ? `<h3>Jewellery details</h3>${mfCustom.map(m => mfRow(m)).join('')}` : ''}${mfPrice.length ? `<h3>Price breakup</h3>${mfPrice.map(m => mfRow(m)).join('')}` : ''}${mfOther.length ? `<details><summary>Other Shopify fields (${mfOther.length})</summary>${mfOther.map(m => mfRow(m, true)).join('')}</details>` : ''}</div>`
    const invTable = () => `<table class="tbl"><thead><tr><th>Shopify location</th><th class="num">Available</th><th class="num">Committed</th><th class="num">On hand</th></tr></thead><tbody>${inv.map(l => `<tr><td>${esc(l.location_name)}</td><td class="num"><b>${l.available}</b></td><td class="num">${l.committed}</td><td class="num">${l.on_hand}</td></tr>`).join('') || `<tr><td colspan="4" class="mut">Not stocked at any location</td></tr>`}</tbody></table>`
    const opt = (list, sel) => '<option value="">Choose...</option>' + list.map(l => `<option value="${esc(l.id)}" ${l.id === sel ? 'selected' : ''}>${esc(l.name)}</option>`).join('')
    if (!$('#rcvStyle')) { const st = document.createElement('style'); st.id = 'rcvStyle'   // phones: stack the product and the confirm box instead of squeezing them side by side
      st.textContent = '.rcvgrid>*{min-width:0}.rcvgrid .tw{overflow-x:auto}@media(max-width:860px){.rcvgrid{grid-template-columns:minmax(0,1fr)!important}.rcvgrid .kv{grid-template-columns:104px minmax(0,1fr)!important}.rcvgrid .kv>*{min-width:0;overflow-wrap:anywhere}.rcvgrid .card>.pad[style*="display:flex"]{flex-wrap:wrap}}'
      document.head.appendChild(st) }
    box.innerHTML = `<div class="grid g2e rcvgrid" style="align-items:start">
      <div class="card"><div class="pad" style="display:flex;gap:16px">${thumb(v.image || p.images[0], 96)}<div><h2 style="margin:0 0 6px">${esc(p.title)}</h2>${badge((p.status || '').toLowerCase())} <span class="mut">${esc(p.vendor || '')}${p.type ? ' · ' + esc(p.type) : ''}</span>
        <div class="s" style="margin-top:6px">${matchedBy ? 'Matched by ' + esc(matchedBy.replace('_', ' ')) : ''}</div></div></div>
        <dl class="kv pad" style="padding-top:0"><dt>Jewel code</dt><dd class="mono"><b>${esc(v.jewel_code || '-')}</b></dd><dt>SKU</dt><dd class="mono">${esc(v.sku || '-')}</dd><dt>Barcode</dt><dd class="mono">${esc(v.barcode || '-')}</dd><dt>Variant</dt><dd>${esc(v.title)}</dd>
        ${v.options.filter(o => o.name !== 'Title').map(o => `<dt>${esc(o.name)}</dt><dd>${esc(o.value)}</dd>`).join('')}<dt>Price</dt><dd>${money(v.price)}${v.compare_at_price ? ' <s class="mut">' + money(v.compare_at_price) + '</s>' : ''}</dd>
        <dt>Variants</dt><dd>${p.variants_count ?? '-'} on this product</dd>${p.tags.length ? `<dt>Tags</dt><dd>${esc(p.tags.join(', '))}</dd>` : ''}${p.description ? `<dt>Description</dt><dd>${esc(p.description.slice(0, 400))}</dd>` : ''}
        <dt>Shopify</dt><dd><span class="mono s">${esc(v.id.split('/').pop())}</span>${p.url ? ` · <a href="${esc(p.url)}" target="_blank" rel="noopener">View on store</a>` : ''}</dd></dl>${mfBlock}</div>
      <div class="stack"><div class="card"><div class="card-h"><h2>Stock in Shopify</h2><span class="s">live · ${ago(d.fetched_at)}</span></div><div id="invT">${invTable()}</div></div>
      <div class="card pad"><h3 style="margin-bottom:10px">Confirm received and add stock</h3><div id="rcOk"></div>
        <div class="row"><label class="fld"><span>Add stock at (Shopify location)</span><select id="rt">${opt(S.shopLocs, sug.to)}</select></label><label class="fld" style="max-width:110px"><span>Qty received</span><input id="rq" type="number" min="1" step="1" value="1"></label></div>
        <div class="row" style="margin-top:10px"><label class="fld"><span>Also take it out of another location (optional)</span><select id="rf"><option value="">No - just add stock</option>${S.shopLocs.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</select></label></div>
        <div class="row" style="margin-top:14px"><button class="btn primary" id="rgo">Confirm received</button></div>
        <p class="hint" style="margin-top:10px">After you confirm, the quantity is added to this variant at the chosen location in Shopify. Choose a second location only if the piece came out of that location's stock (for example Mumbai).</p></div></div></div>`
    $('#rgo').onclick = () => {
      const from = $('#rf').value, to = $('#rt').value, qty = parseInt($('#rq').value, 10)
      if (!to) return toast('Choose the location that is receiving the stock', 'bad')
      if (from && from === to) return toast('The location to take stock from must differ from the receiving location', 'bad')
      if (!(qty >= 1)) return toast('Enter a quantity of 1 or more', 'bad')
      const rid = (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(36).slice(2)}`
      modal({ title: 'Confirm received and add stock', ok: 'Yes, add stock', body: `<p style="color:var(--ink2)"><b>${esc(p.title)}</b><br><span class="mono">${esc(v.sku || '')}${v.jewel_code ? ' · ' + esc(v.jewel_code) : ''}</span></p>
        <p style="margin-top:12px">Confirm this piece has been received and add <b>${qty}</b> to <b>${esc(locName(to))}</b> in Shopify${from ? `, taking it out of <b>${esc(locName(from))}</b>` : ''}?</p>`,
        onOk: async () => {
          const r = await api('POST', '/shopify/receive', { variant_id: v.id, from_location_id: from || undefined, to_location_id: to, quantity: qty, request_id: rid })
          inv.splice(0, inv.length, ...r.inventory); $('#invT').innerHTML = invTable()
          $('#rcOk').innerHTML = `<div class="alert ok"><span>Received. ${esc(r.to.name || '')}: ${r.to.before} to ${r.to.after}${r.from ? ' · ' + esc(r.from.name || '') + ': ' + r.from.before + ' to ' + r.from.after : ''}</span></div>`
          toast('Stock updated in Shopify', 'ok'); recentReceipts(); $('#scanIn')?.focus()
        } })
    }
  }
} }

PAGES.stock = { title: 'Stock by location (Shopify)', sub: 'Every variant Shopify holds in stock at a location, live from Shopify', async render() {
  const ls = await api('GET', '/shopify/location-stock'); if (cur !== 'stock') return
  const n = x => Number(x || 0).toLocaleString('en-IN')
  setView(`<div class="card"><div class="toolbar"><input class="grow" id="pq" placeholder="Search this location by jewel code, SKU or product"><select id="pl">${ls.locations.map(l => `<option value="${esc(l.id)}">${esc(l.name)}${l.city ? ' (' + esc(l.city) + ')' : ''}: ${n(l.available)} available</option>`).join('')}</select><button class="btn" id="pr">${ic('refresh')} Refresh</button></div>
    <div class="tw"><table><thead><tr><th>Jewel code</th><th>SKU</th><th>Product</th><th class="num">Available</th><th class="num">Committed</th><th class="num">On hand</th></tr></thead><tbody id="pb"></tbody></table></div>
    <div class="tfoot"><span id="pc" class="mut"></span><span class="sp"></span><button class="btn sm hidden" id="pm">Load more</button></div></div>`)
  let cursor = null, rows = []
  const draw = () => {
    const q = $('#pq').value.trim().toLowerCase(), hit = q ? rows.filter(r => [r.jewel_code, r.sku, r.product, r.variant].join(' ').toLowerCase().includes(q)) : rows
    $('#pb').innerHTML = hit.map(r => `<tr><td class="mono"><b>${esc(r.jewel_code || '-')}</b></td><td class="mono mut">${esc(r.sku || '-')}</td><td>${esc(r.product || '')}${r.variant && r.variant !== 'Default Title' ? `<div class="mut sm">${esc(r.variant)}</div>` : ''}</td><td class="num">${n(r.available)}</td><td class="num">${n(r.committed)}</td><td class="num">${n(r.on_hand)}</td></tr>`).join('') || `<tr><td colspan="6" class="mut">${rows.length ? 'No loaded row matches.' : 'No variants have stock at this location.'}</td></tr>`
    $('#pc').textContent = `${rows.length} variant${rows.length === 1 ? '' : 's'} loaded`
  }
  const load = async reset => {
    if (!$('#pl').value) { $('#pb').innerHTML = '<tr><td colspan="6" class="mut">No active locations in Shopify.</td></tr>'; return }
    try {
      if (reset) { cursor = null; rows = []; $('#pb').innerHTML = '<tr><td colspan="6" class="mut">Reading from Shopify...</td></tr>' }
      $('#pm').disabled = true
      const qs = $('#pq').value.trim(), x = await api('GET', `/shopify/location-items?location_id=${encodeURIComponent($('#pl').value)}${qs ? '&q=' + encodeURIComponent(qs) : ''}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`)
      rows = rows.concat(x.rows); cursor = x.cursor; $('#pm').disabled = false; $('#pm').classList.toggle('hidden', !x.has_next); draw()
    } catch (e) { $('#pb').innerHTML = `<tr><td colspan="6"><div class="alert bad"><span>Could not read Shopify: ${esc(e.message)}</span></div></td></tr>` }
  }
  $('#pl').onchange = () => load(true); $('#pr').onclick = () => load(true); $('#pm').onclick = () => load(false); let pt; $('#pq').oninput = () => { clearTimeout(pt); pt = setTimeout(() => load(true), 350) }
  load(true)
}
}


/* ---------- IMS database copy of Shopify stock (table shopify_location_stock): filled by every Receive stock and "Save to IMS database" ---------- */
async function imsStockPanel(box, full) {
  const n = x => Number(x || 0).toLocaleString('en-IN'); let off = 0, q = '', loc = '', timer
  box.innerHTML = `<div class="card-h"><h2>Stock received into IMS (from Shopify)</h2><span class="s">updated on every Receive stock</span></div><div class="pad" id="isBody"><p class="mut">Reading the IMS stock table...</p></div>`
  const body = box.querySelector('#isBody')
  const load = async reset => {
    try {
      if (reset) off = 0
      const x = await api('GET', `/shopify/ims-stock?limit=${full ? 50 : 0}&offset=${off}&stock=1${loc ? '&location_id=' + encodeURIComponent(loc) : ''}${q ? '&q=' + encodeURIComponent(q) : ''}`)
      if (reset || !full) {
        body.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">${x.locations.map(l => `<div class="card pad"><b>${esc(l.name || l.id)}</b><div class="row" style="gap:20px;margin-top:8px"><div><div class="mut sm">Available</div><b style="font-size:20px">${n(l.available)}</b></div><div><div class="mut sm">On hand</div><b style="font-size:20px">${n(l.on_hand)}</b></div></div><div class="mut sm" style="margin-top:6px">${n(l.variants)} variants in stock</div></div>`).join('') || '<p class="mut">Nothing saved yet. Receive some stock, or ask an admin to press "Save to IMS database" on the Locations page.</p>'}</div>`
        if (full) body.insertAdjacentHTML('beforeend', `<div class="row" style="margin:14px 0 8px;gap:10px;align-items:center"><input id="isQ" placeholder="Search jewel code, SKU or product" style="flex:1" autocomplete="off"><select id="isL"><option value="">All locations</option>${x.locations.map(l => `<option value="${esc(l.id)}">${esc(l.name || l.id)}</option>`).join('')}</select></div>
          <div class="tw"><table><thead><tr><th>Jewel code</th><th>SKU</th><th>Product</th><th>Location</th><th class="num">Available</th><th class="num">On hand</th><th>Updated</th></tr></thead><tbody id="isRows"></tbody></table></div><div style="margin-top:10px"><span class="mut sm" id="isInfo"></span> <button class="btn sm hidden" id="isMore">Load more</button></div>`)
        if (full) box._search = v => { q = v; const i = $('#isQ'); if (i) i.value = v; clearTimeout(timer); timer = setTimeout(() => load2(true), 300) }
        if (full) { $('#isQ').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); load2(true) }, 300) }; $('#isL').onchange = e => { loc = e.target.value; load2(true) }; $('#isMore').onclick = () => load2(false) }
      }
      if (full) { const keep = !reset; draw(x, keep) }
    } catch (e) { body.innerHTML = `<div class="alert bad"><span>${esc(e.message)}</span></div>` }
  }
  const draw = (x, keep) => {
    const rows = $('#isRows'); if (!rows) return
    const html = x.rows.map(r => `<tr><td class="mono"><b>${esc(r.jewel_code || '-')}</b></td><td class="mono mut">${esc(r.sku || '-')}</td><td>${esc(r.product_title || '')}${r.variant_title && r.variant_title !== 'Default Title' ? `<div class="mut sm">${esc(r.variant_title)}</div>` : ''}</td><td>${esc(r.location_name || '')}</td><td class="num">${n(r.available)}</td><td class="num">${n(r.on_hand)}</td><td class="mut">${r.updated_at ? new Date(r.updated_at).toLocaleString('en-IN') : ''}</td></tr>`).join('')
    rows.innerHTML = (keep ? rows.innerHTML : '') + (html || (keep ? '' : '<tr><td colspan="7" class="mut">Nothing matches.</td></tr>'))
    off += x.rows.length; $('#isMore').classList.toggle('hidden', !x.has_next); $('#isInfo').textContent = `${x.total} variant-location row${x.total === 1 ? '' : 's'}`
  }
  const load2 = async reset => { try { if (reset) off = 0
    const x = await api('GET', `/shopify/ims-stock?limit=50&offset=${off}&stock=1${loc ? '&location_id=' + encodeURIComponent(loc) : ''}${q ? '&q=' + encodeURIComponent(q) : ''}`); draw(x, !reset) } catch (e) { toast(e.message, 'bad') } }
  await load(true)
}

// Every column of inventory_pieces is shown (also columns you added yourself in Supabase). Known ones get a friendly name and order.
const PIECE_COLS = [['jewelcode', 'Jewel code'], ['status', 'Status'], ['location_id', 'Location'], ['variant_sku', 'Variant SKU'], ['title', 'Title'], ['design_code', 'Design code'],
  ['category', 'Category'], ['gross_wt_grams', 'Gross wt (g)'], ['net_wt_grams', 'Net wt (g)'], ['diamond_wt_carats', 'Diamond (ct)'], ['diamond_pcs', 'Diamond pcs'], ['metal_quality', 'Metal quality'],
  ['metal_tone', 'Metal tone'], ['variant_price', 'Price'], ['certificate_no', 'Certificate'], ['code_status', 'Code status'], ['gati_id', 'Gati ID'], ['gati_ref', 'Gati ref'], ['tag_barcode', 'Tag barcode'],
  ['ppl_code', 'PPL code'], ['po_code', 'PO code'], ['order_id', 'Order'], ['held_for', 'Held for'], ['held_order_ref', 'Held ref'], ['held_since', 'Held since'], ['reserved_draft_id', 'Draft order'],
  ['reserved_until', 'Reserved until'], ['transfer_id', 'Transfer'], ['product_class', 'Product class'], ['class_physical', 'Physical'], ['shopify_product_id', 'Shopify product'], ['shopify_variant_id', 'Shopify variant'],
  ['received_at', 'Received at'], ['received_by', 'Received by'], ['qr_printed_at', 'QR printed'], ['created_at', 'Created'], ['updated_at', 'Updated'], ['id', 'ID']]
const PIECE_LABEL = Object.fromEntries(PIECE_COLS)
const colLabel = k => PIECE_LABEL[k] || k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
const pieceCell = (k, v) => {
  if (v === null || v === undefined || v === '') return '<span class="mut">-</span>'
  if (k === 'status' || k === 'code_status') return badge(v)
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  if (typeof v === 'object') return `<span class="mono sm">${esc(JSON.stringify(v)).slice(0, 80)}</span>`
  if (/(_at|_since|_until)$/.test(k) && !isNaN(Date.parse(v))) return `<span class="mut">${fdate(v)}</span>`
  const t = String(v)
  return t.length > 40 ? `<span title="${esc(t)}">${esc(t.slice(0, 38))}…</span>` : esc(t)
}
PAGES.pieces = { title: 'Pieces (IMS database)', sub: 'Every piece and every column of your Supabase inventory_pieces table', render(arg) {
  const PAGE = 50; let page = 0, last = [], total = 0, tab = ['allocated', 'sold', 'pending_receipt', 'in_transit', 'hold', 'repair', 'returned_qc', 'locked', 'missing'].includes(arg) ? arg : 'available'
  const TABS = [['available', 'Available'], ['allocated', 'Allocated'], ['sold', 'Sold'], ['pending_receipt', 'Pending receipt'], ['in_transit', 'In transit'], ['hold', 'On hold'], ['repair', 'Repair'], ['returned_qc', 'Returned (QC)'], ['locked', 'Buy plan'], ['missing', 'Missing'], ['', 'All']]
  let hidden; try { hidden = new Set(JSON.parse(localStorage.getItem('ims.pieceColsHidden') || '[]')) } catch (_) { hidden = new Set() }
  let allCols = PIECE_COLS.map(c => c[0])
  setView(`<div class="card"><div class="tabs" id="tabs">${TABS.map(([v, l]) => `<button data-v="${v}" class="${v === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="toolbar"><input class="grow" id="q" placeholder="Search jewel code, SKU, design, certificate, Gati ID"><select id="lc">${locOpts('', true)}</select><button class="btn" id="cols">${ic('list')} Columns</button><button class="btn" id="ex">${ic('download')} Export all</button><button class="btn" id="pl">${ic('print')} Labels</button></div>
    <div class="tw wide"><table class="allcols"><thead><tr id="th"></tr></thead><tbody id="tb"></tbody></table></div>
    <div class="tfoot"><span id="cnt"></span><span class="sp"></span><span id="pg"></span></div></div>`)
  const shown = () => allCols.filter(k => !hidden.has(k))
  const drawTable = () => {
    const cols = shown()
    $('#th').innerHTML = cols.map(k => `<th class="${/wt_|carats|pcs|price/.test(k) ? 'num' : ''}">${esc(colLabel(k))}</th>`).join('')
    $('#tb').innerHTML = last.map(p => `<tr class="click" data-c="${esc(p.jewelcode)}">${cols.map(k => `<td class="${k === 'jewelcode' ? 'mono' : ''} ${/wt_|carats|pcs|price/.test(k) ? 'num' : ''} ${/sku|_id$|ref|barcode/.test(k) ? 'mono sm' : ''}">${k === 'jewelcode' ? `<b>${esc(p.jewelcode)}</b>` : pieceCell(k, p[k])}</td>`).join('')}</tr>`).join('')
      || `<tr><td colspan="${cols.length}">${empty('No pieces found', 'Not an IMS piece. The list above (Stock received into IMS) searches your Shopify stock with the same text.')}</td></tr>`
  }
  const load = () => run(async () => {
    const qs = new URLSearchParams({ q: $('#q').value, status: tab, location: $('#lc').value, limit: PAGE, offset: page * PAGE });[...qs].forEach(([k, v]) => !v && qs.delete(k))
    const r = await api('GET', '/pieces?' + qs); last = r.pieces; total = r.total
    // add any column your table has that IMS does not know about (so nothing in Supabase is hidden)
    for (const p of last) for (const k of Object.keys(p)) if (!allCols.includes(k)) allCols.push(k)
    const have = new Set(last.flatMap(p => Object.keys(p)))
    if (last.length) allCols = allCols.filter(k => have.has(k))      // drop known columns your table does not have
    drawTable()
    $('#cnt').textContent = `${total} result${total === 1 ? '' : 's'} · ${shown().length} of ${allCols.length} columns`
    const pages = Math.max(1, Math.ceil(total / PAGE))
    $('#pg').innerHTML = pages > 1 ? `<button class="btn sm" id="pv" ${page ? '' : 'disabled'}>Previous</button> &nbsp;Page ${page + 1} of ${pages}&nbsp; <button class="btn sm" id="nx" ${page + 1 >= pages ? 'disabled' : ''}>Next</button>` : ''
    if ($('#pv')) { $('#pv').onclick = () => { page--; load() }; $('#nx').onclick = () => { page++; load() } }
  })
  const reset = () => { page = 0; load() }
  $('#tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.v; document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b)); reset() }
  $('#lc').onchange = reset; let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(reset, 300) }
  $('#pl').onclick = () => last.length && printLabels(last.map(p => p.jewelcode))
  $('#cols').onclick = () => {
    modal({ title: 'Columns to show', ok: 'Apply', wide: true, body: `<div class="row" style="margin-bottom:10px"><button type="button" class="btn sm" id="cAll">Show all</button><button type="button" class="btn sm" id="cMin">Only the main ones</button></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:6px 14px">${allCols.map(k => `<label class="row" style="gap:8px;align-items:center;flex:none"><input type="checkbox" data-col="${esc(k)}" ${hidden.has(k) ? '' : 'checked'} ${k === 'jewelcode' ? 'disabled' : ''}> ${esc(colLabel(k))}</label>`).join('')}</div>`,
      onOk: () => { hidden = new Set([...document.querySelectorAll('[data-col]')].filter(x => !x.checked).map(x => x.dataset.col))
        try { localStorage.setItem('ims.pieceColsHidden', JSON.stringify([...hidden])) } catch (_) {}
        drawTable(); $('#cnt').textContent = `${total} result${total === 1 ? '' : 's'} · ${shown().length} of ${allCols.length} columns` } })
    const MAIN = ['jewelcode', 'status', 'location_id', 'variant_sku', 'gross_wt_grams', 'net_wt_grams', 'diamond_wt_carats', 'updated_at']
    $('#cAll').onclick = () => document.querySelectorAll('[data-col]').forEach(x => { x.checked = true })
    $('#cMin').onclick = () => document.querySelectorAll('[data-col]').forEach(x => { x.checked = MAIN.includes(x.dataset.col) })
  }
  // Export every matching piece (all pages) with every column
  $('#ex').onclick = () => run(async () => {
    const base = new URLSearchParams({ q: $('#q').value, status: tab, location: $('#lc').value });[...base].forEach(([k, v]) => !v && base.delete(k))
    const rows = []
    for (let off = 0; off < 20000; off += 200) {
      const r = await api('GET', `/pieces?${base}&limit=200&offset=${off}`); rows.push(...r.pieces)
      if (r.pieces.length < 200) break
    }
    const cols = [...new Set([...allCols, ...rows.flatMap(p => Object.keys(p))])]
    download(`pieces-${tab || 'all'}-${new Date().toISOString().slice(0, 10)}.csv`, [cols.join(','), ...rows.map(p => cols.map(c => csvCell(typeof p[c] === 'object' && p[c] !== null ? JSON.stringify(p[c]) : p[c])).join(','))].join('\n'))
    toast(`Exported ${rows.length} pieces with ${cols.length} columns`, 'ok')
  })
  $('#tb').onclick = e => { const tr = e.target.closest('tr[data-c]'); if (tr) openPiece(tr.dataset.c) }
  $('#view').insertAdjacentHTML('afterbegin', '<div class="card" id="imsRecv" style="margin-bottom:16px"></div>'); imsStockPanel($('#imsRecv'), true); $('#q').addEventListener('input', e => { const bx = $('#imsRecv'); if (bx && bx._search) bx._search(e.target.value.trim()) })
  load()
} }
PAGES.codes = { title: 'Jewel codes', sub: 'Every jewel code saved on your Shopify variants', async render() {
  setView(`<div class="card" style="margin-bottom:16px"><div class="card-h"><h2>Jewel codes in Shopify (live)</h2><button class="btn sm" id="shRef">Refresh from Shopify</button></div><div class="pad"><div id="shKpi" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))"></div>
    <div class="row" style="margin:14px 0 8px;align-items:center;gap:10px"><input id="shQ" placeholder="Search a jewel code or SKU" style="flex:1" autocomplete="off"><span class="mut sm" id="shInfo"></span></div>
    <div class="tw"><table><thead><tr><th>Jewel code</th><th class="num">Variants</th><th>Example SKUs</th></tr></thead><tbody id="shRows"><tr><td colspan="3" class="mut">Loading from Shopify...</td></tr></tbody></table></div>
    <div style="margin-top:10px"><button class="btn sm hidden" id="shMore">Load more</button></div></div></div>`)
  {   // live Shopify jewel codes: counts + searchable list (read-only)
    let off = 0, q = '', timer
    const rows = $('#shRows'), more = $('#shMore')
    const load = async (reset, refresh) => {
      try {
        if (reset) { off = 0; rows.innerHTML = '<tr><td colspan="3" class="mut">Loading from Shopify...</td></tr>' }
        const x = await api('GET', `/shopify/jewel-codes?limit=100&offset=${off}&q=${encodeURIComponent(q)}${refresh ? '&refresh=1' : ''}`)
        $('#shKpi').innerHTML = kpi('Variants in Shopify', x.variants_total, 'all products') + kpi('With a jewel code', x.variants_with_code, x.metafield) + kpi('Without a jewel code', x.variants_without_code, 'check these in Shopify', x.variants_without_code ? 'bad' : '') + kpi('Different codes', x.distinct_codes, `${x.gati_products} products have a Gati ID`)
        const html = x.rows.map(r => `<tr class="click" style="cursor:pointer" data-code="${esc(r.code)}" title="Open this jewel code"><td class="mono"><b style="text-decoration:underline">${esc(r.code)}</b></td><td class="num">${r.variants}</td><td class="mono mut">${r.skus.length ? esc(r.skus.join(', ')) + (r.variants > r.skus.length ? ' ...' : '') : '<span class="mut">no SKU on this variant</span>'}</td></tr>`).join('')
        rows.innerHTML = (reset ? '' : rows.innerHTML) + html || '<tr><td colspan="3" class="mut">No jewel code matches.</td></tr>'
        if (reset && !x.rows.length) rows.innerHTML = '<tr><td colspan="3" class="mut">No jewel code matches.</td></tr>'
        off += x.rows.length; more.classList.toggle('hidden', !x.has_next)
        $('#shInfo').textContent = `${x.total} code${x.total === 1 ? '' : 's'} · read from Shopify ${new Date(x.read_at).toLocaleTimeString()}`
      } catch (e) { rows.innerHTML = `<tr><td colspan="3" class="mut">Could not read Shopify: ${esc(e.message)}</td></tr>` }
    }
    $('#shQ').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); load(true) }, 300) }
    rows.onclick = e => { const t = e.target.closest('[data-code]'); if (t) { S.pendingQuery = t.dataset.code; S.pendingMode = 'jewel_code'; nav('receive') } }   // open the variant(s) with this jewel code
    more.onclick = () => load(false); $('#shRef').onclick = () => load(true, true)
    load(true)
  }
} }

PAGES.locations = { title: 'Locations', sub: 'Stock held in Shopify at each location', async render() {
  setView(`<div class="card" style="margin-bottom:16px"><div class="card-h"><h2>Stock in Shopify, by location (live)</h2><span>${isAdmin() ? '<button class="btn sm" id="shlSave">Save to IMS database</button> ' : ''}<button class="btn sm" id="shlRef">Refresh from Shopify</button></span></div>
    <div class="pad" id="shLoc"><p class="mut">Reading every location from Shopify...</p></div></div>
  ${isAdmin() ? `<div class="card" style="margin-bottom:16px"><div class="card-h"><h2>Shopify location mapping</h2></div><div class="tw"><table><thead><tr><th>IMS location</th><th>Shopify location</th><th></th></tr></thead><tbody>${S.locations.map(l => `<tr><td><b>${esc(l.location_id)}</b><div class="mut sm">${esc(l.location_name || '')}</div></td><td><select data-map="${esc(l.location_id)}" data-cur="${esc(l.shopify_location_id || '')}" style="min-width:230px"><option value="">${l.shopify_location_id ? esc(l.shopify_location_id) : 'Loading Shopify locations...'}</option></select></td><td style="text-align:right"><button class="btn sm" data-edit="${esc(l.location_id)}">Settings</button></td></tr>`).join('')}</tbody></table></div></div>` : ''}`)
  {   // live Shopify stock per location (read-only)
    const box = $('#shLoc'), n = x => Number(x || 0).toLocaleString('en-IN')
    const load = async refresh => {
      try {
        box.innerHTML = '<p class="mut">Reading every location from Shopify...</p>'
        const x = await api('GET', '/shopify/location-stock' + (refresh ? '?refresh=1' : ''))
        box.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(250px,1fr))">${x.locations.map(l => `<div class="card pad"><b style="font-size:16px">${esc(l.name)}</b>
          <div class="mut sm" style="margin:2px 0 12px">${esc(l.city || '')}${l.ims_location ? `${l.city ? ' · ' : ''}IMS: ${esc(l.ims_location)}` : ''}</div>
          <div class="row" style="gap:22px"><div><div class="mut sm">Available</div><b style="font-size:22px">${n(l.available)}</b></div><div><div class="mut sm">Committed</div><b style="font-size:22px">${n(l.committed)}</b></div><div><div class="mut sm">On hand</div><b style="font-size:22px">${n(l.on_hand)}</b></div></div>
          <div class="mut sm" style="margin:10px 0 12px">${n(l.variants_stocked)} variants in stock · ${n(l.variants_tracked)} tracked here</div>
          <button class="btn sm" data-shl="${esc(l.id)}" data-name="${esc(l.name)}">View variants</button></div>`).join('') || '<p class="mut">No active locations in Shopify.</p>'}</div>
          <p class="mut sm" style="margin-top:10px">Read from Shopify ${new Date(x.read_at).toLocaleTimeString()}. Numbers are cached for 2 minutes; use Refresh for the latest.</p>`
        document.querySelectorAll('select[data-map]').forEach(sel => {   // admin: choose which Shopify location each IMS location is
          const cur = sel.dataset.cur
          sel.innerHTML = '<option value="">Not mapped</option>' + x.locations.map(l => `<option value="${esc(l.id)}"${l.id === cur ? ' selected' : ''}>${esc(l.name)}${l.city ? ' (' + esc(l.city) + ')' : ''}</option>`).join('')
          if (cur && !x.locations.some(l => l.id === cur)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(cur)}" selected>${esc(cur)}</option>`)
          sel.onchange = async () => {
            try { await api('PATCH', '/locations/' + encodeURIComponent(sel.dataset.map), { shopify_location_id: sel.value || null }); sel.dataset.cur = sel.value
              const l = S.locations.find(z => z.location_id === sel.dataset.map); if (l) l.shopify_location_id = sel.value || null
              toast(sel.value ? 'Mapped to ' + sel.selectedOptions[0].text : 'Mapping removed', 'ok') }
            catch (e) { toast(e.message, 'bad'); sel.value = sel.dataset.cur }
          }
        })
      } catch (e) { box.innerHTML = `<div class="alert bad"><span>Could not read Shopify: ${esc(e.message)}</span></div>` }
    }
    $('#shlRef').onclick = () => load(true)
    if ($('#shlSave')) $('#shlSave').onclick = async ev => {   // admin: copy all Shopify stock into the IMS table shopify_location_stock
      const btn = ev.currentTarget; btn.disabled = true; btn.textContent = 'Saving...'
      try { const r = await api('POST', '/shopify/location-stock/sync', {}); toast(`Saved ${r.saved} stock rows from ${r.locations.length} locations`, 'ok') }
      catch (e) { toast(e.message, 'bad') }
      btn.disabled = false; btn.textContent = 'Save to IMS database'
    }
    box.onclick = e => {
      const b = e.target.closest('[data-shl]'); if (!b) return
      let cursor = null
      modal({ title: `${b.dataset.name}: variants in stock (Shopify)`, noFoot: true, wide: true, body: '<div class="tw"><table><thead><tr><th>SKU</th><th>Jewel code</th><th>Product</th><th class="num">Available</th><th class="num">On hand</th></tr></thead><tbody id="shlRows"></tbody></table></div><div style="margin-top:10px"><button class="btn sm hidden" id="shlMore">Load more</button></div><p class="mut sm" id="shlNote" style="margin-top:8px"></p>' })
      const more = async () => {
        const rows = $('#shlRows'), mb = $('#shlMore'); if (!rows) return
        try {
          mb.disabled = true
          const x = await api('GET', `/shopify/location-items?location_id=${encodeURIComponent(b.dataset.shl)}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`)
          rows.insertAdjacentHTML('beforeend', x.rows.map(r => `<tr><td class="mono">${esc(r.sku || '-')}</td><td class="mono">${esc(r.jewel_code || '-')}</td><td style="min-width:150px">${esc(r.product || '')}${r.variant && r.variant !== 'Default Title' && r.variant !== r.product ? `<div class="mut sm">${esc(r.variant)}</div>` : ''}</td><td class="num"><b>${n(r.available)}</b></td><td class="num">${n(r.on_hand)}</td></tr>`).join(''))
          cursor = x.cursor; mb.disabled = false; mb.classList.toggle('hidden', !x.has_next)
          if (!rows.children.length) $('#shlNote').textContent = 'No variants have stock at this location.'
        } catch (e) { toast(e.message, 'bad') }
      }
      $('#shlMore').onclick = more; more()
    }
    load(false)
  }
  $('#view').onclick = e => {
    const v = e.target.closest('[data-view]'), ed = e.target.closest('[data-edit]')
    if (v) { nav('pieces'); setTimeout(() => { $('#lc').value = v.dataset.view; $('#lc').onchange() }, 120) }
    if (ed) { const l = S.locations.find(x => x.location_id === ed.dataset.edit)
      modal({ title: `${l.location_id} settings`, wide: 1, ok: 'Save', body: fld('Name', 'name', { value: l.location_name }) + fld('Shopify location ID', 'sid', { value: l.shopify_location_id, ph: 'gid://shopify/Location/123456789', hint: 'Needed for stock sync. Use "Find in Shopify" to list your IDs.' }) + `<button class="btn sm" id="fl" type="button">Find in Shopify</button><pre id="flo" class="hidden"></pre>` + fld('Fulfils online orders', 'online', { options: `<option value="1" ${l.fulfils_online ? 'selected' : ''}>Yes</option><option value="0" ${l.fulfils_online ? '' : 'selected'}>No</option>` }),
        onOk: v => api('PATCH', '/locations/' + encodeURIComponent(l.location_id), { location_name: v.name, shopify_location_id: v.sid || null, fulfils_online: v.online === '1' }).then(async () => { S.locations = (await api('GET', '/locations')).locations; toast('Saved', 'ok'); route() }) })
      $('#fl').onclick = () => run(async () => { const x = await api('GET', '/locations/shopify'); const o = $('#flo'); o.classList.remove('hidden'); o.textContent = x.shopify_locations.map(s => `${s.id}   ${s.name}`).join('\n') }) }
  }
} }

PAGES.transfers = { title: 'Transfers', sub: 'Move pieces between locations with scan-out and scan-in', async render(id) {
  if (id) return transferDetail(id)
  const r = await api('GET', '/transfers')
  setView(`<div class="card"><div class="card-h"><h2>All transfers</h2><button class="btn primary" id="nt">${ic('plus')} New transfer</button></div><div class="tw"><table><thead><tr><th>Transfer</th><th>Route</th><th class="num">Pieces</th><th>Style no</th><th>Reason</th><th>Status</th><th>Created</th></tr></thead><tbody>
  ${r.transfers.map(t => { const st = t.style_nos || [], shown = st.slice(0, 4).join(', ') + (st.length > 4 ? ` +${st.length - 4} more` : '')
    return `<tr class="click" data-t="${t.id}"><td class="mono"><b>${esc(t.transfer_no)}</b></td><td>${esc(t.from_location)} &rarr; ${esc(t.to_location)}</td><td class="num">${t.piece_count ?? '-'}</td><td class="mono sm" title="${esc(st.join(', '))}">${st.length ? esc(shown) : '<span class="mut">no pieces yet</span>'}</td><td>${reasonTag(t)}${t.customer_name ? `<div class="mut sm">for ${esc(t.customer_name)}${t.order_ref ? ' · ' + esc(t.order_ref) : ''}</div>` : ''}</td><td>${badge(t.status)}</td><td class="mut">${fdate(t.created_at)}</td></tr>` }).join('') || `<tr><td colspan="7">${empty('No transfers yet', 'Create one to move pieces between locations.')}</td></tr>`}</tbody></table></div></div>`)
  $('#tb, tbody').onclick = e => { const tr = e.target.closest('tr[data-t]'); if (tr) nav('transfers/' + tr.dataset.t) }
  $('#nt').onclick = () => {
    let chosen = () => []
    modal({ title: 'New transfer', ok: 'Create transfer', wide: true, body: transferFields() + piecePicker(),
      onOk: async v => {
        const r = await createTransfer(v, chosen())
        toast(r.added.length ? `Transfer created with ${r.added.length} piece(s)` : 'Transfer created - scan pieces to add them', 'ok')
        if (r.errors.length) setTimeout(() => toast(`${r.errors.length} piece(s) not added: ${r.errors.map(e => `${e.jewelcode}: ${e.error}`).join(' · ')}`, 'bad'), 600)
        closeLayer(); nav('transfers/' + r.transfer.id); return false } })
    chosen = wirePiecePicker(); wireTransferFields() }
} }
async function transferDetail(id) {
  const r = await api('GET', '/transfers/' + id), t = r.transfer, draft = t.status === 'draft', moving = ['in_transit', 'partially_received'].includes(t.status)
  const sc = scanInput(draft ? `Scan pieces to pack (at ${t.from_location})` : `Scan pieces to receive (at ${t.to_location})`, code => run(async () => {
    const dmg = !draft && $('#dmg')?.checked, note = $('#dmgNote')?.value.trim()
    const x = await api('POST', `/transfers/${id}/${draft ? 'items' : 'receive'}`, { jewelcode: code, ...(dmg ? { condition: 'damaged', condition_note: note } : {}) })
    const p = x.piece || {}, style = p.design_code || String(p.variant_sku || '').split('|')[0]
    toast(`${draft ? 'Added' : dmg ? 'Received as DAMAGED (repair):' : 'Received'} ${p.jewelcode || code}${style ? ' · style ' + style : ''}`, dmg ? 'bad' : 'ok'); route() }))
  const recd = r.items.filter(i => i.status === 'received').length
  setView(`<p style="margin-bottom:12px"><a href="#transfers" style="color:var(--ink2);text-decoration:none">&larr; All transfers</a></p>
  <div class="card pad"><div class="row" style="align-items:center"><div><h2 style="font-size:18px" class="mono">${esc(t.transfer_no)}</h2><div class="mut">${esc(t.from_location)} &rarr; ${esc(t.to_location)} · created by ${esc(t.created_by || '-')}</div><div style="margin-top:6px">${reasonTag(t)}${t.customer_name ? ` <b>for ${esc(t.customer_name)}</b>${t.order_ref ? ` <span class="mut">· order ${esc(t.order_ref)}</span>` : ''}` : ''}</div></div><span class="sp"></span>${badge(t.status)}
  <button class="btn" id="chal">${ic('print')} ${t.challan_no ? 'Challan ' + esc(t.challan_no) : 'Preview challan'}</button>
  ${draft ? `<button class="btn danger" id="canc">Cancel transfer</button><button class="btn primary" id="disp">Confirm dispatch</button>` : ''}${moving ? `<button class="btn" id="closeT">Confirm partial receipt</button>` : ''}</div>${t.close_note ? `<div class="alert warn" style="margin:12px 0 0">Closed by ${esc(t.closed_by || '-')}: ${esc(t.close_note)}</div>` : ''}
  ${t.reason === 'repair' ? `<div class="kv2" style="margin-bottom:0"><div><small>Kind of repair</small><b>${esc(REPAIR_LABEL[t.repair_type] || 'Not recorded')}</b></div><div><small>Karigar / vendor</small><b>${esc(t.repair_vendor || '-')}</b></div><div><small>Expected back</small><b>${esc(t.repair_expected_date || '-')}</b></div><div><small>Estimated cost</small><b>${t.repair_estimated_cost != null ? '₹ ' + Number(t.repair_estimated_cost).toLocaleString('en-IN') : '-'}</b></div></div>${t.repair_details ? `<p style="margin:10px 0 0"><b>What needs fixing:</b> ${esc(t.repair_details)}</p>` : ''}` : ''}${t.notes ? `<p class="mut" style="margin:8px 0 0">Notes: ${esc(t.notes)}</p>` : ''}</div>
  ${draft || moving ? `<div class="card pad" style="margin-top:16px">${sc.html}${moving ? `<div class="row" style="margin-top:10px;align-items:center"><label class="row" style="gap:6px;align-items:center;flex:none"><input type="checkbox" id="dmg"> Next scan is <b>damaged</b></label><input id="dmgNote" placeholder="What is damaged? (needed when damaged is ticked)" style="flex:1"></div><p class="hint" style="margin-top:8px">${recd} of ${r.items.length} received · ${esc(REASON_HINT[t.reason || 'stock_move'])} Damaged pieces arrive as repair.</p>` : ''}</div>` : ''}
  <div class="card" style="margin-top:16px"><div class="card-h"><h2>Pieces (${r.items.length})</h2></div><div class="tw"><table><thead><tr><th>Jewel code</th><th>Style no</th><th>Variant SKU</th><th class="num">${t.reason === 'repair' ? 'Gross g (sent)' : 'Gross wt'}</th><th class="num">${t.reason === 'repair' ? 'Net g (sent)' : 'Net wt'}</th><th class="num">Diamond</th><th>Status</th><th>Scanned out</th><th>Scanned in</th><th></th></tr></thead><tbody>
  ${r.items.map(i => `<tr><td class="mono"><b>${esc(i.jewelcode)}</b>${i.title ? `<div class="mut sm">${esc(i.title)}</div>` : ''}${i.item_note ? `<div class="sm" style="color:var(--bad)">Fix: ${esc(i.item_note)}</div>` : ''}</td><td class="mono"><b>${esc(i.style_no || '-')}</b></td><td class="mono sm">${esc(i.variant_sku || '-')}</td><td class="num">${i.gross_wt_out ?? i.gross_wt_grams ?? '-'}</td><td class="num">${i.net_wt_out ?? i.net_wt_grams ?? '-'}</td><td class="num">${i.diamond_wt_out ?? i.diamond_wt_carats ?? '-'}</td><td>${badge(i.status)}${i.condition === 'damaged' ? ` ${badge('damaged')}<div class="mut sm">${esc(i.condition_note || '')}</div>` : ''}</td><td class="mut">${fdate(i.scanned_out_at)}</td><td class="mut">${fdate(i.scanned_in_at)}</td><td style="text-align:right">${draft ? `<button class="btn sm danger" data-rm="${esc(i.jewelcode)}">Remove</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="5">${empty('No pieces yet', 'Scan pieces above to add them.')}</td></tr>`}</tbody></table></div></div>`)
  if (draft || moving) sc.wire()
  $('#chal').onclick = () => printChallan(id)
  if (moving) $('#closeT').onclick = () => { const left = r.items.filter(i => i.status === 'in_transit').length
    modal({ title: 'Confirm partial receipt', ok: left ? `Record ${left} missing` : 'Close transfer', danger: !!left,
      body: `<p class="mut" style="margin-bottom:12px">${left ? `<b>${left} piece(s)</b> were not scanned in. They will be recorded as <b>missing</b> (not for sale) and the challan shows them as missing.` : 'Every piece was scanned in.'}</p>` + fld('Note', 'note', { ph: 'e.g. not in the parcel, courier informed', req: !!left }),
      onOk: v => api('POST', `/transfers/${id}/close`, { note: v.note }).then(x => { toast(x.missing.length ? `${x.missing.length} piece(s) recorded missing` : 'Transfer closed', x.missing.length ? 'bad' : 'ok'); route() }) }) }
  $('#view').onclick = e => { const rm = e.target.closest('[data-rm]'); if (rm) run(async () => { await api('DELETE', `/transfers/${id}/items/${encodeURIComponent(rm.dataset.rm)}`); route() }) }
  if (draft) { $('#disp').onclick = () => confirmBox('Dispatch transfer?', `All ${r.items.length} scanned pieces will be marked in transit.`, 'Confirm dispatch', () => api('POST', `/transfers/${id}/dispatch`).then(() => { toast('Dispatched', 'ok'); route() }))
    $('#canc').onclick = () => confirmBox('Cancel this transfer?', 'Scanned pieces go back to available stock.', 'Cancel transfer', () => api('POST', `/transfers/${id}/cancel`).then(() => nav('transfers')), true) }
}

PAGES.sales = { title: 'Draft orders', sub: 'Scan exact pieces into Shopify draft orders', async render() {
  const r = await api('GET', '/sales/drafts')
  const sc = scanInput('Scan a piece to add to a draft order', code => run(async () => { const x = await api('POST', '/sales/drafts/scan', { jewelcode: code, draft_id: $('#dsel').value || undefined }); toast(`${x.jewelcode} added to ${x.draft_name}`, 'ok'); route() }))
  setView(`<div class="card pad"><div class="row"><label class="fld" style="max-width:260px"><span>Add to</span><select id="dsel"><option value="">New draft order</option>${r.drafts.map(d => `<option value="${d.draft_id}">${esc(d.draft_name)} (${d.pieces.length} pieces)</option>`).join('')}</select></label><div style="flex:3;min-width:260px">${sc.html}</div></div></div>
  <div class="grid g2e" style="margin-top:16px">${r.drafts.map(d => `<div class="card"><div class="card-h"><h2>${esc(d.draft_name)}</h2>${badge(d.status)}</div>
    <div class="list">${d.pieces.map(p => `<div><div class="t"><b class="mono">${esc(p.jewelcode)}</b><div class="s mono">${esc(p.variant_sku)} · reserved until ${fdate(p.reserved_until)}</div></div><button class="btn sm danger" data-rm="${d.draft_id}|${esc(p.jewelcode)}">Remove</button></div>`).join('') || '<div class="mut">No pieces</div>'}</div>
    <div class="tfoot"><button class="btn danger sm" data-cancel="${d.draft_id}">Cancel draft</button><span class="sp"></span><button class="btn primary sm" data-done="${d.draft_id}">Complete order</button></div></div>`).join('')}</div>
  ${r.drafts.length ? '' : `<div class="card" style="margin-top:16px">${empty('No open draft orders', 'Scan a piece above to start one.')}</div>`}`)
  sc.wire()
  $('#view').onclick = e => { const d = e.target.closest('button')?.dataset || {}
    if (d.rm) { const [id, c] = d.rm.split('|'); run(async () => { await api('POST', `/sales/drafts/${id}/remove`, { jewelcode: c }); route() }, 'Removed') }
    if (d.done) confirmBox('Complete this draft order?', 'It becomes a Shopify order with payment pending and the pieces are allocated to it.', 'Complete order', () => api('POST', `/sales/drafts/${d.done}/complete`, { payment_pending: true }).then(x => { toast(`Order ${x.order_name} created`, 'ok'); route() }))
    if (d.cancel) confirmBox('Cancel this draft?', 'The draft is deleted in Shopify and its pieces are released.', 'Cancel draft', () => api('POST', `/sales/drafts/${d.cancel}/cancel`).then(() => { toast('Draft cancelled', 'ok'); route() }), true) }
} }

PAGES.mto = { title: 'Made-to-order', sub: 'Orders waiting for a piece to be manufactured', async render() {
  const r = await api('GET', '/mto?open=1'), next = { po_created: 'in_manufacturing', in_manufacturing: 'received_hq', received_hq: 'cataloguing' }
  setView(`<div class="card"><div class="card-h"><h2>Open made-to-order records</h2><button class="btn primary" id="nm">${ic('plus')} New record</button></div><div class="tw"><table><thead><tr><th>MTO</th><th>Order</th><th>Variant SKU</th><th>Status</th><th>PO</th><th>Piece</th><th></th></tr></thead><tbody>
  ${r.mto.map(m => `<tr><td class="mono"><b>${esc(m.mto_no)}</b></td><td>${esc(m.shopify_order_name || m.shopify_order_id || '-')}<div class="mut sm">${esc(m.customer_name || '')}</div></td><td class="mono mut">${esc(m.variant_sku)}</td><td>${badge(m.status)}</td><td>${esc(m.po_code || '-')}<div class="mut sm">${esc(m.vendor || '')}</div></td><td class="mono">${esc(m.linked_jewelcode || '-')}</td>
  <td style="text-align:right;white-space:nowrap">${m.status === 'waiting' ? `<button class="btn sm primary" data-po="${m.id}">Link PO</button> ` : ''}${next[m.status] ? `<button class="btn sm" data-adv="${m.id}|${next[m.status]}">Mark ${next[m.status].replace(/_/g, ' ')}</button> ` : ''}${['received_hq', 'cataloguing'].includes(m.status) ? `<button class="btn sm gold" data-link="${m.id}">Link piece</button> ` : ''}<button class="btn sm ghost" data-x="${m.id}">Cancel</button></td></tr>`).join('') || `<tr><td colspan="7">${empty('No open records', 'Orders with no stock appear here automatically.')}</td></tr>`}</tbody></table></div></div>`)
  $('#nm').onclick = () => modal({ title: 'New made-to-order record', ok: 'Create', body: fld('Shopify order ID', 'oid', { req: 1 }) + fld('Order name', 'oname', { ph: '#1234' }) + fld('Variant SKU', 'sku', { req: 1, ph: 'RG00048|PG|18|VVS' }) + fld('Customer name', 'cust'),
    onOk: v => { if (!v.oid || !v.sku) throw new Error('Order ID and SKU are required'); return api('POST', '/mto', { shopify_order_id: v.oid, shopify_order_name: v.oname || undefined, variant_sku: v.sku, customer_name: v.cust || undefined }).then(() => { toast('Created', 'ok'); route() }) } })
  $('#view').onclick = e => { const d = e.target.closest('button')?.dataset || {}
    if (d.po) modal({ title: 'Link purchase order', ok: 'Link PO', body: fld('PO code', 'po', { req: 1 }) + fld('Vendor', 'vendor'), onOk: v => { if (!v.po) throw new Error('Enter the PO code'); return api('POST', `/mto/${d.po}/po`, { po_code: v.po, vendor: v.vendor || undefined }).then(() => { toast('PO linked', 'ok'); route() }) } })
    if (d.adv) { const [id, s] = d.adv.split('|'); run(async () => { await api('POST', `/mto/${id}/status`, { status: s }); route() }, 'Updated') }
    if (d.link) modal({ title: 'Link finished piece', ok: 'Allocate to order', body: fld('Jewel code', 'code', { req: 1, hint: 'The piece must be received, have a verified code, and be available.' }), onOk: v => api('POST', `/mto/${d.link}/link-piece`, { jewelcode: v.code }).then(() => { toast('Piece allocated to order', 'ok'); route() }) })
    if (d.x) confirmBox('Cancel this record?', 'The made-to-order record is cancelled.', 'Cancel record', () => api('POST', `/mto/${d.x}/status`, { status: 'cancelled' }).then(() => route()), true) }
} }

PAGES.sync = { title: 'Shopify sync', sub: 'Stock updates and webhooks between IMS and Shopify', async render() {
  const r = await api('GET', '/sync/status')
  setView(`<div class="alert ${r.enabled ? 'ok' : 'warn'}"><span>Stock sync is <b>${r.enabled ? 'ON' : 'OFF'}</b>${r.enabled ? ` for ${esc(r.locations.join(', '))}` : '. Turn it on with SHOPIFY_SYNC_ENABLED=true when you are ready to test.'}</span></div>
  <div class="grid g5">${Object.entries(r.counts).map(([k, v]) => kpi(k, v, '', k === 'failed' && v ? 'bad' : '')).join('')}</div>
  ${isAdmin() ? `<div class="row" style="margin:16px 0"><button class="btn" id="rc">Check against Shopify</button><button class="btn" id="rcf">Check and queue fixes</button><button class="btn" id="rf">Retry failed jobs</button></div><div id="rco"></div>` : ''}
  <div class="grid g2e" style="margin-top:16px"><div class="card"><div class="card-h"><h2>Recent sync jobs</h2></div><div class="tw"><table><thead><tr><th>SKU</th><th>Location</th><th>Status</th><th class="num">Qty</th></tr></thead><tbody>${r.recent.map(j => `<tr><td class="mono sm">${esc(j.variant_sku)}<div class="mut">${esc(j.last_error || '')}</div></td><td>${esc(j.location_id)}</td><td>${badge(j.status)}</td><td class="num">${j.quantity_sent ?? ''}</td></tr>`).join('') || `<tr><td colspan="4">${empty('No sync jobs yet')}</td></tr>`}</tbody></table></div></div>
  <div class="card"><div class="card-h"><h2>Recent webhooks</h2></div><div class="tw"><table><thead><tr><th>Topic</th><th>Status</th><th class="num">Tries</th><th>Received</th></tr></thead><tbody>${(r.webhooks || []).map(h => `<tr><td>${esc(h.topic)}<div class="mut sm">${esc(h.error || '')}</div></td><td>${badge(h.status)}</td><td class="num">${h.attempts}</td><td class="mut">${ago(h.received_at)}</td></tr>`).join('') || `<tr><td colspan="4">${empty('No webhooks received yet')}</td></tr>`}</tbody></table></div></div></div>`)
  const rec = fix => run(async () => { const x = await api('POST', '/sync/reconcile', { fix }); $('#rco').innerHTML = `<div class="card pad"><b>${x.mismatches.length} mismatch(es)</b> · ${x.skus_without_shopify_variant} SKU(s) without a Shopify variant${x.unmapped_locations.length ? ` · unmapped: ${esc(x.unmapped_locations.join(', '))}` : ''}${x.mismatches.length ? `<div class="tw"><table><thead><tr><th>SKU</th><th>Location</th><th class="num">IMS</th><th class="num">Shopify</th></tr></thead><tbody>${x.mismatches.slice(0, 100).map(m => `<tr><td class="mono sm">${esc(m.sku)}</td><td>${esc(m.location_id)}</td><td class="num">${m.ims}</td><td class="num">${m.shopify ?? '-'}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>` })
  if (isAdmin()) { $('#rc').onclick = () => rec(false); $('#rcf').onclick = () => rec(true); $('#rf').onclick = () => run(async () => { const x = await api('POST', '/sync/retry-failed'); toast(`${x.requeued} job(s) requeued`, 'ok'); route() }) }
} }

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false
  for (let i = 0; i < text.length; i++) { const c = text[i]
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') q = false; else cur += c }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x.trim())) rows.push(row); row = [] } else cur += c }
  row.push(cur); if (row.some(x => x.trim())) rows.push(row)
  const head = rows.shift().map(h => h.trim().toLowerCase().replace(/\s+/g, '_'))
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])))
}
PAGES.import = { title: 'Import', sub: 'Bring in Gati data and your Shopify catalogue', render() {
  if (!isAdmin()) return setView(`<div class="card">${empty('Admin access needed', 'Sign in with the admin key to import data.')}</div>`)
  setView(`<div class="stack"><div class="card"><div class="card-h"><h2>1. Shopify catalogue</h2></div><div class="pad"><p class="mut" style="margin-bottom:12px">Reads your products and variants so pieces can be matched and stock can sync. Run this first.</p><div class="row"><button class="btn primary" id="sc">Import Shopify products</button><button class="btn" id="mt">Match pieces to Shopify variants</button></div><pre id="so" class="hidden"></pre></div></div>
  <div class="card"><div class="card-h"><h2>2. Gati inventory file (CSV)</h2></div><div class="pad"><p class="mut" style="margin-bottom:12px">Columns: gati_id, gati_ref, variant_sku, jewelcode (blank if Gati has none), tag_barcode (the barcode printed on the tag, optional), gross_wt_grams, net_wt_grams, diamond_wt_carats, diamond_pcs, certificate_no, location_id, ppl_code, po_code, metal_quality, metal_tone, category, title</p>
  <div class="row"><label class="fld"><span>CSV file</span><input type="file" id="f" accept=".csv"></label><label class="fld"><span>Imported pieces start as</span><select id="is"><option value="pending_receipt">Pending receipt (scan them in)</option><option value="available">Available at default location</option></select></label><label class="fld"><span>Default location</span><select id="dl"><option value=""></option>${locOpts('')}</select></label></div>
  <div class="row" style="margin-top:14px"><button class="btn" id="dry">Preview (no changes)</button><button class="btn primary" id="imp" disabled>Import</button></div><div id="io" style="margin-top:12px"></div></div></div></div>`)
  let rows = []
  const showO = (id, v) => { const o = $(id); o.classList.remove('hidden'); o.textContent = JSON.stringify(v, null, 2) }
  $('#f').onchange = async e => { const f = e.target.files[0]; if (f) { rows = parseCsv(await f.text()); $('#io').innerHTML = `<div class="alert ok">${rows.length} rows read. Click Preview to check them.</div>`; $('#imp').disabled = true } }
  const send = dry => run(async () => { if (!rows.length) throw new Error('Choose a CSV file first'); const r = await api('POST', '/jewel-codes/import/gati', { rows, dry_run: dry, initial_status: $('#is').value, default_location: $('#dl').value || null }); const s = r.summary
    $('#io').innerHTML = `<div class="grid g5">${kpi('Rows', s.total)}${kpi('New pieces', s.created)}${kpi('Updated', s.updated)}${kpi('Missing codes', s.missing_codes)}${kpi('Errors', s.errors, '', s.errors ? 'bad' : '')}</div>${r.report.errors.length ? `<pre>${esc(JSON.stringify(r.report.errors.slice(0, 40), null, 2))}</pre>` : ''}`
    if (dry) $('#imp').disabled = s.errors === s.total; else toast('Import finished', 'ok') })
  $('#dry').onclick = () => send(true); $('#imp').onclick = () => confirmBox('Import now?', `${rows.length} rows will be written to the database.`, 'Import', () => send(false))
  $('#sc').onclick = () => run(async () => { await api('POST', '/jewel-codes/import/shopify'); const poll = async () => { const s = (await api('GET', '/jewel-codes/import/shopify/status')).state; showO('#so', s); if (s.running) setTimeout(poll, 2500) }; poll() })
  $('#mt').onclick = () => run(async () => showO('#so', await api('POST', '/jewel-codes/import/match')))
} }

PAGES.setup = { title: 'Setup check', sub: 'Confirms your deployment is wired up correctly', async render() {
  if (!isAdmin()) return setView(`<div class="card">${empty('Admin access needed', 'Sign in with the admin key.')}</div>`)
  const r = await api('GET', '/diagnostics'), groups = [...new Set(r.checks.map(c => c.group))]
  setView(`<div class="alert ${r.ok ? 'ok' : 'bad'}"><span>${r.ok ? 'Everything looks good.' : `${r.checks.filter(c => !c.ok).length} check(s) need attention.`} Server time ${fdate(r.server_time)} · Node ${esc(r.node)}</span><button class="btn sm" onclick="route()">Run again</button></div>
  <div class="grid g2e">${groups.map(g => `<div class="card"><div class="card-h"><h2>${esc(g)}</h2></div>${r.checks.filter(c => c.group === g).map(c => `<div class="chk"><span class="dotc ${c.ok ? 'ok' : 'no'}">${c.ok ? '&#10003;' : '!'}</span><div><b>${esc(c.name)}</b><div class="x">${esc(c.detail)}</div></div>${c.hint ? `<div class="h">${esc(c.hint)}</div>` : ''}</div>`).join('')}</div>`).join('')}</div>`)
} }

addEventListener('DOMContentLoaded', boot)   // phase4.js loads after this file and adds its pages first
