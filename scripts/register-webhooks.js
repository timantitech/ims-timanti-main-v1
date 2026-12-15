// Usage:  PUBLIC_URL=https://timanti-middleware.onrender.com node scripts/register-webhooks.js
// Registers the webhook topics IMS listens to (skips ones already pointing at this URL).
require('dotenv').config()
const { gql } = require('../src/lib/shopify')

const TOPICS = ['ORDERS_CREATE', 'ORDERS_PAID', 'ORDERS_CANCELLED', 'REFUNDS_CREATE', 'FULFILLMENTS_CREATE', 'DRAFT_ORDERS_DELETE']
const base = (process.env.PUBLIC_URL || '').replace(/\/$/, '')
if (!base) { console.error('Set PUBLIC_URL to the Render URL'); process.exit(1) }
const url = `${base}/webhooks/shopify`

;(async () => {
  const { data } = await gql(`{ webhookSubscriptions(first:100){ nodes{ id topic endpoint{ __typename ... on WebhookHttpEndpoint { callbackUrl } } } } }`)
  const existing = data.webhookSubscriptions.nodes
  for (const topic of TOPICS) {
    const hit = existing.find(s => s.topic === topic && s.endpoint?.callbackUrl === url)
    if (hit) { console.log(`= ${topic} already registered`); continue }
    const r = await gql(`mutation($t: WebhookSubscriptionTopic!, $u: URL!){ webhookSubscriptionCreate(topic:$t, webhookSubscription:{callbackUrl:$u, format:JSON}){
      webhookSubscription{ id } userErrors{ field message } } }`, { t: topic, u: url })
    const errs = r.data.webhookSubscriptionCreate.userErrors
    console.log(errs.length ? `! ${topic}: ${errs.map(e => e.message).join('; ')}` : `+ ${topic} registered`)
  }
  console.log('\nIf you already have an orders/paid subscription pointing at /webhooks/order-paid, delete it once /webhooks/shopify works (otherwise the same order is received twice - the second is ignored safely, but it is noise).')
})().catch(e => { console.error(e.message); process.exit(1) })
