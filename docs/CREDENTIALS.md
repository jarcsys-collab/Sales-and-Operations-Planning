# Credentials and access: step-by-step guide

Claude: read this whenever a task needs an account, key or password. Walk the person through the matching section **one step at a time**, in plain words, and do everything else yourself.

## Ground rules
- **Never put a secret in this repo.** That covers passwords, keys, tokens and connection strings. `.env` is git-ignored; `.env.example` is tracked and must stay a blank template.
- **The best place for a secret is Render.** The person types it into Render → service `sales-and-operations-planning-b009` → **Environment** → **+ Add Environment Variable** (or edits an existing one) → **Save, rebuild and deploy**. They then tell Claude the key **name** only. Claude checks it's set (Render tools list names, never values) and tests the live app.
- If the person prefers to paste a secret into chat, that's their choice. Use it, but don't repeat it back, and don't write it to any file except a local `.env`.
- Anything that costs money: say the price and ask first.

## Who has access to what
| Service | Account | What it's for |
|---|---|---|
| GitHub | org `jarcsys-collab`, repo `Sales-and-Operations-Planning` (private) | Code. Every push to `main` redeploys the live app. |
| Render | workspace "Jarc" (owner login: the jarcsys Gmail) | Hosts the live app: https://sales-and-operations-planning-b009.onrender.com |
| MongoDB Atlas | org "Jarc's Org", project **SNOP**, cluster **SNOP** | Database `snop` |
| JARC Fabric API | two keys issued by the JARC database app (jarc-database on Render) | Read-only. Key "S&OP": sales, inventory. Key "S&OP2": issuance, purchase orders, receiving reports, sales orders, customer ledger |
| Claude connectors | Render and MongoDB Atlas (claude.ai → Settings → Connectors) | Let Claude manage Render and read Atlas. The Atlas connector is read-only: creating users, changing network access or clusters is done by a person in the Atlas website. |

---

## 1. Sign-in for the live app (`APP_USER` / `APP_PASSWORD`)
**Where to get it:**
1. Go to https://dashboard.render.com and sign in.
2. Open **sales-and-operations-planning-b009** → **Environment** in the left menu.
3. Click the eye icon next to `APP_USER` and `APP_PASSWORD`.

**To change it:** edit `APP_PASSWORD` there → **Save, rebuild and deploy**. Or ask Claude to generate a strong one and set it.

## 2. Access for a new team member
The owner (Celina) does these. Claude explains them; it can't send invites.
1. **GitHub:** github.com/jarcsys-collab → **Settings** → **Members** (or the repo → **Settings** → **Collaborators**) → **Invite**, using the person's GitHub username.
2. **Claude ↔ GitHub:** the new person links their GitHub account at https://claude.ai/connect-github. The Claude GitHub app must be installed on the `jarcsys-collab` org (it already is).
3. **Render (only if they deploy or change settings):** Render dashboard → **Workspace settings** → **Members** → **Invite**. Extra seats may cost money, so check the price first.
4. **Atlas (only if they manage the database):** Atlas → **Organization** → **Access Manager** → **Invite to Organization** → give them **Project Read Only** or **Project Owner** on SNOP.
5. **Claude connectors:** in claude.ai → **Settings** → **Connectors**, connect **Render** and **MongoDB Atlas** with the person's own logins.

## 3. MongoDB connection string (`MONGODB_URI`)
Format: `mongodb+srv://snop_app:PASSWORD@snop.r8piuhd.mongodb.net/`
- **Find the password:** it can't be read back from Atlas. Copy it from Render → Environment → `MONGODB_URI` (eye icon).
- **Reset the password:**
  1. https://cloud.mongodb.com → project **SNOP** → **Security** → **Database Access**.
  2. Click **Edit** on the `snop_app` row → **Edit Password**.
  3. Click **Autogenerate Secure Password** (letters and numbers avoid escaping problems) → copy it → **Update User**.
  4. In Render → Environment, update `MONGODB_URI` with the new password → **Save, rebuild and deploy**.
  5. Update the person's local `.env` too, if they run the app on their computer.
- **Network access:** `0.0.0.0/0` must stay in Atlas → **Network Access**, because Render has no fixed IP address.

## 4. monday.com (`MONDAY_API_TOKEN`, `MONDAY_BOARD_ID`, `MONDAY_COLUMN_MAP`)
**Connected Dec 17, 2026.** Board ID and column map are set in `render.yaml`; only the token is secret (Render only). Use the steps below to replace the token, e.g. if it stops working (sync error "rejected the API token") or its owner leaves.

**API token:**
1. Sign in to monday.com → click your **profile picture** (top right) → **Developers**.
2. **My access tokens** → **Show** → **Copy**. The token acts with that person's permissions, so use an account that can see the product-master board.
3. Put it in Render → Environment → `MONDAY_API_TOKEN`.

**Board ID:** open the product-master board. The number in the address bar after `/boards/` is the board ID, e.g. `https://yourcompany.monday.com/boards/1234567890` gives `1234567890`. Not secret: it can go in chat.

