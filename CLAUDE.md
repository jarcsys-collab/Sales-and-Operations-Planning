# CLAUDE.md: Sales & Operations Planning (S&OP) web app

Context handed over from a claude.ai chat (Dec 11–15, 2026). Read this before doing anything.

## Owner and how she works
- **Celina** is the Supply Chain Director at an IVD (in-vitro diagnostics) distributor in the Philippines (Metro Manila, Asia/Manila timezone).
- **She wants Claude to carry out the actions itself**: git, GitHub, deploys, fixes. Don't hand her commands to run.
  - Exceptions: she types passwords, API keys and other secrets herself, and she approves anything that costs money.
- When editing the app:
  - change only what she asked for;
  - keep every earlier fix, for example pinned table headers.

## Goal
Replace her Power BI "Purchase Plan" report (and the team's monthly S&OP Excel file) with a web app.
- **Stack:** Node.js (Express) + MongoDB (Atlas) + Render, code on GitHub.
- **Repo:** `jarcsys-collab/sales-and-operations-planning`. Private. She is creating it empty.
- **Transaction data** comes from **Microsoft Business Central** (online, OData v4 + Entra ID client credentials).
- **Reference / master data** comes from **monday.com** (GraphQL API).

## Status
**Done: Module 1, the Integration page (`/integration`)**
- Per-dataset **Sync now**, a sync button per source, and **Sync all**.
- **Refresh type** dropdown:
  - Incremental: item ledger by Entry No.
  - Full refresh: last 7 months.
- Every sync is an **upsert**, keyed by business key plus a content hash:
  - inserted, updated or unchanged;
  - snapshot records missing from the source get `_active:false` and are never deleted;
  - duplicate source keys are reported;
  - rows with no key are skipped;
  - inventory lots are summed per item, location and lot.
- Runs are logged in `sync_runs`, shown in a Run History table with dataset and status filters.
- One run per dataset at a time. Runs interrupted by a restart are marked failed when the server boots.
- Demo mode (`MOCK_MODE=true`, or the fallback when credentials are missing) generates data from her Purchase Plan export (`data/mock-fixture.json`).
- In-memory store when `MONGODB_URI` isn't set (demo only).
- Access control:
  - HTTP Basic login via `APP_USER` / `APP_PASSWORD`;
  - the cron job authenticates with the `x-sync-key` header (`SYNC_API_KEY`).
- `render.yaml` defines the web service only. The nightly cron (`scripts/trigger-sync.js`) was dropped on Dec 15 to avoid cost; the script is kept for later.

**Tested with demo data and the in-memory store.** On Dec 15, 2026, on Celina's Windows PC, `npm run demo` works (via `cross-env`) and Sync all succeeds. Her Atlas cluster "SNOP" connects (ping ok; the `snop` database is still empty). Real BC and monday aren't connected yet.

**Done: Module 2, the Purchase Plan (`/purchase-plan`)**, built Dec 15, 2026.
- `src/planning/purchasePlan.js` computes it, `src/planning/config.js` holds the settings (env `PLAN_*` overrides), and `src/routes/purchasePlan.js` serves `GET /api/purchase-plan` and `GET /api/purchase-plan/export.xlsx` (exceljs; filters as repeated query params).
- The screen has custom multi-select filters (Business Unit, Division, Supplier, Category), a search box, an "Only items to order" toggle and a "Warehouse & RR detail" column toggle. Pinned header, pinned Product ID/Name columns and a pinned totals row. Click a header to sort. KPI cards. A "How the numbers are calculated" panel lists the assumptions.
- RR uses the last 3 complete months in Manila time; Prev RR uses the 3 before. Near Ex is a lot expiring within 6 months. Possible NearEx and Possible Expiry come from a first-expiry-first-out simulation at the current RR.
- `npm run verify:plan` (`scripts/verify-purchase-plan.js`) runs a demo sync in memory and checks 25 values on each of the 265 products against `data/mock-fixture.json`. **All match.**
  - The demo open POs add In-Transit for 23 products; the export had 0, so the expected values include it.
  - **Known difference from Power BI:** for the 4 duplicate Product IDs, the monday upsert keeps the last row, which is the "(copy)" row with lead time 0. So those items show Safety Stock 0. Fix: delete the copies in monday.
- **Decisions from Celina (Dec 15, 2026):**
  - Ending Inventory signs: confirmed.
  - Possible NearEx/Expiry: the suggested FEFO rule is accepted for now.
  - SOQ: show both the raw value and the value rounded up to MOQ (MOV not applied).
  - Regular/Bidding/Issuance split in BC: unknown. The assumption is Issuance = `Negative Adjmt.` entries, Bidding = sales to `PLAN_BIDDING_CUSTOMERS`, Regular = other sales.
- Still assumed: In-Transit = open PO outstanding qty. TieUp In/Out = stock at `PLAN_TIEUP_*_LOCATIONS` (empty, so 0). OutOfStock = 0. Allocation/Bidding warehouse codes are unset. Real BC location codes for the 4 warehouses are unknown (demo uses PQE/CDO/CEB/DVO).
- **Caution:** with `MONGODB_URI` in `.env`, `npm run demo` writes demo data to Atlas. For local demo tests, set `MONGODB_URI` to empty.

**Datasets** (defined in `src/datasets.js`; BC field names are configurable there):

| id | source | collection | mode | key |
|---|---|---|---|---|
| monday_products | monday | ref_products | snapshot | productId |
| bc_items | bc | bc_items | snapshot | itemNo |
| bc_inventory_lots | bc | bc_inventory_lots | snapshot | itemNo+location+lotNo |
| bc_item_ledger | bc | bc_item_ledger | incremental (Entry_No) | entryNo |
| bc_open_purchases | bc | bc_open_purchases | snapshot | documentNo+lineNo |

## Next steps, in order
1. ~~Push to GitHub~~ (done; the repo is now `jarcsys-collab/Sales-and-Operations-Planning`).
2. ~~MongoDB Atlas~~ (done; cluster "SNOP", connection string in her local `.env`).
3. ~~Render~~ (live Dec 15): https://sales-and-operations-planning-b009.onrender.com, service `srv-dcgca1g473hc739qh15g`, auto-deploys on every push to `main`. Sign-in user `celina`. Blueprint `exs-dcgc13egekts73efurhg` in workspace "Jarc" (`tea-dc35jou7bikc73c5s91g`). Her decisions (Dec 15):
   - web service only: Singapore, free plan. **No nightly cron** (she dropped it to avoid cost; she presses Sync all). To add it back, restore the cron block in `render.yaml` after asking her about the cost.
   - `ALLOW_DEMO_FALLBACK=true` in `render.yaml` until BC and monday are connected.
   - **Before the first real BC sync:** clear the demo data from the Atlas `snop` database (ask her first). The demo item-ledger entries would otherwise stay mixed in, because the ledger syncs incrementally by Entry No. Then set `ALLOW_DEMO_FALLBACK` to `"false"`.
4. ~~Verify the live URL~~ (done: health OK on MongoDB, sign-in enforced, demo data in Atlas). She chose (Dec 15) to keep the current `snop_app` password; it was shown in chat. Don't push her on it again, but it must change if anyone outside her team may have seen it.
5. **Connect BC and monday** (see the README). **Paused Dec 15:** she doesn't have the BC/Entra credentials yet. When she's ready: she creates the Entra app registration (Dynamics 365 Business Central → Application → API.ReadWrite.All, admin consent, client secret), enables it in BC → Microsoft Entra Applications with D365 READ, then gives Claude `BC_TENANT_ID`, `BC_CLIENT_ID`, `BC_ENVIRONMENT`, `BC_COMPANY` (and the secret, or types it into Render herself). Claude saves them on Render and tests the connection. This cloud environment already allows login.microsoftonline.com and api.businesscentral.dynamics.com. Azure CLI device-code sign-in was tried twice and timed out; the portal steps are simpler for her.
   - the BC admin registers an Entra ID app and publishes the OData web services (`items`, `OpenItemLedgerEntries`, `ItemLedgerEntries`, `PurchaseLines`);
   - monday needs an API token, the board ID, and `MONDAY_COLUMN_MAP`.
6. ~~Module 2: the Purchase Plan screen~~ (done). After BC is connected, set the real location codes and the run-rate split (`PLAN_*` env vars).
7. **Later:** a Dashboard, and monthly plan snapshots so months can be compared.

## Where the settings live (never put values in this repo)
Secret values are kept in two places only. **Render is the master copy.** To read one: Render dashboard → service `sales-and-operations-planning-b009` → **Environment** → click the eye icon. Her local `.env` (laptop, `Documents\sales-and-operations-planning\.env`) holds a copy for local runs. Claude's Render tools can list the key names but cannot read values, so when she asks for them, send her to the Render Environment page.

| Key | Where set | Notes |
|---|---|---|
| `MONGODB_URI` | Render, her `.env` | Atlas project "SNOP", cluster `snop.r8piuhd.mongodb.net`, user `snop_app` (readWriteAnyDatabase). The admin user `jarcsys_db_user` is not used by the app. |
| `MONGODB_DB` | `render.yaml` | `snop` |
| `APP_USER` / `APP_PASSWORD` | Render only | User `celina`; Claude generated the password on Dec 15. She should save it in her password manager and may add it to her `.env`. |
| `SYNC_API_KEY` | Render (auto-generated) | Only needed if the nightly cron comes back. |
| `ALLOW_DEMO_FALLBACK` | `render.yaml` | `"true"` until BC and monday are connected. |
| `BC_*` | Render, empty | Fill after the Entra app registration. |
| `MONDAY_*` | Render, empty | Fill once she has the token, board ID and column map. |
| `RENDER_API_KEY` | her `.env` only (not created yet) | Only for laptop Claude sessions; this cloud session uses the Render connector instead. |

## Purchase Plan logic (reverse-engineered from her export; matches all 270 rows)
- **Run rate (RR)** = monthly average over the last 3 months = Regular + Bidding + Issuance Slip.
  - Prev RR = the 3 months before that.
- **Safety Stock** = RR × LeadTime (months).
- **Reorder Point** = Safety Stock + RR.
- **Near Ex / Good Stock** totals = sum of the warehouses: Parañaque, CDO, Cebu, Davao.
- **Total Inventory** = Near Ex + Good Stock.
  - The "Main Warehouse, Alloc and Bidding" total also adds the Allocation and Bidding warehouses.
- **Inventory Months** = Total Inventory ÷ RR (blank when RR = 0).
- **Ending Inventory** = Total Inventory (incl. Alloc/Bidding) + In-Transit + TieUp In − TieUp Out − OutOfStock − RR.
  - The signs of these adjustments are assumed: all were 0 in the export. **Confirm with Celina.**
- **Ending Inventory Months** = Ending Inventory ÷ RR.
- **SOQ** = max(0, Safety Stock − Ending Inventory) and max(0, Reorder Point − Ending Inventory).
- The report excludes these warehouses: Demo In/Out (Cebu, Parañaque), Demo Consumable Davao, Demo, In Transit, Indo Jakarta (Veterinary), Parañaque Warehouse 2, Serv, Service Unit In/Out, Swap, Tie Up, Tie-up In/Out.
  - It also filters to `regular_special` = ROUTINE BASED or ROUTINE.
- **Business units:** Rapid, POCT, Automation, CAG.
- **Divisions:** Immuno-Life Science-Rapids, Chem-Electro-Urine, POCT (Clover-ISTAT), Hema-Coag, CAG.

## Open questions for Celina
1. ~~Ending Inventory signs~~ (confirmed). What are the BC sources for TieUp In/Out and OutOfStock?
2. ~~Possible NearEx / Expiry~~ (FEFO assumption accepted). Is 6 months the right Near Ex window?
3. ~~SOQ rounding~~ (both columns shown). Should MOV be applied, and how (price per unit)?
4. In BC, how are Regular, Bidding and Issuance Slip told apart: document type, customer group, dimension or location?
5. Which monday board holds the product master, and what are its column IDs?
6. Who uses the app: only her, or her team too (per-email access like her other portal)?

## Data issues found
- Duplicate Product IDs in the export: 807-ABB-CLE-001, 807-ABB-BIO-005, 807-ABB-BIO-011, 807-ABB-BIO-030.
- One "(copy)" row with no Product ID.
- Two rows with no category.

## UI style (her standing preferences: apply to every screen)
- **Colours:** JARC teal **#069494** exactly, never darker. Teal header bars, table headers and section bars with white bold text. Light teal row tints, pale aqua page background.
- **Font:** Inter (bundled locally via @fontsource-variable/inter).
- **Icons:** thin Lucide line icons only (bundled via the `lucide` package). No emoji or text glyphs.
- **Hover effects:**
  - rows light up with a teal accent on hover;
  - column headers brighten on hover;
  - filter boxes lift slightly with a soft shadow.
- **Dropdowns:** custom, solid and opaque, all styled the same (no native OS lists), with the hovered item highlighted.
- **Tables:** pinned/sticky headers.

## Layout
```
server.js                   Express app, auth, static, boot
src/db.js                   MongoDB connection (+ in-memory demo store)
src/datasets.js             dataset registry + BC field mapping
src/connectors/bc.js        Business Central OAuth + OData paging/retry
src/connectors/monday.js    monday GraphQL paging + column map
src/connectors/mock.js      demo data from the Purchase Plan export
src/sync/engine.js          upsert engine, run log, locking
src/routes/integrations.js  GET /api/integrations, POST /sync, GET /runs
src/planning/config.js      Purchase Plan settings (warehouse codes, RR split, near-ex window)
src/planning/purchasePlan.js Purchase Plan calculation + filters
src/routes/purchasePlan.js  GET /api/purchase-plan, GET /api/purchase-plan/export.xlsx
public/purchase-plan.html   Purchase Plan screen
scripts/verify-purchase-plan.js  checks the plan against the Power BI export
public/integration.html     Integration page (single file: HTML/CSS/JS)
scripts/trigger-sync.js     used by the Render cron job
render.yaml, .env.example, README.md
```

## Run
```bash
npm install
npm run demo      # http://localhost:3000/integration with demo data
```
