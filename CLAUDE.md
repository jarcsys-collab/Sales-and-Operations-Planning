# CLAUDE.md: Sales & Operations Planning (S&OP) web app

Context handed over from a claude.ai chat (Dec 11–15, 2026). Read this before doing anything.

## Owner and how to work here
- **Celina** (owner) is the Supply Chain Director at an IVD (in-vitro diagnostics) distributor in the Philippines (Metro Manila, Asia/Manila timezone). She set up the accounts and handed the build over on Dec 15. **The next person to work here may be her or a teammate.** Treat them the same way.
- **Claude does the work itself:** code, git, GitHub pushes, Render deploys and settings, checks on the live app. Don't hand people commands to run when you can run them.
- **When a credential or account access is needed:** open `docs/CREDENTIALS.md` and walk the person through the matching section step by step. Say exactly where to click and what to copy, and say whether it is secret. Prefer them typing secrets into Render's Environment page. Then you check the key is set and test.
- **Ask first** before anything that costs money (Render paid plans or cron, Atlas tier changes, extra seats), and before deleting data.
- When editing the app:
  - change only what was asked;
  - keep every earlier fix, for example pinned table headers;
  - after each finished piece: commit, push to `main` (that redeploys Render automatically), then check the live app.
- **Skipped for now (her decision, Dec 15): Microsoft Entra and Business Central.** Don't start them unless asked. Steps to resume are in `docs/CREDENTIALS.md` §5.
- **No sample data (her decision, Dec 17).** `ALLOW_DEMO_FALLBACK=false` on Render: a source without credentials shows "Not configured" and Sync all skips it. The demo BC data was removed from Atlas. Never switch demo data back on in production; local demo runs must use the in-memory store.
- **Where Claude runs:** a claude.ai cloud session has the Render and MongoDB Atlas connectors (Atlas is read-only). Its network allows the live app, Microsoft login, the BC API, api.monday.com and jarc-database.onrender.com; add other hosts with `update_environment` when needed. A Claude Code session on someone's laptop has their `.env`, and needs `RENDER_API_KEY` for Render.
- Commit `e8f82e0` shows as "Unverified" on GitHub (made from her laptop). She decided to leave it; never rewrite history on `main`.

