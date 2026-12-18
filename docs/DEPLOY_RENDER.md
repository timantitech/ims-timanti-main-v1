# Deploy on Render: KA-TEST testing with real data

This repo is your existing `timanti-fulfillment-middleware` project, updated with the IMS.
`render.yaml` runs it in **KA-TEST testing mode** (`IMS_TEST_ONLY=true`):

| | In KA-TEST testing mode |
|---|---|
| Your real Supabase data | ✅ Everything is visible (all pieces, all locations) |
| Changes at **KA-TEST / KA-TEST-2** | ✅ Receive, transfer, customer collection, hold, repair, draft orders, MTO |
| Changes at **MH-HQ, KA-HSR** (live stores) | 🔒 View only, refused by the server |
| Shopify orders / webhooks | 🔒 Ignored here. Your Fly.io app keeps handling real orders |
| Completing a draft order (= a real Shopify order) | 🔒 Off. Cancel test drafts instead |
| Stock sync to Shopify | Only ever KA-TEST, and only after you set `SHOPIFY_SYNC_ENABLED=true` |
| Old `/orders`, `/inventory`, `/admin` routes (no login) | 🔒 Off here |

## A. Update the GitHub repo
**Git:** delete the old Fly auto-deploy, copy this project over your clone, push:
```
git rm .github/workflows/deploy.yml
git add -A
git commit -m "IMS + KA-TEST testing mode"
git push origin main
```
**GitHub website:** Add file -> Upload files -> drag in everything (on Mac, `Cmd + Shift + .` shows hidden files like `.github`) -> Commit.
Then open `.github/workflows/deploy.yml` -> trash icon -> Commit.

> Do step C (Render variables) **before** pushing, or the first deploy stops with "Missing SUPABASE_URL" (Render keeps the previous version running, nothing breaks).

## B. Prepare Supabase (your live database, about 5 min)
1. Optional but recommended: Supabase -> **Database -> Backups** and check a recent backup exists.
2. **SQL Editor** -> run `db/migrations/001_ims_phase1.sql`, then `002` to `008` in order (safe to run twice). `007_ims_phase4.sql` adds returns, exchanges, repairs, buy plans, stock counts and challans; `008` adds repair details on transfers.
   These files only **add** new tables and columns. They do not change or delete existing data, with one deliberate
   exception: `004` makes sure KA-TEST and KA-TEST-2 are **not** "fulfils online" in your `locations` table, so the live app
   can never give a test piece to a real customer order. `004` also creates the second test location **KA-TEST-2**.
3. **Project Settings -> API**: copy the **Project URL** and the **service_role** key.

## C. Render variables
Render -> your service -> **Environment**. Add or check:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | Project URL from B3 |
| `SUPABASE_SERVICE_KEY` | service_role key from B3 |
| `SHOPIFY_STORE_DOMAIN` | `your-store.myshopify.com` |
| `SHOPIFY_CLIENT_ID` + `SHOPIFY_CLIENT_SECRET` | From your Dev Dashboard app, see [`SHOPIFY_APP.md`](SHOPIFY_APP.md) |
| `SHOPIFY_ACCESS_TOKEN` | Only instead of Client ID + Secret (skip if it is in the Supabase `config` table) |
| `SHOPIFY_WEBHOOK_SECRET` | optional for now (webhooks are ignored in testing mode) |
| `DEMO_MODE` | `false` |
| `IMS_TEST_ONLY` | `true` |
| `SYNC_LOCATIONS` | `KA-TEST` |

Save. After the push in step A, wait for **Live**.

**Check which mode is running:** open `https://YOUR-SERVICE.onrender.com/` (no `/ims`). It shows `"mode"`:
- `REAL DATA - KA-TEST testing mode` -> correct.
- `DEMO - sample data` -> the `"why"` line says exactly which Supabase value is missing or wrong.

As soon as valid Supabase details are set, the app uses real data, even if an old `DEMO_MODE=true` is still there.
KA-TEST testing mode is **on by default**; only `IMS_TEST_ONLY=false` switches it off.
New service instead? **New + -> Blueprint** -> pick the repo: Render asks for the Supabase/Shopify values above.