**Column map:** Claude can work this out. Once the token is in Render, Claude can read the board's columns through the API and build `MONDAY_COLUMN_MAP` itself. That needs the host `api.monday.com` added to this cloud environment's network: propose it with `update_environment` when the time comes. Or the person can find each column's ID in monday: column menu (⋯) → **Settings** → **Customize column** (the ID shows with Developer mode on in monday Labs).

The app needs these fields mapped: productId, businessUnit, division, supplier, category, uom, leadTimeMonths, moq, mov, shelfLifeMonths.

## 4a. JARC Fabric API (`FABRIC_API_KEY`): sales and inventory
**Connected Dec 17, 2026.** Celina got the key from the JARC database app and gave it to Claude, who saved it on Render. It is **secret** and **read-only** (GET only).
- **Where it lives:** Render → Environment → `FABRIC_API_KEY` (master copy). Optionally a copy in a laptop `.env`. Never in this repo, never in chat logs you share, and **never in a URL**: the API rejects a key in the query string with `400 TOKEN_IN_QUERY`. The app sends it as the header `Authorization: Bearer <key>`.
- **Base URL** (not secret, default in `src/connectors/fabric.js`): `https://jarc-database.onrender.com/api/v1/external/fabric`. Endpoints: `/status`, `/{sales|inventory}/schema`, `/{sales|inventory}/export` (NDJSON stream), `/{sales|inventory}/records`. Limits: 60 requests per minute; sales exports are split into 92-day windows by the API.
- **To replace the key** (sync error "JARC Fabric refused the API key", or the key was revoked or shared too widely):
  1. Ask the administrator of the JARC database app (jarc-database) for a new external API key with access to the `sales` and `inventory` datasets.
  2. Open Render → service `sales-and-operations-planning-b009` → **Environment** → `FABRIC_API_KEY` → **Edit**, paste the new key, then **Save, rebuild and deploy**.
  3. Tell Claude. Claude opens the Integration page and runs **Sync** on JARC Fabric to check it.
- **Second key "S&OP2"** (`FABRIC_SOP2_API_KEY`, set Dec 18, 2026, Render only): datasets `issuance`, `purchaseOrders`, `receivingReport`, `salesOrders`, `customerLedger`. Same rules (Bearer header, never in a URL); replace it the same way. Each key may run only one export at a time; the app queues them.
- Claude's cloud session needs the host `jarc-database.onrender.com` allowed (already added to the "sales-and-operations-planning" environment) to test the API directly.

## 5. Business Central via Microsoft Entra: SKIPPED for now
Celina decided (Dec 15) to skip this until IT provides access. When it's resumed:
1. https://entra.microsoft.com → **Entra ID** → **App registrations** → **+ New registration**. Name `S&OP Planner – Business Central`, single tenant, no redirect URI.
2. Copy the **Application (client) ID** and **Directory (tenant) ID** from Overview. These aren't secret.
3. **API permissions** → **+ Add a permission** → **Dynamics 365 Business Central** → **Application permissions** → **API.ReadWrite.All** → **Add** → **Grant admin consent** (needs an Entra admin).
4. **Certificates & secrets** → **+ New client secret**, 24 months → copy the **Value** immediately (it's shown once) → Render → `BC_CLIENT_SECRET`.
5. In Business Central: search **Microsoft Entra Applications** → **New**. Enter the client ID, set State **Enabled**, and add the permission set **D365 READ**.
6. In Business Central → **Web Services**, publish `items`, `OpenItemLedgerEntries`, `ItemLedgerEntries` and `PurchaseLines` (see README).
7. Render values: `BC_TENANT_ID`, `BC_CLIENT_ID`, `BC_CLIENT_SECRET`, `BC_ENVIRONMENT` (usually `Production`), and `BC_COMPANY` (the exact name from BC's Companies page).
8. Before the first real sync, Claude asks, then clears the demo data from Atlas and sets `ALLOW_DEMO_FALLBACK` to `"false"`.

## 6. Render API key (`RENDER_API_KEY`): only for Claude on someone's own computer
The cloud session uses the Render connector and doesn't need this. For a Claude Code session on a laptop:
1. https://dashboard.render.com → profile (top right) → **Account Settings** → **API Keys** → **Create API Key**.
2. Add `RENDER_API_KEY=...` to that computer's `.env` (never to `.env.example`).

## 7. Running the app on a Windows computer
1. Install **Git** (https://git-scm.com/download/win) and **Node.js 20+** (https://nodejs.org).
2. In PowerShell, run once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (lets npm run).
3. `cd $HOME\Documents` → `git clone https://github.com/jarcsys-collab/Sales-and-Operations-Planning.git` → `cd Sales-and-Operations-Planning` → `npm install`.
4. Create the settings file: `Copy-Item .env.example .env` → `notepad .env`. Fill in the values from Render (sections 1 and 3). Make sure Notepad didn't save it as `.env.txt`.
5. `npm run demo` → http://localhost:3000.
   - **Warning:** if `.env` contains `MONGODB_URI`, demo mode writes demo data into the **real Atlas database**. Once Business Central is live, that would mix fake data into real data. For local demo runs, comment out the line (`# MONGODB_URI=...`), and the app uses a throwaway in-memory store. `npm run verify:plan` always uses the in-memory store.
