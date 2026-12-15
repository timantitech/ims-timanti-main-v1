const { createClient } = require('@supabase/supabase-js')
require('dotenv').config()

// Use only the base address (https://xxxx.supabase.co). A pasted ".../rest/v1/" or trailing "/" would make every
// request fail with "Invalid path specified in request URL".
function baseUrl(raw) {
  const s = String(raw || '').trim()
  try { return new URL(s).origin } catch (_) { return s }
}

const supabase = createClient(
  baseUrl(process.env.SUPABASE_URL),
  String(process.env.SUPABASE_SERVICE_KEY || '').trim()
)

module.exports = supabase
module.exports.baseUrl = baseUrl
