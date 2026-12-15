const path = require('path')
// Swap the real Supabase client for the fake BEFORE any app module loads.
function useFakeDb(seed) {
  const { makeDb } = require('./fakeDb')
  const fake = makeDb(seed)
  const p = require.resolve(path.join(__dirname, '..', 'supabase.js'))
  require.cache[p] = { id: p, filename: p, loaded: true, exports: fake }
  return fake
}
const piece = (o = {}) => ({ jewelcode: 'RG00048-001', variant_sku: 'RG00048|PG|18|VVS', status: 'available', location_id: 'MH-HQ', code_status: 'verified', ...o })
module.exports = { useFakeDb, piece }
