# Build plan vs code

Every step of the Timanti IMS build plan, and where it is built. ✅ = built and covered by tests.

## Phase 1: Foundation

| # | Step | Status | Where |
|---|---|---|---|
| 1 | Piece Registry: one record per physical piece (design code, SKU, jewel code, weights, certificate, location, status). Search a jewel code and see the whole piece | ✅ | `inventory/pieces.js`, Scan / Pieces screens |
| 2.1 | Import Gati inventory data | ✅ | `jewelCodes.js` `/import/gati`, Import screen |
| 2.2 | Import Shopify products and variants | ✅ | `shopify/catalog.js`, Import screen |
| 2.3 | Match by Gati ID, SKU, Shopify IDs, verified jewel code | ✅ | `catalog.matchPieces` |
| 2.4 | Find pieces with missing codes | ✅ | `TMP-` codes, `code_status` |
| 2.5 | Missing Jewel Code screen | ✅ **added now** | Jewel codes screen, "IMS pieces that need a jewel code" (the API existed, the screen did not) |
| 2.6 | Authorised staff verify or assign a code | ✅ **added now** | Assign / Verify buttons (admin) |
| 2.7 | Duplicate check before saving | ✅ | `/jewel-codes/check` before assign, "Check duplicates" button |
| 2.8 | History of who assigned / changed a code | ✅ | `jewel_code_history`, "Code history" button |
| 3.1-3.2 | Unique QR per piece, printed with the readable code | ✅ | `scan.js` labels, Print label |
| 3.3-3.5 | Scan screen, phone camera, USB / Bluetooth scanners | ✅ | Scan screen |
| 3.6-3.7 | Scan opens that exact piece from Supabase | ✅ | `/scan/:code` |
| 3.8 | Actions: Receive, Transfer, Sell, **Stock Count** | ✅ **Stock Count added now** | piece drawer (also Return, Exchange, Buy plan, Repair) |

## Phase 2: Stock and Shopify

| # | Step | Status | Where |
|---|---|---|---|
| 4 | Locations (MH-HQ, KA-HSR, KA-TEST), stock per location, transfers, scan out, in_transit, scan in | ✅ | `locations.js`, `transfers.js` |
| 5 | Supabase connection, webhooks, signature check, dedupe, quantity rule, GraphQL updates, retry queue, reconciliation | ✅ | `shopify/sync.js`, `shopify/webhooks.js` |
| 5 | "Decide first" rule | ✅ | `src/lib/status.js`: only `available` counts in Shopify |

## Phase 3: Sales and orders

| # | Step | Status | Where |
|---|---|---|---|
| 6 | Draft order, scan, availability check, jewel code on the line, reservation, convert, release, fulfilled line -> exact code | ✅ | `sales/drafts.js`, `orderHandlers.js` |
| 7 | MTO record, order line, PO, Google Sheets, progress, receive at HQ, assign code, link, allocate and dispatch | ✅ | `mto/mto.js`, `docs/google-apps-script.gs` |

## Phase 4: After-sales and stock control (built now)

| # | Step | Where |
|---|---|---|
| 8 Return 1 | Find the original Shopify order | `GET /returns/order?q=#1234`, "Find order" |
| 8 Return 2-3 | Scan the piece, verify it belongs to the order (admin override with reason) | `POST /returns` |
| 8 Return 4-5 | Return reason, status `returned_qc` | `POST /returns` |
| 8 Return 6-8 | Inspect, approve / hold / repair; available only after approval | `POST /returns/:id/qc` |
| 8 Return 9 | Shopify refund recorded separately | `POST /returns/:id/refund` + `refunds/create` webhook |
| 8 Exchange 1-2 | Scan old piece, receive and inspect | `POST /exchanges` (same QC as returns) |
| 8 Exchange 3-6 | Scan replacement, difference by rule, link both codes, allocate replacement | `POST /exchanges/:id/replacement` |
| 8 Exchange 7 | Shopify order / refund updated, replacement handed over | `POST /exchanges/:id/complete` |
| 9 1-5 | Source/destination, scan pieces, **challan generated**, dispatch, in_transit | `transfers.js`, `GET /transfers/:id/challan`, printable challan |
| 9 6-8 | Receiving scan, full or **partial receipt**, **missing / damaged** items | `POST /transfers/:id/receive` (`condition: damaged`), `POST /transfers/:id/close` |
| 10 Buy plan 1-4 | Select piece, link to customer plan, lock (`locked`), block other sales | `POST /buy-plans` |
| 10 Buy plan 5 | Instalment progress | `POST /buy-plans/:id/payments` |
| 10 Buy plan 6 | Complete or release | `/complete`, `/release` (admin) |
| 10 Repair 1-6 | Scan, job, reason + condition, progress, receive + inspect, close | `aftersales/repairs.js` |
| 11 1-3 | Location, session, expected inventory loaded | `POST /stock-counts` |
| 11 4-6 | Scan, compare, missing / unexpected / duplicate | `POST /stock-counts/:id/scan`, `/submit` |
| 11 7-8 | Supervisor approval, adjustments applied | `POST /stock-counts/:id/approve` (admin) |
| 11 9 | Reconcile with Shopify | changes queue sync jobs; "Check against Shopify" |
| 12 | Reports: stock by location, by category, weight, ageing, movement, MTO, missing codes, returns, stock counts, Gati reconciliation | `reports/reports.js`, Reports screen (CSV download) |

## Fixed while checking

* `test/receive.test.js`: 4 tests failed because the test's pretend Shopify still expected an older query (`first: 25`) and an older partial-code search rule. The tests now match the current code. All 75 tests pass.
* README listed `.github/workflows/ci.yml`, but it was not in the repo. It is added.
* Setup check now also checks the Phase 4 tables (migration 007).

## Before using Phase 4

1. Run `db/migrations/007_ims_phase4.sql` in the Supabase SQL editor (after 001-006).
2. Optional rules in Render > Environment: `EXCHANGE_DEDUCTION_PERCENT` (default 0), `BUY_PLAN_OVERDUE_DAYS` (default 35).
3. KA-TEST testing mode still applies: returns, repairs, buy plans and stock counts can only change pieces at test locations.
