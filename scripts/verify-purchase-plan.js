// Checks the Purchase Plan against the Power BI export (data/mock-fixture.json).
// Runs a demo sync into the in-memory store (never touches MongoDB), builds the plan,
// and recomputes every column from the export's own run rates and stock.
//   npm run verify:plan
process.env.MOCK_MODE = 'true';
process.env.MONGODB_URI = '';           // force the in-memory store even if .env sets Atlas
require('dotenv').config({ quiet: true });
const db = require('../src/db');
const engine = require('../src/sync/engine');
const plan = require('../src/planning/purchasePlan');
const fx = require('../data/mock-fixture.json');

const WH = ['PQE', 'CDO', 'CEB', 'DVO'];
const near = (a, b) => (a == null && b == null) || Math.abs((a ?? 0) - (b ?? 0)) < 0.011;

(async () => {
  await db.connect();
  await engine.ensureIndexes();
  await engine.start(['monday_products', 'bc_items', 'bc_inventory_lots', 'bc_item_ledger', 'bc_open_purchases']);
  while (['monday_products', 'bc_inventory_lots', 'bc_item_ledger', 'bc_open_purchases'].some(engine.isRunning)) await new Promise(r => setTimeout(r, 200));

  const { rows } = await plan.build(db.get());
  const byId = new Map(rows.map(r => [r.productId, r]));
  // Demo open POs (not in the Power BI export, where In-Transit was 0)
  const demoPo = new Map();
  fx.products.slice(0, 25).forEach((p, i) => demoPo.set(p.productId, (demoPo.get(p.productId) || 0) + Math.max(p.moq, 10) * (i % 3 + 1)));
  // Stock and sales belong to the item, so rows sharing a Product ID are summed
  const stockById = new Map();
  fx.stock.forEach(st => { const a = stockById.get(st.itemNo); if (!a) stockById.set(st.itemNo, { ...st }); else for (const k in st) if (k !== 'itemNo') a[k] += st[k]; });
  const lastWins = new Map(fx.products.map(p => [p.productId, p])); // what the monday upsert keeps for duplicate IDs

  const fails = [], dupNotes = [];
  let checked = 0;
  fx.products.forEach((p, i) => {
    const s = stockById.get(p.productId);
    if (lastWins.get(p.productId) !== p) return; // export row overwritten by a later duplicate
    const r = byId.get(p.productId);
    if (!r) return fails.push(`${p.productId}: missing from plan`);
    const rr = s.rr + s.rb + s.ri, lt = p.leadTimeMonths;
    const nearEx = WH.reduce((t, w) => t + s['near_' + w], 0), good = WH.reduce((t, w) => t + s['good_' + w], 0);
    const total = nearEx + good, transit = demoPo.get(p.productId) || 0;
    const ss = rr * lt, rop = ss + rr, ending = total + transit - rr;
    const exp = {
      rrRegular: s.rr, rrBidding: s.rb, rrIssuance: s.ri, rr, prevRr: rr, safetyStock: ss, reorderPoint: rop,
      nearExTotal: nearEx, goodStockTotal: good, totalInventory: total, inventoryMonths: rr ? total / rr : null,
      inTransit: transit, endingInventory: ending, endingInventoryMonths: rr ? ending / rr : null,
      soqSafety: Math.max(0, ss - ending), soqReorder: Math.max(0, rop - ending),
      ...Object.fromEntries(WH.flatMap(w => [['near_' + w, s['near_' + w]], ['good_' + w, s['good_' + w]]])),
    };
    for (const [k, v] of Object.entries(exp)) {
      const want = typeof v === 'number' ? Math.round(v * 100) / 100 : v;
      if (!near(r[k], want)) fails.push(`${p.productId} ${k}: plan ${r[k]} vs export ${want}`);
    }
    checked++;
  });
  for (const [id, p] of lastWins) if (fx.products.filter(x => x.productId === id).length > 1) dupNotes.push(`${id} → kept "${p.productName}"`);

  console.log(`Export rows: ${fx.products.length} · plan rows: ${rows.length} · rows checked: ${checked} · columns per row: 25`);
  console.log(`Demo POs add In-Transit to ${demoPo.size} products (the export had 0); expected values include them.`);
  if (dupNotes.length) console.log(`Duplicate Product IDs in the export (monday keeps the last one):\n  ${dupNotes.join('\n  ')}`);
  console.log(fails.length ? `MISMATCHES (${fails.length}):\n  ${fails.slice(0, 40).join('\n  ')}` : 'All checked values match the export.');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
