# Timanti middleware - SIAS fulfilment + IMS (Phases 1-4)

Express + Supabase + Shopify. Staff web app at `/ims`, API at `/api/ims/*`, webhooks at `/webhooks/shopify`.
Old SIAS routes (`/inventory`, `/orders`, `/admin`, `/webhooks/order-paid`) still work unchanged.

![Dashboard](docs/screenshots/dashboard.png)

**Deploy:** follow [`docs/DEPLOY_RENDER.md`](docs/DEPLOY_RENDER.md). `render.yaml` runs **KA-TEST testing mode** (`IMS_TEST_ONLY=true`): real Supabase data, but only test locations (KA-TEST, KA-TEST-2) can be changed; live stores are view-only and Shopify orders are not processed. `npm start` never serves sample data: without Supabase it stops with a clear message, and the dashboard's **Live from Shopify** card reads straight from the Shopify Admin API. **Try the sample-data demo locally with no database:** `npm install && npm run demo` -> http://localhost:3100/ims (staff key `demo-staff`, admin key `demo-admin`).

## Receive stock, live from Shopify
Sidebar > **Receive stock**. Staff scan a barcode / jewel code (variant metafield `custom.jewel_code`) or type a SKU such as `BG00001`; the product, variant, metafields and per-location stock are read live from Shopify. After checking the details, **Confirm received** adds the quantity to that variant at the chosen Shopify location. Optionally pick a second location to also take the quantity out of (e.g. Mumbai). Every confirmation is logged in `shopify_receipts` (run `db/migrations/005_shopify_receipts.sql`, safe to re-run).
* The receiving location is pre-selected by name (Bangalore); pin it with `RECEIVE_TO_LOCATION` (and `RECEIVE_FROM_LOCATION`).
* While `IMS_TEST_ONLY=true` the confirm step is refused for live locations. Set `IMS_TEST_ONLY=false` to change real stock.
* This screen changes Shopify stock directly. Keep `SHOPIFY_SYNC_ENABLED` off for these locations, or the piece registry's counts will overwrite the quantities.

## Folder structure
```
.
|-- index.js                    server entry (mounts legacy routes + IMS)
|-- inventory.js orders.js admin.js webhooks.js supabase.js   legacy SIAS files
|-- src/
|   |-- config.js               environment settings
|   |-- lib/                    auth, errors, jewel-code rules, status rules, Shopify client, piece state machine
|   `-- modules/
|       |-- inventory/          pieces, jewelCodes (+Gati import), scan (+QR labels), locations, transfers
|       |-- shopify/            sync (queue + worker), webhooks, orderHandlers, catalog import
|       |-- sales/              draft-order sales
|       |-- mto/                made-to-order
|       |-- aftersales/         returns + exchanges, repairs, buy plans (Phase 4)
|       |-- inventory/stockCounts.js   physical stock counts (Phase 4)
|       |-- reports/            inventory reports + Gati reconciliation (Phase 4)
|       `-- system.js           dashboard, setup check, demo data
|-- public/ims/                 staff web app (index.html, styles.css, app.js, phase4.js)
|-- db/migrations/              001-006 phases 1-3, 007 phase 4 (run in Supabase, in order)
|-- scripts/                    demo-server, register-webhooks, check-syntax
|-- test/                       75 automated tests
|-- docs/                       BUILD_PLAN_STATUS.md (plan vs code), DEPLOY_RENDER.md, google-apps-script.gs, screenshots
|-- render.yaml  Dockerfile  .env.example  .github/workflows/ci.yml
```

## What is built
| Phase | Module | Where |
|---|---|---|
| 1 | Piece registry | `src/modules/inventory/pieces.js` |
| 1 | Jewel code management (missing / duplicate / assign / history, Gati + Shopify import) | `jewelCodes.js`, `shopify/catalog.js` |
| 1 | QR labels + scanning (USB/Bluetooth input, phone camera) | `scan.js`, `public/ims` |
| 2 | Locations, transfers (scan out, in transit, scan in) | `locations.js`, `transfers.js` |
| 2 | Transfer reasons: stock move / customer collection (arrives **on hold** for the customer) / repair; release hold | `transfers.js`, `pieces.js` |
| 2 | Shopify sync (webhooks, dedupe, queue, retries, reconciliation) | `shopify/sync.js`, `shopify/webhooks.js` |
| 3 | Draft-order sales (reserve piece, add to draft, convert, release) | `sales/drafts.js` |
| 3 | Made-to-order (waiting record, PO, receive, link piece) | `mto/mto.js` |
| 4 | Returns (find order, verify code, returned_qc, QC approve / hold / repair, refund recorded separately + auto-linked by the refunds webhook) | `aftersales/returns.js` |
| 4 | Exchanges (old piece into QC, replacement allocated, difference calculated, both codes linked) | `aftersales/returns.js` |
| 4 | Challans (number fixed at dispatch, printable with weight totals, damaged / missing pieces, partial receipt) | `inventory/transfers.js` |
| 4 | Buy plans (lock piece, instalments, complete -> on hold for customer, admin release) | `aftersales/buyPlans.js` |
| 4 | Repairs (job, reason + condition, vendor, inspection, close; jewel code never changes) | `aftersales/repairs.js` |
| 4 | Stock counts (expected list, scan, missing / unexpected / duplicate, supervisor approval, adjustments, Shopify reconcile) | `inventory/stockCounts.js` |
| 4 | Reports: stock by location / category, weights, ageing, movement, MTO, missing codes, returns, stock counts, Gati reconciliation (CSV export) | `reports/reports.js` |

See [`docs/BUILD_PLAN_STATUS.md`](docs/BUILD_PLAN_STATUS.md) for every step of the build plan and where it is built.

