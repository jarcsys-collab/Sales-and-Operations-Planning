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
- `render.yaml` defines the web service plus a nightly cron at 18:00 UTC (2 AM Manila), which runs `scripts/trigger-sync.js`.

**Tested only with demo data and the in-memory store.** Real BC, monday.com and MongoDB were unreachable from the sandbox.

**Datasets** (defined in `src/datasets.js`; BC field names are configurable there):

| id | source | collection | mode | key |
|---|---|---|---|---|
| monday_products | monday | ref_products | snapshot | productId |
| bc_items | bc | bc_items | snapshot | itemNo |
| bc_inventory_lots | bc | bc_inventory_lots | snapshot | itemNo+location+lotNo |
| bc_item_ledger | bc | bc_item_ledger | incremental (Entry_No) | entryNo |
| bc_open_purchases | bc | bc_open_purchases | snapshot | documentNo+lineNo |

## Next steps, in order
1. **Push to GitHub.** Once Celina confirms the empty repo exists, push to `main` (initial commit). Use `gh` / git with her login.
2. **MongoDB Atlas.** Walk her through it in the browser: free cluster, database user (she types the password), network access 0.0.0.0/0 (Render has no fixed IPs on basic plans), connection string.
3. **Render.** She signs in with GitHub. Then:
   - create a Blueprint from the repo;
   - she pastes the secrets into Render's environment variables;
   - check the plan prices with her before confirming (the cron job may cost money; the Sync buttons are the free alternative);
   - set `ALLOW_DEMO_FALLBACK=false` in production once live credentials are set.
4. **Verify the live URL.** Run a sync and check the counts in MongoDB.
5. **Connect BC and monday** (see the README):
   - the BC admin registers an Entra ID app and publishes the OData web services (`items`, `OpenItemLedgerEntries`, `ItemLedgerEntries`, `PurchaseLines`);
   - monday needs an API token, the board ID, and `MONDAY_COLUMN_MAP`.
6. **Module 2: the Purchase Plan screen**, which reproduces the Power BI report from the synced collections.
7. **Later:** a Dashboard, and monthly plan snapshots so months can be compared.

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
1. Are the directions of the In-Transit, TieUp In/Out and OutOfStock adjustments in Ending Inventory right?
2. How are **Possible NearEx** and **Possible Expiry** calculated? They're probably lot expiry dates compared with the run rate, using `bc_inventory_lots`.
3. Should the SOQ round up to the MOQ (and MOV)?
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
public/integration.html     Integration page (single file: HTML/CSS/JS)
scripts/trigger-sync.js     used by the Render cron job
render.yaml, .env.example, README.md
```

## Run
```bash
npm install
npm run demo      # http://localhost:3000/integration with demo data
```
