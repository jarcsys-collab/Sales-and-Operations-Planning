# S&OP Planner

A web app for sales and operations planning. It replaces the Power BI Purchase Plan.

**Stack:** Node.js (Express) · MongoDB · Render · GitHub

This first module is the **Integration page** (`/integration`). It refreshes the data that the planning screens will use.

| Source | Dataset | Collection | Refresh |
|---|---|---|---|
| monday.com | Product Master: BU, division, supplier, category, UOM, lead time, MOQ, MOV, shelf life | `ref_products` | Snapshot |
| Business Central | Items | `bc_items` | Snapshot |
| Business Central | Inventory by Location & Lot: open item ledger entries with expiry | `bc_inventory_lots` | Snapshot |
| Business Central | Item Ledger: sales, bidding and issuance slips | `bc_item_ledger` | Incremental by Entry No. |
| Business Central | Open Purchase Lines (In-Transit) | `bc_open_purchases` | Snapshot |

## Purchase Plan (`/purchase-plan`)

Rebuilds the Power BI Purchase Plan from the synced collections: run rate, safety stock, reorder point, Near Ex and Good Stock per warehouse, ending inventory, SOQ (raw and rounded up to MOQ), and Possible NearEx / Possible Expiry. It has filters for Business Unit, Division, Supplier and Category, a text search, and an Excel export (`GET /api/purchase-plan/export.xlsx`). The formulas are in `src/planning/purchasePlan.js`. BC location codes, the near-expiry window and the run-rate split are in `src/planning/config.js`, and each can be overridden with a `PLAN_*` env var (see `.env.example`). The screen lists every assumption that's still open.

`npm run verify:plan` syncs demo data into the in-memory store and checks the plan against the Power BI export (`data/mock-fixture.json`).

## How the upsert works

Each record gets a key built from its key fields (for example `itemNo|location|lotNo`) and a hash of its content.

- **Inserted:** the key is new.
- **Updated:** the key exists but the content changed.
- **Unchanged:** same content. Only `_lastSeenAt` is touched.
- **Inactive:** a snapshot dataset no longer contains the record. It is kept with `_active: false`, never deleted.

Two more checks run on every sync:

- If the source has the same key more than once, the run reports the duplicate keys. For inventory lots, the quantities are summed instead.
- Rows without a key value are skipped and counted.

**Incremental** pulls only ledger entries after the last Entry No. **Full refresh** pulls the last `BC_LEDGER_LOOKBACK_MONTHS` months again.

Every run is logged in `sync_runs` and shown in Run History. The same dataset can't run twice at the same time.

**Credentials and access:** see [docs/CREDENTIALS.md](docs/CREDENTIALS.md) for where to get every key and password, step by step.

## Run locally

```bash
npm install
cp .env.example .env   # fill in what you have
npm run demo           # demo data → http://localhost:3000 (uses MongoDB if .env sets MONGODB_URI)
```

Without `MONGODB_URI` the app uses an in-memory store. That is for demo only, and the data is lost on restart.

## Deploy on Render

1. Push this folder to GitHub: jarcsys-collab/sales-and-operations-planning.
2. In Render, create a **Blueprint** from the repo. `render.yaml` creates the web service and a nightly cron job (2:00 AM Manila).
3. Fill in the secret environment variables (see `.env.example`). On the cron job, set `APP_URL` to the web service URL.
4. In MongoDB Atlas → Network Access, allow Render's outbound IPs, or 0.0.0.0/0 with a strong password.

## Business Central setup (for the BC admin)

1. **Entra ID → App registrations → New.** Under API permissions, add *Dynamics 365 Business Central → Application → API.ReadWrite.All* (read is enough for this app) and grant admin consent. Create a client secret.
2. **In BC → Microsoft Entra Applications:** add the client ID, set the state to Enabled, and give it a read-only permission set (for example D365 READ).
3. **In BC → Web Services:** publish the four OData services. The defaults are below; override them with the `BC_SVC_*` env vars.
   - `items`: Item List page (fields `No, Description, Base_Unit_of_Measure, Vendor_No, Blocked`)
   - `OpenItemLedgerEntries`: Item Ledger Entries page or query, including `Item_No, Location_Code, Lot_No, Expiration_Date, Remaining_Quantity, Open`
   - `ItemLedgerEntries`: same source, including `Entry_No, Posting_Date, Entry_Type, Document_Type, Document_No, Source_No, Quantity`
   - `PurchaseLines`: Purchase Lines page, including `Document_Type, Document_No, Line_No, No, Location_Code, Outstanding_Quantity, Expected_Receipt_Date`

   If your field names differ, edit the `map` functions in `src/datasets.js`.

## monday.com setup

1. Profile picture → **Developers → My access tokens**. Copy the token into `MONDAY_API_TOKEN`.
2. Put the board ID (from the board URL) in `MONDAY_BOARD_ID`.
3. Map the columns in `MONDAY_COLUMN_MAP`. To find the column IDs, open the board, click a column's menu → *Column settings*, or turn on Developer mode in monday Labs.

## API

- `GET  /api/integrations`: datasets, connection status, latest run
- `POST /api/integrations/sync`: `{ "datasets": "all" | ["bc_items"], "source": "bc" | "monday", "full": false }`
- `GET  /api/integrations/runs?dataset=&status=&limit=`

## Note on demo data

`data/mock-fixture.json` is generated from the Purchase Plan export. It contains real product names and stock figures, so keep the repo private, or delete the file once live credentials are set.
