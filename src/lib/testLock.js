// KA-TEST testing mode (IMS_TEST_ONLY=true).
// The app runs on the REAL Supabase data, but may only CHANGE pieces and transfers at test locations
// (inventory_locations.is_test = true, e.g. KA-TEST and KA-TEST-2) or pieces with no location yet (pending receipt).
// Live locations (MH-HQ, KA-HSR, ...) stay read-only, and Shopify orders/webhooks are not processed.
const db = require('../../supabase')
const config = require('../config')
const { HttpError } = require('./errors')

const on = () => config.testOnly

async function testLocations() {
  const { data, error } = await db.from('inventory_locations').select('location_id').eq('is_test', true)
  if (error) throw new Error(error.message)
  return new Set((data || []).map(l => l.location_id))
}

function lockedError(loc, what, allowed) {
  const list = [...allowed].join(', ') || 'none - mark a location as test first'
  return new HttpError(403, `KA-TEST testing mode: ${what} at ${loc} cannot be changed. Only test locations can be used (${list}).`)
}

// Throws unless every given location is a test location. null/undefined (no location yet) is allowed.
async function assertTestLocations(locations, what = 'Stock') {
  if (!on()) return
  const locs = [...new Set(locations.filter(l => l !== null && l !== undefined && l !== ''))]
  if (!locs.length) return
  const allowed = await testLocations()
  const bad = locs.find(l => !allowed.has(l))
  if (bad) throw lockedError(bad, what, allowed)
}

// Non-throwing check used by bulk jobs (imports) that skip locked rows instead of failing
async function isAllowed(location) {
  if (!on() || !location) return true
  return (await testLocations()).has(location)
}

module.exports = { on, assertTestLocations, isAllowed, testLocations }