## D. Test, in this order
1. `https://YOUR-SERVICE.onrender.com/ims` -> sign in with `IMS_ADMIN_API_KEY`. A green **KA-TEST testing mode** label shows at the bottom.
2. **Setup check**: database rows and the two **KA-TEST mode** rows should be green. Each red row says how to fix it.
3. **Dashboard / Pieces**: your real stock is listed. Scan a live piece: it opens **view only**.
4. **Get pieces into KA-TEST** (pick one):
   - Setup check -> **Create demo pieces** (5 pieces at KA-TEST, remove them later with **Remove demo pieces**), or
   - Import -> upload a Gati CSV, then **Receive** the new pieces into KA-TEST.
5. **Receive:** scan a pending piece -> Receive into KA-TEST.
6. **Transfer:** scan a KA-TEST piece -> Add to transfer -> + New transfer to **KA-TEST-2** -> dispatch -> scan in.
7. **Customer collection:** same, with reason **Customer collection** + a name -> arrives **on hold** -> try Sell, then Release hold.
8. **Repair:** reason **Repair** -> arrives as repair -> **Back from repair**.
9. **Draft order:** Sell a KA-TEST piece -> a draft appears in Shopify -> **Cancel** it (completing is switched off).
10. **Jewel codes:** assign a code to a piece with a temporary `TMP-` code.
11. **Tag barcodes:** scan a real tag (USB scanner or **Camera**). If it says *not found*, the panel shows exactly what the barcode
    contains: enter the piece's jewel code and click **Link barcode** (admin). From then on that tag opens the piece in
    scan, transfers and draft orders. For many pieces at once, add a `tag_barcode` column to the Gati CSV.
    The camera reads QR, Code 128, Code 39, Code 93, Codabar, EAN, UPC, ITF and Data Matrix.

### Stock sync to Shopify's KA-TEST location (optional)
1. Make sure a **KA-TEST** location exists in Shopify (Settings -> Locations).
2. Import -> **Import Shopify products**, then **Match pieces**.
3. Locations -> KA-TEST -> Settings -> **Find in Shopify** -> save the ID.
4. Render -> Environment -> `SHOPIFY_SYNC_ENABLED=true` (keep `SYNC_LOCATIONS=KA-TEST`).
5. Receive a matched piece into KA-TEST -> **Shopify sync** shows a *done* job and Shopify's KA-TEST count matches.

### Going fully live later
Set `IMS_TEST_ONLY=false` in `render.yaml`, switch the plan to **Starter**, point the Shopify webhooks to Render
(`npm run register-webhooks`), widen `SYNC_LOCATIONS` step by step, then stop the Fly.io app.

## E. Updating later
Edit code -> `git push` -> Render redeploys automatically (CI runs first on GitHub).

## Troubleshooting
| Symptom | Fix |
|---|---|
| Build fails on Render | Open the deploy log; usually a missing `package-lock.json` (commit it) |
| "That access key is not valid" | Use the exact key from Render -> Environment (no spaces) |
| Setup check: tables red | SQL files not run - repeat step A |
| Setup check: Shopify red | Wrong `SHOPIFY_STORE_DOMAIN` or token / missing scopes (products, inventory, locations, orders, draft_orders) |
| Webhooks rejected (401) | `SHOPIFY_WEBHOOK_SECRET` is not the secret that signs the webhook |
| Pieces not reaching Shopify | Sync switched off, location not in `SYNC_LOCATIONS`, location ID not mapped, or catalogue not imported |
| Service restarts / slow first load | Free plan sleeping - switch to Starter |
| Deploy log: "Missing SUPABASE_URL" | `DEMO_MODE` is false but Supabase variables are empty - add them, or set `DEMO_MODE=true` |
| Still shows sample data | Open the main address `/`: the `why` line names the missing/invalid Supabase value. Fix it in Environment -> Save, rebuild and deploy |
| Data disappeared | Demo mode resets on every deploy/restart - set `DEMO_MODE=false` to use Supabase |
| "KA-TEST testing mode: ... cannot be changed" | Expected for live locations. Use KA-TEST / KA-TEST-2 |
| Tag scan says "not found" | The barcode holds a different number (e.g. Gati tag no.). Link it once from the not-found panel |
| Camera does not read a tag | Hold it flat 10-15 cm away in good light; or use a USB/Bluetooth scanner |
| Setup check: "Test locations" red | Run `004_transfer_reasons.sql` (adds KA-TEST-2) |
