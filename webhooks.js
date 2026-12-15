// Legacy entry point kept so existing imports/URLs (/webhooks/order-paid) still work.
// All logic now lives in src/modules/shopify/webhooks.js
module.exports = require('./src/modules/shopify/webhooks')
