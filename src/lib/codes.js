const config = require('../config')

// Uppercase, no spaces, and without the * start/stop characters some Code 39 scanners send
const normalizeCode = s => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '').replace(/^\*+|\*+$/g, '')
const isTemp = code => normalizeCode(code).startsWith('TMP-')

// Returns an error string, or null when the code is acceptable as a real jewel code.
function validateJewelCode(code) {
  const c = normalizeCode(code)
  if (!c) return 'Jewel code is empty'
  if (isTemp(c)) return 'Codes starting with TMP- are reserved for pieces still waiting for a real code'
  if (!config.jewelCodeRegex.test(c)) return `Jewel code "${c}" does not match the allowed format`
  return null
}

// "RG00048|PG|18|VVS" -> "RG00048"
const designFromSku = sku => (sku ? String(sku).split('|')[0].trim() : null)

const toGid = (type, id) => (String(id).startsWith('gid://') ? String(id) : `gid://shopify/${type}/${id}`)
const numericId = gid => String(gid).split('/').pop()

module.exports = { normalizeCode, isTemp, validateJewelCode, designFromSku, toGid, numericId }
