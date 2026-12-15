class HttpError extends Error {
  constructor(status, message, details) {
    super(message)
    this.status = status
    this.details = details
  }
}
const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

function errorMiddleware(err, req, res, _next) {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ success: false, error: 'Invalid JSON body' })
  if (err.type === 'entity.too.large') return res.status(413).json({ success: false, error: 'Request body too large' })
  const status = err.status || 500
  if (status >= 500) console.error(`[${req.method} ${req.originalUrl}]`, err)
  res.status(status).json({ success: false, error: err.message || 'Server error', details: err.details })
}
module.exports = { HttpError, asyncHandler, errorMiddleware }
