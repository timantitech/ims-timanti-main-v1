// Shopify access with a Dev Dashboard app's Client ID + Client Secret (client credentials grant).
process.env.SHOPIFY_STORE_DOMAIN = 'https://Timanti-Test.myshopify.com/'
process.env.SHOPIFY_CLIENT_ID = 'client-id-123'
process.env.SHOPIFY_CLIENT_SECRET = 'shpss_secret_456'
process.env.SHOPIFY_ACCESS_TOKEN = 'shpat_old_should_not_be_used'
const test = require('node:test')
const assert = require('node:assert')
const { useFakeDb } = require('./helpers')
useFakeDb({ config: [{ key: 'shopify_access_token', value: 'shpat_from_config_table' }] })

const calls = { token: 0, gql: [] }
let mode = 'ok', issued = 0
global.fetch = async (url, opts) => {
  url = String(url)
  if (url.endsWith('/admin/oauth/access_token')) {
    calls.token++
    assert.equal(opts.headers['Content-Type'], 'application/x-www-form-urlencoded')
    const f = new URLSearchParams(String(opts.body))
    assert.deepEqual([f.get('grant_type'), f.get('client_id'), f.get('client_secret')], ['client_credentials', 'client-id-123', 'shpss_secret_456'])
    assert.equal(f.get('scope'), null)
    if (mode === 'not_permitted') return new Response('{"error":"shop_not_permitted","error_description":"Client credentials cannot be performed on this shop."}', { status: 400 })
    return new Response(JSON.stringify({ access_token: `shpca_${++issued}`, scope: 'read_products,write_inventory', expires_in: 86399 }), { status: 200 })
  }
  calls.gql.push({ url, token: opts.headers['X-Shopify-Access-Token'] })
  if (mode === 'revoked' && opts.headers['X-Shopify-Access-Token'] === 'shpca_1') return new Response('{"errors":"Invalid API key or access token"}', { status: 401 })
  return new Response(JSON.stringify({ data: { shop: { name: 'Timanti' } } }), { status: 200 })
}
const shopify = require('../src/lib/shopify')

test('store address is cleaned up', () => {
  assert.equal(require('../src/config').shopify.domain, 'timanti-test.myshopify.com')
})

test('Client ID + Secret is used first, and the token is reused (not fetched per call)', async () => {
  await shopify.gql('{ shop { name } }'); await shopify.gql('{ shop { name } }')
  assert.equal(calls.token, 1)
  assert.deepEqual(calls.gql.map(c => c.token), ['shpca_1', 'shpca_1'])
  assert.equal(calls.gql[0].url, 'https://timanti-test.myshopify.com/admin/api/2025-10/graphql.json')
  assert.match(shopify.tokenSource(), /Client ID/)
})

test('a revoked token is replaced once automatically', async () => {
  mode = 'revoked'
  const r = await shopify.gql('{ shop { name } }')
  assert.equal(r.data.shop.name, 'Timanti')
  assert.equal(calls.gql.at(-1).token, 'shpca_2')
  mode = 'ok'
})

test('store outside the app\'s organization gives a clear message', async () => {
  mode = 'not_permitted'
  delete require.cache[require.resolve('../src/lib/shopify')]          // fresh module = no cached token
  await assert.rejects(require('../src/lib/shopify').getToken(), /same Shopify organization/)
  mode = 'ok'
})
