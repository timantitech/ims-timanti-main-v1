// Small helpers shared by the Phase 4 modules
const db = require('../../supabase')
const { HttpError } = require('./errors')

const now = () => new Date().toISOString()
// RT-20261215-AB12 style numbers (date + 4 random characters)
const newNo = prefix => `${prefix}-${now().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0')}`

async function getById(table, id, label) {
  const { data, error } = await db.from(table).select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new HttpError(404, `${label || 'Record'} not found`)
  return data
}

// Read every row of a table (1000 at a time). apply(q) adds filters.
async function pageAll(table, apply, cols = '*', max = 50000) {
  const out = []
  for (let from = 0; from < max; from += 1000) {
    let q = db.from(table).select(cols).range(from, from + 999)
    if (apply) q = apply(q)
    const { data, error } = await q
    if (error) throw new Error(error.message)
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

// Update a row only if it is still in one of the expected statuses (so two people cannot both win)
async function claim(table, id, fromStatuses, patch) {
  const { data, error } = await db.from(table).update({ ...patch, updated_at: now() }).eq('id', id).in('status', fromStatuses).select().maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new HttpError(409, 'This record was changed by someone else - reload and try again')
  return data
}

const money = v => (v === '' || v === null || v === undefined ? null : Number(v))
const round2 = v => Math.round(Number(v) * 100) / 100

module.exports = { now, newNo, getById, pageAll, claim, money, round2 }
