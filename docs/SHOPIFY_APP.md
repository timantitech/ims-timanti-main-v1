# Shopify access for the IMS (Client ID + Client Secret)

The IMS signs in to Shopify the same way as your billing counter app: with a **Dev Dashboard app's Client ID and
Client Secret**. Because the IMS runs in the background (stock sync, webhooks), it uses Shopify's
*client credentials grant*: the server swaps the Client ID + Secret for a 24-hour token and renews it by itself.

> Do not reuse the billing-counter app. It only has draft-order and customer permissions, and it gets its token
> through the embedded admin screen. Create a separate app for the IMS (5 minutes).

## 1. Create the app
1. Go to **dev.shopify.com/dashboard** and sign in with the account that owns the Timanti store.
2. **Apps -> Create app** -> name it `timanti-ims`.
3. **Versions -> Create version**, select these **Admin API scopes**:
   `read_products`, `read_inventory`, `write_inventory`, `read_locations`,
   `read_orders`, `write_orders`, `read_draft_orders`, `write_draft_orders`
4. App URL: your Render address (e.g. `https://timanti-middleware-xxxx.onrender.com/ims`). Embedded: **off**. **Release** the version.
5. **Home / Overview -> Install app** -> choose the Timanti store -> approve.

## 2. Copy the credentials into Render
App -> **Settings** -> copy **Client ID** and **Client secret** (starts with `shpss_`).
Render -> your service -> **Environment**:

| Variable | Value |
|---|---|
| `SHOPIFY_STORE_DOMAIN` | `yourstore.myshopify.com` (also accepts just `yourstore`) |
| `SHOPIFY_CLIENT_ID` | Client ID |
| `SHOPIFY_CLIENT_SECRET` | Client secret |

Save, rebuild and deploy. Never put these in GitHub or in chat.

## 3. Check
IMS -> **Setup check** -> **Shopify**:
- *API connection*: "Connected to ... using Client ID + Secret".
- *App permissions*: green. If it lists missing scopes, add them to a new app version, release it, and approve the update in Shopify admin.

## If you see "shop_not_permitted"
Shopify only allows this sign-in when the **app and the store are in the same Shopify organization** in the Dev
Dashboard. Fix: create the app from the organization the store belongs to (Dev Dashboard -> switch organization).
If that is not possible, the IMS still works with a fixed token instead: leave `SHOPIFY_CLIENT_ID/SECRET` empty and
it uses the token your existing middleware already uses (`config` table row `shopify_access_token`, or
`SHOPIFY_ACCESS_TOKEN`).

## Order the IMS looks for access
1. `SHOPIFY_CLIENT_ID` + `SHOPIFY_CLIENT_SECRET`
2. Supabase `config` table row `shopify_access_token` (shared with the existing middleware)
3. `SHOPIFY_ACCESS_TOKEN`
