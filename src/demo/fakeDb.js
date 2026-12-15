// Tiny in-memory stand-in for the supabase-js query builder (only what the IMS code uses)
let seq = 1
// column defaults the real database applies
const DEFAULTS = {
  inventory_transfers: { status: 'draft', reason: 'stock_move' }, inventory_transfer_items: { status: 'listed' }, sync_jobs: { status: 'pending', attempts: 0 },
  webhook_events: { status: 'received', attempts: 0 }, mto_orders: { status: 'waiting', quantity: 1 }, sales_drafts: { status: 'open' },
  inventory_returns: { status: 'qc_pending', kind: 'return' }, inventory_exchanges: { status: 'open' }, repair_jobs: { status: 'open' },
  buy_plans: { status: 'active', paid_amount: 0 }, stock_counts: { status: 'open' }, stock_count_items: { scan_count: 0 }
}
function makeDb(seed = {}) {
  const tables = {}
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map(r => ({ ...r }))
  const T = n => (tables[n] = tables[n] || [])
  const uniques = { inventory_pieces: ['jewelcode'], sync_jobs: [], webhook_events: ['event_id'], inventory_locations: ['location_id'], sales_drafts: ['draft_id'], shopify_receipts: ['request_id'], stock_count_items: ['count_id', 'jewelcode'] }

  function from(name) {
    const q = { op: 'select', filters: [], payload: null, opts: {}, order: null, lim: null, rng: null, head: false, cnt: false, single: null }
    const b = {
      select(_c, o = {}) { if (q.op === 'select') { q.head = !!o.head; q.cnt = o.count === 'exact' } else q.returning = true; return b },
      insert(p) { q.op = 'insert'; q.payload = p; return b },
      update(p) { q.op = 'update'; q.payload = p; return b },
      upsert(p, o = {}) { q.op = 'upsert'; q.payload = p; q.opts = o; return b },
      delete() { q.op = 'delete'; return b },
      eq: (c, v) => (q.filters.push(r => r[c] === v), b),
      neq: (c, v) => (q.filters.push(r => r[c] !== v), b),
      in: (c, v) => (q.filters.push(r => v.includes(r[c])), b),
      is: (c, v) => (q.filters.push(r => (v === null ? r[c] == null : r[c] === v)), b),
      not: (c, op, v) => (q.filters.push(r => (op === 'is' && v === null ? r[c] != null : op === 'like' ? !String(r[c] ?? '').startsWith(v.replace('%', '')) : true)), b),
      lt: (c, v) => (q.filters.push(r => r[c] != null && r[c] < v), b),
      lte: (c, v) => (q.filters.push(r => r[c] != null && r[c] <= v), b),
      gt: (c, v) => (q.filters.push(r => r[c] != null && r[c] > v), b),
      gte: (c, v) => (q.filters.push(r => r[c] != null && r[c] >= v), b),
      ilike: (c, v) => { const re = new RegExp('^' + String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$', 'i'); q.filters.push(r => re.test(String(r[c] ?? ''))); return b },
      like: (c, v) => (q.filters.push(r => String(r[c] ?? '').startsWith(v.replace('%', ''))), b),
      or: () => b,
      order: (c, o = {}) => (q.order = [c, o.ascending !== false], b),
      limit: n => (q.lim = n, b),
      range: (a, z) => (q.rng = [a, z], b),
      single: () => (q.single = 'one', b),
      maybeSingle: () => (q.single = 'maybe', b),
      then(res, rej) { return Promise.resolve(run()).then(res, rej) }
    }
    function run() {
      const rows = T(name)
      const match = r => q.filters.every(f => f(r))
      let out, error = null
      if (q.op === 'insert' || q.op === 'upsert') {
        const list = Array.isArray(q.payload) ? q.payload : [q.payload]
        out = []
        for (const p of list) {
          const keys = uniques[name] || []
          const dup = keys.length && rows.find(r => keys.every(k => r[k] === p[k]))
          const pendingDup = name === 'sync_jobs' && rows.find(r => r.status === 'pending' && r.variant_sku === p.variant_sku && r.location_id === p.location_id) && (p.status || 'pending') === 'pending'
          if (q.op === 'upsert' && q.opts.onConflict) {
            const ks = q.opts.onConflict.split(',').map(s => s.trim())
            const ex = rows.find(r => ks.every(k => r[k] === p[k]))
            if (ex) { Object.assign(ex, p); out.push(ex); continue }
          } else if (dup || pendingDup) { error = { code: '23505', message: 'duplicate key' }; out = []; break }
          const row = { id: p.id || `id${seq++}`, ...(DEFAULTS[name] || {}), ...(name === 'sync_jobs' ? { next_attempt_at: new Date(Date.now() - 1000).toISOString() } : {}), ...p }
          if (name === 'inventory_events') row.id = seq++
          if (!row.created_at && name !== 'inventory_events') row.created_at = new Date().toISOString()   // like the DB default now()
          rows.push(row); out.push(row)
        }
      } else if (q.op === 'update') { out = rows.filter(match); out.forEach(r => Object.assign(r, q.payload)) }
      else if (q.op === 'delete') { out = rows.filter(match); tables[name] = rows.filter(r => !out.includes(r)) }
      else {
        out = rows.filter(match)
        if (q.order) { const [c, asc] = q.order; out = [...out].sort((a, z) => (a[c] > z[c] ? 1 : a[c] < z[c] ? -1 : 0) * (asc ? 1 : -1)) }
        if (q.rng) out = out.slice(q.rng[0], q.rng[1] + 1)
        if (q.lim != null) out = out.slice(0, q.lim)
      }
      const count = q.cnt ? out.length : null
      if (q.head) return { data: null, error, count }
      out = out.map(r => ({ ...r }))
      if (q.single) return { data: out[0] || null, error, count }
      return { data: error ? null : out, error, count }
    }
    return b
  }
  return { from, tables }
}
module.exports = { makeDb }
