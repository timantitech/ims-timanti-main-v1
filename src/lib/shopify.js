const db = require('../../supabase')
const config = require('../config')

// Permissions the IMS needs on its Shopify app
const REQUIRED_SCOPES = ['read_products', 'read_inventory', 'write_inventory', 'read_locations', 'read_orders', 'write_orders', 'read_draft_orders', 'write_draft_orders']

// Where the access token comes from, in this order:
//   1. SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET (Dev Dashboard app): a 24-hour token from Shopify's
//      client credentials grant, cached and renewed automatically a minute before it expires.
//   2. config table row "shopify_access_token" (same place the existing middleware reads).
//   3. SHOPIFY_ACCESS_TOKEN (a fixed shpat_ token from a legacy custom app).
let cc = null          // { token, expiresAt, scope }
let lastSource = null
let lastDeniedRefresh = 0   // when we last threw the token away because Shopify said "access denied"

async function clientCredentialsToken(force = false) {
  const { clientId, clientSecret, domain } = config.shopify
  if (!force && cc && Date.now() < cc.expiresAt - 60000) return cc.token
  if (!domain) throw new Error('SHOPIFY_STORE_DOMAIN not set')
  const res = await fetch(`https://${domain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
  })
  const text = await res.text()
  let j = {}; try { j = JSON.parse(text) } catch (_) {}
  if (!res.ok || !j.access_token) {
    const why = j.error_description || j.error || text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
    const hint = /shop_not_permitted/.test(text) ? ' - the app and the store must be in the same Shopify organization (see docs/SHOPIFY_APP.md)'
      : /application_cannot_be_found|invalid_client/.test(text) ? ' - check SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET and that the app is installed on this store' : ''
    throw new Error(`Shopify sign-in with Client ID/Secret failed (HTTP ${res.status}): ${why}${hint}`)
  }
  cc = { token: j.access_token, expiresAt: Date.now() + (Number(j.expires_in) || 86399) * 1000, scope: j.scope || '' }
  return cc.token
}

async function getToken() {
  if (config.shopify.clientId && config.shopify.clientSecret) { lastSource = 'client_credentials'; return clientCredentialsToken() }
  try {
    const { data } = await db.from('config').select('value').eq('key', 'shopify_access_token').maybeSingle()
    if (data?.value) { lastSource = 'config_table'; return data.value }
  } catch (_) { /* fall through to env */ }
  if (process.env.SHOPIFY_ACCESS_TOKEN) { lastSource = 'env_token'; return process.env.SHOPIFY_ACCESS_TOKEN }
  throw new Error('No Shopify access: set SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET (Dev Dashboard app), or SHOPIFY_ACCESS_TOKEN')
}

const TOKEN_LABEL = { client_credentials: 'Client ID + Secret (Dev Dashboard app, renewed every 24 h)', config_table: 'config table (shopify_access_token)', env_token: 'SHOPIFY_ACCESS_TOKEN' }
const tokenSource = () => TOKEN_LABEL[lastSource] || 'not used yet'

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function gql(query, variables = {}, attempt = 0) {
  const { domain, apiVersion } = config.shopify
  if (!domain) throw new Error('SHOPIFY_STORE_DOMAIN not set')
  const res = await fetch(`https://${domain}/admin/api/${apiVersion}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': await getToken() },
    body: JSON.stringify({ query, variables })
  })
  // an expired/revoked client-credentials token: get a fresh one once
  if (res.status === 401 && lastSource === 'client_credentials' && attempt === 0) { cc = null; return gql(query, variables, 1) }
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await sleep(1000 * (attempt + 1))
    return gql(query, variables, attempt + 1)
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`Shopify HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`)
  if (body.errors?.some(e => e.extensions?.code === 'THROTTLED') && attempt < 3) {
    await sleep(1500 * (attempt + 1))
    return gql(query, variables, attempt + 1)
  }
  if (body.errors?.some(e => /access denied/i.test(e.message || ''))) {
    // The app's scopes may have changed after our 24 h token was issued: fetch a new token once (at most every 30 s) and retry.
    if (lastSource === 'client_credentials' && attempt === 0 && Date.now() - lastDeniedRefresh > 30000) {
      lastDeniedRefresh = Date.now(); cc = null
      return gql(query, variables, 1)
    }
    const has = lastSource === 'client_credentials' && cc?.scope ? ` The app's current permissions are: ${cc.scope}.` : ''
    throw new Error(`Shopify GraphQL: ${body.errors.map(e => e.message).join('; ')}.${has} Add the missing scope to the app version, release it and approve the update in the store (docs/SHOPIFY_APP.md).`)
  }
  if (body.errors?.length) throw new Error(`Shopify GraphQL: ${body.errors.map(e => e.message).join('; ')}`)
  return { data: body.data, cost: body.extensions?.cost }
}

function assertNoUserErrors(errs) {
  if (errs && errs.length) throw new Error(`Shopify: ${errs.map(e => `${(e.field || []).join('.')} ${e.message}`.trim()).join('; ')}`)
}

// Adds tags without overwriting existing ones (the legacy REST PUT replaced all tags).
async function tagOrder(orderId, tags) {
  try {
    const id = `gid://shopify/Order/${orderId}`
    const { data } = await gql(
      `mutation($id: ID!, $tags: [String!]!){ tagsAdd(id:$id, tags:$tags){ userErrors{ field message } } }`,
      { id, tags: Array.isArray(tags) ? tags : [tags] })
    assertNoUserErrors(data.tagsAdd.userErrors)
  } catch (e) { console.error('tagOrder failed:', e.message) }
}

module.exports = { gql, getToken, tokenSource, REQUIRED_SCOPES, assertNoUserErrors, tagOrder }