## Goal
Replace her Power BI "Purchase Plan" report (and the team's monthly S&OP Excel file) with a web app.
- **Stack:** Node.js (Express) + MongoDB (Atlas) + Render, code on GitHub.
- **Repo:** `jarcsys-collab/Sales-and-Operations-Planning` (private). **Live app:** https://sales-and-operations-planning-b009.onrender.com (sign-in details: `docs/CREDENTIALS.md` §1).
- **Transaction data** (sales, stock) comes from **JARC Fabric** (read-only API over the BC data, connected Dec 17). A direct **Microsoft Business Central** connection (OData v4 + Entra ID) is built but skipped for now.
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


**Done: monday.com connected (Dec 17, 2026).** Board **Product Database - JARC** (`381293194`, workspace jarcgroup), about 3,750 items in 11 groups.
- Column map (in `render.yaml`): productId = "New Product Id" (`text96`), businessUnit = "Business Unit 2026" (`color_mksn7991`), division = the column titled "Business Unit" (`status8`, it holds division names), supplier = "Supplier", category = "Regular / Special" (`status7`), uom = "UOM" (`sku`), moq = "MOQ (Minimum Order Quantity)" (`text069`), mov = "MOV (Minimum Order Value)" (`text6`). Checked against the Power BI export: all 265 products match on every one of these fields.
- One record per Product ID (`src/connectors/monday.js` `dedupe`): group ACTIVE, then FOR VALIDATION, then other groups, then inactive/archive/duplicate groups; a "(copy)" row only if nothing else. That matches Power BI and fixes the 4 duplicate IDs. Items without a Product ID (about 450) are skipped. Each record also stores `mondayItemId` and `mondayGroup`.
- `GET /api/integrations/monday/preview?n=10` shows the mapping, unmapped columns and sample products.
- Purchase Plan shows only monday groups **ACTIVE** and **FOR VALIDATION** (`PLAN_MONDAY_GROUPS`), plus the Regular/Special filter. Checked Dec 17: that gives the export's 265 products plus 1 new ACTIVE one (266). The other routine rows sit in PRODUCT UOM RETAIN, INACTIVE RETAIN, MDX manufacturing and duplicate groups.
- **Lead time and shelf life are NOT on the board** (no column holds the export's values; the SL columns "MFG TO EXPIRY SL", "GUARANTEED SL" and "ACCEPTED SL" are different numbers). Options offered Dec 17: add "Lead Time (months)" / "Shelf Life (months)" number columns to the board (picked up automatically by title), or load the Power BI export values. **She chose to leave it for now**; don't raise it again unless she asks. Until then they are 0, so Safety Stock is 0.
- The token is stored on Render only (`MONDAY_API_TOKEN`). It is a personal monday token (scope me:write); if that person leaves, create a new one (`docs/CREDENTIALS.md` §4).

**Done: JARC Fabric connected (Dec 17, 2026): real sales and stock.** Source `fabric` (`src/connectors/fabric.js`), the read-only external API of the JARC database app (`jarc-database.onrender.com`), which republishes BC data for all companies (MEDTEK PH, MAN PHARMA, JARCET, MDX). Key: `FABRIC_API_KEY` on Render only (`docs/CREDENTIALS.md` §4a); it goes in the `Authorization: Bearer` header, **never in a URL**.
- `fabric_inventory` (snapshot): open item ledger entries, summed per company+item+location+lot (about 2,900 lots). `fabric_sales` (incremental by invoice date): invoice and credit memo lines, base-UOM qty; full refresh = last 7 months, incremental re-reads from 35 days before the last date to catch cancellations.
- The Purchase Plan uses Fabric when the key is set (`PLAN_DATA_SOURCE`, default `fabric`; `bc` = BC/demo path, used by `npm run verify:plan`). Main warehouses on Render: PRQ01 Parañaque, CDO01, CEB01, DVO01 (`PLAN_WAREHOUSES` in `render.yaml`); every other location (OVF01, CRK*, *-OBS, *-DM*, *-SU*, *-TUI/TUO, IN-TRANSIT, REG1–4, SWAP, PRQ-SAL/DEF/EVA/ADMIN, ...) is left out, as in Power BI.
- RR from Fabric: cancelled invoices excluded; credit memos subtracted (their qty carries its sign); Bidding = `sales_type` "Bidding", Regular = the rest. Checked against the Power BI export (Sep–Nov 2026): 169 of 265 products match exactly (e.g. 807-ABB-NOW-001 RR 1,433); the rest look like snapshot timing. **Issuance Slip and open POs (In-Transit) are not in Fabric**, so they are 0. Tie-up locations left unset (Power BI had 0).
- Stock doesn't match the export exactly: the export is an older snapshot.

**Done: JARC Fabric second key "S&OP2" (Dec 18, 2026).** Source `fabric2` (`fabric.sop2` in `src/connectors/fabric.js`), key `FABRIC_SOP2_API_KEY` on Render only. Datasets: `fabric_issuance` (snapshot, full history; ~3,600 placeholder rows with item "0"/blank skipped), `fabric_purchase_orders` (snapshot, full history, ~21,000 lines), `fabric_receiving` (snapshot, ~6,300), `fabric_sales_orders` (incremental, last 12 months, API filter `itemLines=true`: since the Dec 2026 refresh the dataset has ~2 million rows, ~98% of them order headers without an item), `fabric_customer_ledger` (incremental, last 12 months, ~85,000 rows). Issuance and sales orders have no unique business key, so they use the API row id (`rowId`).
- The connector queues exports per key (the API allows one at a time) and resumes a 10-minute-cut export from its cursor. A full sync of all five takes about 10 minutes.
- **Purchase Plan:** RR Issuance Slip now = Fabric issuance quantities (all reasons, all warehouses). Power BI showed 0 for every product, so ask which reasons count as demand. Open PO quantity is NOT used for In-Transit: old Released POs never closed (e.g. 807-ABB-NOW-001 shows 203,907 open) and it matched Manual InTransit on only ~60 of 264 products; In-Transit stays manual.
- **Freshness (Dec 23 /status):** sales orders to Dec 29 (refreshed; ~2.0M rows), receiving reports to Dec 18, issuance still to Nov 9 (thin after Aug: 66 rows in Sep, 9 in Oct, 1 in Nov), purchase orders still to Oct 20. Lead time could not be reproduced from PO/receipt dates (best rule matched 52 of 213 within half a month).

**Datasets** (defined in `src/datasets.js`; BC field names are configurable there):

| id | source | collection | mode | key |
|---|---|---|---|---|
| monday_products | monday | ref_products | snapshot | productId |
| bc_items | bc | bc_items | snapshot | itemNo |
| bc_inventory_lots | bc | bc_inventory_lots | snapshot | itemNo+location+lotNo |
| bc_item_ledger | bc | bc_item_ledger | incremental (Entry_No) | entryNo |
| bc_open_purchases | bc | bc_open_purchases | snapshot | documentNo+lineNo |
| fabric_inventory | fabric | fabric_inventory_lots | snapshot | company+itemNo+location+lotNo |
| fabric_sales | fabric | fabric_sales | incremental (invoice date) | company+invoiceNo+lineNo+docType |
| fabric_issuance | fabric2 | fabric_issuance | snapshot | rowId |
| fabric_purchase_orders | fabric2 | fabric_purchase_orders | snapshot | company+documentNo+lineNo |
| fabric_receiving | fabric2 | fabric_receiving | snapshot | company+receiptNo |
| fabric_sales_orders | fabric2 | fabric_sales_orders | incremental (order date) | rowId |
| fabric_customer_ledger | fabric2 | fabric_customer_ledger | incremental (posting date) | rowId |

## Next steps, in order
1. ~~Push to GitHub~~ (done; the repo is now `jarcsys-collab/Sales-and-Operations-Planning`).
2. ~~MongoDB Atlas~~ (done; cluster "SNOP", connection string in her local `.env`).
3. ~~Render~~ (live Dec 15): https://sales-and-operations-planning-b009.onrender.com, service `srv-dcgca1g473hc739qh15g`, auto-deploys on every push to `main`. Sign-in user `celina`. Blueprint `exs-dcgc13egekts73efurhg` in workspace "Jarc" (`tea-dc35jou7bikc73c5s91g`). Her decisions (Dec 15):
   - web service only: Singapore, free plan. **No nightly cron** (she dropped it to avoid cost; she presses Sync all). To add it back, restore the cron block in `render.yaml` after asking her about the cost.
   - `ALLOW_DEMO_FALLBACK=false` since Dec 17 (no sample data).
   - Demo BC data was cleared from Atlas on Dec 17 (`POST /api/integrations/clear-demo`), so the first real BC sync starts clean.
4. ~~Verify the live URL~~ (done: health OK on MongoDB, sign-in enforced, demo data in Atlas). She chose (Dec 15) to keep the current `snop_app` password; it was shown in chat. Don't push her on it again, but it must change if anyone outside her team may have seen it.
5. **Connect BC** (monday done Dec 17). BC/Entra **skipped for now** (see above). Earlier BC notes: she doesn't have the BC/Entra credentials yet. When she's ready: she creates the Entra app registration (Dynamics 365 Business Central → Application → API.ReadWrite.All, admin consent, client secret), enables it in BC → Microsoft Entra Applications with D365 READ, then gives Claude `BC_TENANT_ID`, `BC_CLIENT_ID`, `BC_ENVIRONMENT`, `BC_COMPANY` (and the secret, or types it into Render herself). Claude saves them on Render and tests the connection. This cloud environment already allows login.microsoftonline.com and api.businesscentral.dynamics.com. Azure CLI device-code sign-in was tried twice and timed out; the portal steps are simpler for her.
   - the BC admin registers an Entra ID app and publishes the OData web services (`items`, `OpenItemLedgerEntries`, `ItemLedgerEntries`, `PurchaseLines`);
6. ~~Module 2: the Purchase Plan screen~~ (done). After BC is connected, set the real location codes and the run-rate split (`PLAN_*` env vars).
7. **Later:** a Dashboard, and monthly plan snapshots so months can be compared.

## Where the settings live (never put values in this repo)
Step-by-step instructions for getting or changing each credential are in **`docs/CREDENTIALS.md`**. Secret values are kept in two places only. **Render is the master copy.** To read one: Render dashboard → service `sales-and-operations-planning-b009` → **Environment** → click the eye icon. Her local `.env` (laptop, `Documents\sales-and-operations-planning\.env`) holds a copy for local runs. Claude's Render tools can list the key names but cannot read values, so when she asks for them, send her to the Render Environment page.

| Key | Where set | Notes |
|---|---|---|
| `MONGODB_URI` | Render, her `.env` | Atlas project "SNOP", cluster `snop.r8piuhd.mongodb.net`, user `snop_app` (readWriteAnyDatabase). The admin user `jarcsys_db_user` is not used by the app. |
| `MONGODB_DB` | `render.yaml` | `snop` |
| `APP_USER` / `APP_PASSWORD` | Render only | User `celina`; Claude generated the password on Dec 15. She should save it in her password manager and may add it to her `.env`. |
| `SYNC_API_KEY` | Render (auto-generated) | Only needed if the nightly cron comes back. |
| `ALLOW_DEMO_FALLBACK` | `render.yaml` | `"false"` (no sample data, Dec 17). |
| `BC_*` | Render, empty | Fill after the Entra app registration. |
| `MONDAY_API_TOKEN` | Render only | Set Dec 17. |
| `MONDAY_BOARD_ID`, `MONDAY_COLUMN_MAP` | `render.yaml` | Not secret. |
| `FABRIC_API_KEY` | Render only | JARC Fabric sales + inventory, read-only. Set Dec 17. Bearer header only, never in a URL. |
| `FABRIC_SOP2_API_KEY` | Render only | Second JARC Fabric key "S&OP2" (issuance, POs, receiving, sales orders, customer ledger). Set Dec 18. |
| `PLAN_WAREHOUSES` | `render.yaml` | PRQ01, CDO01, CEB01, DVO01. |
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

## Newer export studied: "Purchase Plan (14).xlsx" (Dec 17, 2026; data as of Dec 16)
Sheet "Export", 269 rows × 49 columns (265 products + the 4 "(copy)" rows). Not stored in the repo.
- **Every formula re-checked, 269/269 rows:** RR = Regular + Bidding + Issuance; Safety Stock = RR × LeadTime; ROP = SS + RR; Total Inventory = Near Ex + Good Stock; Main WH/Alloc/Bidding = that + Allocation + Bidding; Inventory Months = Total Inventory ÷ RR (0 when RR = 0); **Ending Inventory = Main WH/Alloc/Bidding + Manual InTransit + TieUp In − TieUp Out − OutOfStock (Current) − RR**; Ending Months = Ending ÷ RR (blank when RR = 0); SOQ = max(0, SS or ROP − Ending).
- **Columns the app doesn't have yet:** Last Transaction Date (= last sales invoice date of the item), Prev RR split into Regular / Bidding / Issuance, **Manual InTransit** (typed in by the team, up to 15,000; 75 products have one), OutOfStock (Current) (counts 1–7 on 22 products; subtracted in Ending Inventory), RunRate OutOfStock (3 months) (shown only, not used in any formula).
- **Lead Time and Shelf Life now have values:** fractional averages (e.g. 6.3754 months; Shelf Life "Ave. Months" 21.14 = 148/7). Shelf Life looks like the average months from receipt to expiry over the item's receipts; Lead Time probably the average PO-to-receipt time. Neither is in monday or JARC Fabric. (She said leave lead time/shelf life for now.)
- **Near Ex is 0 for every product** in this export, while the app (6-month rule on Fabric lots) finds near-ex stock on 65 products. Ask how Power BI defines Near Ex now.
- **Possible NearEx / Possible Expiry** don't match the app's FEFO rule or any simple formula. 704-INF-GNL-001 shows Possible Expiry 73,830 with only 678 in stock, which looks like a Power BI error.
- **Compared with the live app (Dec 17):** same products (264, plus 807-ABB-BIO-010 and 809-ABB-LIT-001 only in the app); business unit, division, supplier, category, UOM, MOQ, MOV all match. RR matches on 159/264 and stock on 77/264, mainly because **JARC Fabric is behind**: its sales end Nov 26, 2026 and its inventory snapshot is as of about Nov 11, while the export is Dec 16.

## Open questions for Celina
1. ~~Ending Inventory signs~~ (confirmed). What are the BC sources for TieUp In/Out and OutOfStock?
2. ~~Possible NearEx / Expiry~~ (FEFO assumption accepted). Is 6 months the right Near Ex window?
3. ~~SOQ rounding~~ (both columns shown). Should MOV be applied, and how (price per unit)?
4. In BC, how are Regular, Bidding and Issuance Slip told apart: document type, customer group, dimension or location?
5. ~~Which monday board~~ (Product Database - JARC). **Where do Lead Time and Shelf Life come from?** They aren't on the board.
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
src/connectors/monday.js    monday GraphQL paging, column map (by ID or title), one row per Product ID
src/connectors/fabric.js    JARC Fabric API: NDJSON export streaming, one connector per key (fabric, fabric2/sop2)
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
docs/CREDENTIALS.md         step-by-step: where to get every key, password and account access
```

## Run
```bash
npm install
npm run demo      # http://localhost:3000/integration with demo data
```