## Rules decided for you (change in `src/lib/status.js` / env)
* **Shopify "available" at a location = pieces with status `available` there.** Reserved, allocated, in_transit, sold, repair, hold and pending_receipt count as 0. IMS always sends an absolute quantity, so a paid order never double-decrements.
* **Draft reservation:** a scanned piece is `reserved` immediately and released after `DRAFT_RESERVATION_HOURS` (24) or when the draft is removed, cancelled or deleted.
* **Pieces with no jewel code** get a temporary `TMP-...` code and `code_status = missing`. They cannot be received until an admin assigns a real code.
* **Customer collection:** pieces on a *Customer collection* transfer arrive as `hold` with the customer's name, so they cannot be sold to anyone else (Shopify counts them as 0). Staff can sell the piece to that customer (draft order) or **Release hold**. If that draft is cancelled, the piece goes back on hold. *Repair* transfers arrive as `repair` until marked **Back from repair**.
* **Sync is OFF by default**, and limited to `KA-TEST` when switched on.
* **Returns (Phase 4):** a returned piece is `returned_qc` (not for sale) until inspected. Only **Approve** makes it available. Hold and repair keep it off sale. The piece must be linked to the order in IMS; otherwise only an admin can continue, with a reason. The Shopify refund is recorded separately (by hand, or automatically by the `refunds/create` webhook).
* **Exchanges:** the old piece is credited at its IMS price minus `EXCHANGE_DEDUCTION_PERCENT` (default 0). Difference = replacement price - credit. Completing needs the Shopify order-edit / draft / refund reference whenever the difference is not 0; the replacement then becomes `sold`.
* **Buy plans:** a locked piece has status `locked` (Shopify counts 0, cannot be sold, reserved or moved). Completing needs the full amount (admin can complete early with a reason); the piece then goes **on hold for that customer** so it is invoiced with the normal draft-order Sell. Releasing a lock is admin-only with a reason.
* **Repairs:** customer pieces (`sold`) go back to `sold` when the job closes; stock pieces go back to `available` (or `hold`). A job closes only after the piece is back and passed inspection.
* **Challans / transfers:** a piece received **damaged** arrives as `repair`. "Confirm partial receipt" records every piece not scanned in as `missing`; the transfer becomes `received_with_issues`.
* **Stock counts:** expected = pieces IMS has on the shelf at that location (available, reserved, allocated, hold, repair, returned_qc, locked). Only an admin (supervisor) approves: missing -> `missing`, found elsewhere -> moved to the counted location. Pieces on a transfer, never received, or sold are not moved automatically.

## Deploy: GitHub + Render
1. **Supabase** -> SQL editor -> run `db/migrations/001...sql` to `007...sql` in order (safe to re-run). `007_ims_phase4.sql` adds the Phase 4 tables; Setup check shows whether it ran.
2. **GitHub:** create a repo, then
   ```
   git init && git add . && git commit -m "Timanti IMS phases 1-4"
   git branch -M main && git remote add origin https://github.com/<you>/<repo>.git && git push -u origin main
   ```
   GitHub Actions (`ci.yml`) runs the syntax check and tests on every push.
3. **Render:** New + -> Blueprint -> choose the repo (reads `render.yaml`). Fill the variables marked "sync: false": `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_ACCESS_TOKEN`, `SHOPIFY_WEBHOOK_SECRET`. Render generates `IMS_STAFF_API_KEY` and `IMS_ADMIN_API_KEY` (copy them from the Environment tab). Every push to `main` redeploys.
4. Open `https://<service>.onrender.com/ims`, sign in with your name + a key.
5. **Webhooks:** `PUBLIC_URL=https://<service>.onrender.com npm run register-webhooks` (needs the env vars locally), or add the topics in Shopify pointing at `/webhooks/shopify`: orders/create, orders/paid, orders/cancelled, refunds/create, fulfillments/create, draft_orders/delete.
6. **Stop the Fly.io app** once Render works (and move the webhook URLs), otherwise two servers process the same events.

Shopify scopes needed on the custom app: read/write products, inventory, locations, orders, draft_orders.

## First-use checklist
1. Import -> Shopify catalogue, then Gati CSV (Preview first, then Import).
2. Locations -> paste each location's Shopify location ID (button lists them).
3. Jewel codes -> assign real codes to missing pieces. Import -> Match pieces to Shopify.
4. Scan -> receive pieces into `MH-HQ` / `KA-HSR` / `KA-TEST`. Print labels from Pieces.
5. Test on `KA-TEST`: set `SHOPIFY_SYNC_ENABLED=true`, receive/transfer a piece, watch Shopify sync -> "Check against Shopify".
6. Widen `SYNC_LOCATIONS` (e.g. `MH-HQ,KA-HSR,KA-TEST`) only after the reconciliation shows no mismatches.

## Good to know
* Staff key = scan, receive, transfer, sell, MTO, returns, exchanges, repairs, buy plans, stock counting. Admin key = also assign/verify codes, imports, locations, reconcile, approve stock counts, release buy-plan locks, accept a return that is not linked to its order.
* Legacy routes (`/inventory`, `/orders`, `/admin`) have **no login** (as before). They change piece status directly, so Shopify stock is corrected by "Check and queue fixes" rather than instantly.
* Editing a draft order re-sends all its lines; line-level discounts are carried over, order-level discounts and custom shipping may need re-checking in Shopify.
* Render's free plan sleeps - use Starter so webhooks and the sync worker keep running.
* Tests: `npm test` (fake database; no live Supabase/Shopify calls).
* Google Sheets PO link: see `docs/google-apps-script.gs`.
