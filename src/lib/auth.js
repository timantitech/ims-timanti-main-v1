const crypto = require('crypto')
const config = require('../config')
const { HttpError } = require('./errors')

function same(a, b) {
  if (!a || !b) return false
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

function roleFor(key) {
  if (same(key, config.adminKey)) return 'admin'
  if (same(key, config.staffKey)) return 'staff'
  return null
}

// auth('staff') lets staff + admin through; auth('admin') admin only.
function auth(required = 'staff') {
  return (req, res, next) => {
    if (!config.staffKey && !config.adminKey) {
      return next(new HttpError(503, 'IMS API keys are not configured on the server'))
    }
    const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '')
    const role = roleFor(req.get('x-ims-key') || bearer)
    if (!role) return next(new HttpError(401, 'Invalid or missing API key'))
    if (required === 'admin' && role !== 'admin') return next(new HttpError(403, 'Admin access required'))
    req.role = role
    req.actor = (req.get('x-staff-name') || '').trim().slice(0, 60) || 'unknown'
    next()
  }
}
module.exports = { auth, roleFor }
