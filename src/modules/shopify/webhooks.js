// Shopify webhooks: verify signature -> store event (idempotent) -> reply 200 -> process -> retry failures
const express = require('express')
const crypto = require('crypto')
const db = require('../../../supabase')
const config = require('../../config')
const { handlers } = require('./orderHandlers')

const router = express.Router()
const now = () => new Date().toISOString()

function validSignature(raw, header, secret) {
  if (!raw || !header || !secret) return false
  const digest = crypto.createHmac('sha256', secret).update(raw).digest()
  let given
  try { given = Buffer.from(header, 'base64') } catch (_) { return false }
  return given.length === digest.length && crypto.timingSafeEqual(given, digest)
}

async function processEvent(eventId) {
  const { data: ev } = await db.from('webhook_events').update({ status: 'processing', updated_at: now() })
    .eq('event_id', eventId).in('status', ['received', 'failed']).select().maybeSingle()
  if (!ev) return                                     // someone else is on it, or it is done
  try {
    const h = handlers[ev.topic]
    const result = h ? await h(ev.payload) : { ignored: true }
    await db.from('webhook_events').update({ status: 'done', error: null, attempts: ev.attempts + 1, processed_at: now(), updated_at: now() }).eq('event_id', eventId)
    return result
  } catch (e) {
    console.error(`webhook ${ev.topic} ${eventId} failed:`, e.message)
    await db.from('webhook_events').update({ status: 'failed', error: String(e.message).slice(0, 500), attempts: ev.attempts + 1, updated_at: now() }).eq('event_id', eventId)
  }
}

// Called by a timer: retry failed events (max 5 tries) and recover ones stuck mid-processing.
async function retryFailed() {
  const stale = new Date(Date.now() - 2 * 60 * 1000).toISOString()
  await db.from('webhook_events').update({ status: 'failed' }).eq('status', 'processing').lt('updated_at', new Date(Date.now() - 5 * 60 * 1000).toISOString())
  const { data } = await db.from('webhook_events').select('event_id').in('status', ['failed', 'received']).lt('attempts', 5).lt('updated_at', stale).limit(20)
  for (const e of data || []) await processEvent(e.event_id)
}
function startRetryWorker() { setInterval(() => retryFailed().catch(e => console.error('webhook retry:', e.message)), 60 * 1000).unref() }

// /webhooks/shopify is the new endpoint; /webhooks/order-paid keeps working for the existing subscription.
router.post(['/shopify', '/order-paid'], async (req, res) => {
  const secret = config.shopify.webhookSecret
  if (!validSignature(req.rawBody, req.get('x-shopify-hmac-sha256'), secret)) return res.status(401).json({ error: 'Unauthorized' })
  // KA-TEST testing mode: real orders are handled by the live app, never here
  if (config.testOnly) return res.status(200).json({ received: true, ignored: 'IMS_TEST_ONLY is on - orders are not processed by this server' })

  const topic = req.get('x-shopify-topic') || (req.path === '/order-paid' ? 'orders/paid' : null)
  if (!topic || !req.body || typeof req.body !== 'object') return res.status(400).json({ error: 'Missing topic or payload' })
  const eventId = req.get('x-shopify-event-id') || req.get('x-shopify-webhook-id') ||
    crypto.createHash('sha256').update(req.rawBody).update(topic).digest('hex')

  const { error } = await db.from('webhook_events').insert({ event_id: eventId, topic, shop: req.get('x-shopify-shop-domain') || null, payload: req.body })
  if (error && error.code !== '23505') {
    console.error('webhook store failed:', error.message)
    return res.status(500).json({ error: 'Could not store event' })     // Shopify will retry
  }
  res.status(200).json({ received: true, duplicate: error?.code === '23505' })
  setImmediate(() => processEvent(eventId).catch(e => console.error('processEvent', e.message)))
})

module.exports = router
module.exports.processEvent = processEvent
module.exports.retryFailed = retryFailed
module.exports.startRetryWorker = startRetryWorker
module.exports.validSignature = validSignature
