// Module 2: Purchase Plan. Rebuilds the Power BI "Purchase Plan" report from the synced collections.
//
//   Run rate (RR)      = monthly average of the last 3 complete months: Regular + Bidding + Issuance Slip
//   Prev RR            = same, for the 3 months before that
//   Safety Stock       = RR × Lead Time (months)
//   Reorder Point      = Safety Stock + RR
//   Near Ex / Good     = lot qty in the 4 main warehouses, split by expiry (Near Ex = expires within N months)
//   Total Inventory    = Near Ex + Good Stock
//   Inventory Months   = Total Inventory ÷ RR (blank when RR = 0)
//   Ending Inventory   = Total Inventory + Allocation + Bidding + In-Transit + TieUp In − TieUp Out − OutOfStock − RR
//                        (signs confirmed by Celina, Dec 15 2026)
//   Ending Inv. Months = Ending Inventory ÷ RR
//   SOQ @SS / @ROP     = max(0, Safety Stock − Ending Inventory) / max(0, Reorder Point − Ending Inventory)
//   SOQ (MOQ)          = SOQ rounded up to the next multiple of MOQ (shown next to the raw SOQ)
//   Possible NearEx / Possible Expiry: first-expiry-first-out simulation at the current RR (ASSUMPTION, see below)
const cfg = require('./config');

const DAY = 86400000;
const AVG_MONTH_DAYS = 30.4375;
const r2 = v => Math.round(v * 100) / 100;
const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Month keys (YYYY-MM) in Manila time.
function monthWindows(now = new Date()) {
  const local = new Date(now.getTime() + cfg.timeZoneOffsetHours * 3600000);
  const y = local.getUTCFullYear(), m = local.getUTCMonth();
  const key = back => { const d = new Date(Date.UTC(y, m - back, 1)); return d.toISOString().slice(0, 7); };
  const n = cfg.rrMonths;
  const current = Array.from({ length: n }, (_, i) => key(n - i));        // e.g. Sep, Oct, Nov
  const previous = Array.from({ length: n }, (_, i) => key(2 * n - i));   // e.g. Jun, Jul, Aug
  return { today: local.toISOString().slice(0, 10), current, previous };
}

const monthsUntil = (dateStr, today) => (Date.parse(dateStr) - Date.parse(today)) / DAY / AVG_MONTH_DAYS;
const addMonthsIso = (dateStr, months) => { const d = new Date(dateStr + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10); };

// First-expiry-first-out: stock is used at `rr` per month, earliest expiry first.
// Returns the quantity still on hand when each lot reaches its deadline.
function leftoverAtDeadline(lots, rr, today, deadlineOf, counts) {
  let used = 0, left = 0;
  for (const l of [...lots].sort((a, b) => (a.exp || '9999') < (b.exp || '9999') ? -1 : 1)) {
    if (!l.exp) continue; // no expiry → never expires
    const capacity = Math.max(0, rr * Math.max(0, monthsUntil(deadlineOf(l), today)) - used);
    const take = Math.min(l.qty, capacity);
    used += take;
    if (counts(l)) left += l.qty - take;
  }
  return r2(left);
}

const roundUpTo = (q, moq) => (q <= 0 ? 0 : moq > 0 ? Math.ceil(q / moq - 1e-9) * moq : Math.ceil(q));

// Column definitions: shared by the screen and the Excel export.
function columns() {
  const wh = cfg.warehouses;
  return [
    { key: 'productId', label: 'Product ID', type: 'text', group: 'Product', sticky: true },
    { key: 'productName', label: 'Product Name', type: 'text', group: 'Product', sticky: true },
    { key: 'businessUnit', label: 'Business Unit', type: 'text', group: 'Product' },
    { key: 'division', label: 'Division', type: 'text', group: 'Product' },
    { key: 'supplier', label: 'Supplier', type: 'text', group: 'Product' },
    { key: 'category', label: 'Category', type: 'text', group: 'Product' },
    { key: 'uom', label: 'UOM', type: 'text', group: 'Product' },
    { key: 'leadTimeMonths', label: 'Lead Time (mo)', type: 'dec', group: 'Product' },
    { key: 'moq', label: 'MOQ', type: 'qty', group: 'Product' },
    { key: 'mov', label: 'MOV', type: 'qty', group: 'Product' },
    { key: 'shelfLifeMonths', label: 'Shelf Life (mo)', type: 'dec', group: 'Product', detail: true },
    { key: 'rrRegular', label: 'RR Regular', type: 'dec', group: 'Run Rate', detail: true },
    { key: 'rrBidding', label: 'RR Bidding', type: 'dec', group: 'Run Rate', detail: true },
    { key: 'rrIssuance', label: 'RR Issuance Slip', type: 'dec', group: 'Run Rate', detail: true },
    { key: 'prevRr', label: 'Prev RR', type: 'dec', group: 'Run Rate' },
    { key: 'rr', label: 'RR', type: 'dec', group: 'Run Rate', strong: true },
    { key: 'safetyStock', label: 'Safety Stock', type: 'dec', group: 'Run Rate' },
    { key: 'reorderPoint', label: 'Reorder Point', type: 'dec', group: 'Run Rate' },
    ...wh.map(w => ({ key: 'near_' + w.code, label: `Near Ex ${w.name}`, type: 'qty', group: 'Inventory', detail: true })),
    { key: 'nearExTotal', label: 'Near Ex', type: 'qty', group: 'Inventory' },
    ...wh.map(w => ({ key: 'good_' + w.code, label: `Good Stock ${w.name}`, type: 'qty', group: 'Inventory', detail: true })),
    { key: 'goodStockTotal', label: 'Good Stock', type: 'qty', group: 'Inventory' },
    { key: 'totalInventory', label: 'Total Inventory', type: 'qty', group: 'Inventory', strong: true },
    { key: 'inventoryMonths', label: 'Inventory Months', type: 'dec', group: 'Inventory' },
    { key: 'allocation', label: 'Allocation', type: 'qty', group: 'Inventory', detail: true },
    { key: 'bidding', label: 'Bidding', type: 'qty', group: 'Inventory', detail: true },
    { key: 'totalInventoryAll', label: 'Main WH, Alloc & Bidding', type: 'qty', group: 'Inventory' },
    { key: 'inTransit', label: 'In-Transit', type: 'qty', group: 'Ending' },
    { key: 'tieUpIn', label: 'TieUp In', type: 'qty', group: 'Ending', detail: true },
    { key: 'tieUpOut', label: 'TieUp Out', type: 'qty', group: 'Ending', detail: true },
    { key: 'outOfStock', label: 'Out of Stock', type: 'qty', group: 'Ending', detail: true },
    { key: 'endingInventory', label: 'Ending Inventory', type: 'dec', group: 'Ending', strong: true },
    { key: 'endingInventoryMonths', label: 'Ending Inv. Months', type: 'dec', group: 'Ending' },
    { key: 'soqSafety', label: 'SOQ @ Safety Stock', type: 'dec', group: 'SOQ', flag: true },
    { key: 'soqReorder', label: 'SOQ @ Reorder Point', type: 'dec', group: 'SOQ', flag: true },
    { key: 'soqSafetyMoq', label: 'SOQ @ SS (MOQ)', type: 'qty', group: 'SOQ', flag: true, hint: 'Rounded up to a multiple of MOQ' },
    { key: 'soqReorderMoq', label: 'SOQ @ ROP (MOQ)', type: 'qty', group: 'SOQ', flag: true, hint: 'Rounded up to a multiple of MOQ' },
    { key: 'possibleNearEx', label: 'Possible NearEx', type: 'qty', group: 'Expiry Risk', hint: 'Assumption: qty still on hand when the lot becomes Near Ex, using stock first-expiry-first-out at the current RR' },
    { key: 'possibleExpiry', label: 'Possible Expiry', type: 'qty', group: 'Expiry Risk', hint: 'Assumption: qty still on hand at the lot expiry date, using stock first-expiry-first-out at the current RR' },
  ];
}

function assumptions() {
  const codes = a => (a.length ? a.join(', ') : 'none set');
  return [
    { confirmed: true, text: 'Ending Inventory = Total Inventory (incl. Allocation and Bidding) + In-Transit + TieUp In − TieUp Out − Out of Stock − RR. Signs confirmed by Celina on Dec 15, 2026.' },
    { confirmed: false, text: `Near Ex = lots expiring within ${cfg.nearExMonths} months (PLAN_NEAR_EX_MONTHS). Possible NearEx / Possible Expiry: stock is used first-expiry-first-out at the current RR; whatever would still be on hand when a lot becomes Near Ex, or expires, is counted.` },
    ...(cfg.dataSource === 'fabric' ? [
      { confirmed: false, text: 'Stock and sales come from JARC Fabric (all companies added together). Stock = open item ledger entries in base UOM. Run rate = invoice lines in base UOM, cancelled invoices left out, credit memos subtracted; Bidding = sales type "Bidding", Regular = the rest. Checked Dec 17, 2026: matches the Power BI RR for 169 of 265 products; most differences look like the export being an older snapshot.' },
      { confirmed: false, text: 'RR Issuance Slip = issuance slip quantities from JARC Fabric (key S&OP2), all reasons (FOC, demo, replacement, QA, ...) and all warehouses. Power BI showed 0 for every product, so this differs from the old report. Confirm which reasons count as demand.' },
      { confirmed: false, text: 'In-Transit: open purchase orders are not in JARC Fabric yet, so In-Transit is 0.' },
    ] : [
      { confirmed: false, text: `Run rate split: Issuance Slip = ledger entry types ${cfg.issuanceEntryTypes.join(', ')}; Bidding = sales to customers ${codes(cfg.biddingCustomers)} (PLAN_BIDDING_CUSTOMERS); Regular = all other sales. Not yet confirmed how BC tells them apart.` },
      { confirmed: false, text: 'In-Transit = outstanding quantity on open purchase order lines.' },
    ]),
    { confirmed: false, text: `TieUp In / Out = stock at locations ${codes(cfg.tieUpInLocations)} / ${codes(cfg.tieUpOutLocations)}. Out of Stock has no BC source yet and is 0 (all three were 0 in the Power BI export).` },
    { confirmed: false, text: `Allocation / Bidding warehouses = locations ${codes(cfg.allocationLocations)} / ${codes(cfg.biddingLocations)} (PLAN_ALLOCATION_LOCATIONS, PLAN_BIDDING_LOCATIONS). Main warehouses: ${cfg.warehouses.map(w => `${w.name} (${w.code})`).join(', ')}.` },
    { confirmed: true, text: 'SOQ is shown raw (as in Power BI) and rounded up to a multiple of MOQ. MOV is shown but not applied yet.' },
    { confirmed: true, text: `Products come from the monday.com Product Database board: Regular / Special = ${cfg.categories.join(' or ')}, groups ${cfg.mondayGroups.length ? cfg.mondayGroups.join(' and ') : 'all'} (PLAN_MONDAY_GROUPS), one row per Product ID. This reproduces the Power BI product list.` },
    { confirmed: false, text: 'Lead Time and Shelf Life are not on the monday board yet, so they show 0 and Safety Stock / Reorder Point are 0 until a source is set.' },
  ];
}

async function build(db, now = new Date()) {
  const win = monthWindows(now);
  const curSet = new Set(win.current), prevSet = new Set(win.previous);
  const firstDay = win.previous[0] + '-01';
  const dayBefore = new Date(Date.parse(firstDay) - DAY).toISOString().slice(0, 10);

  const fabric = cfg.dataSource === 'fabric';
  const [products, lots, purchases, ledger] = await Promise.all([
    db.collection('ref_products').find({ _active: true }).toArray(),
    db.collection(fabric ? 'fabric_inventory_lots' : 'bc_inventory_lots').find({ _active: true }).toArray(),
    db.collection('bc_open_purchases').find({ _active: true }).toArray(),
    fabric
      ? db.collection('fabric_sales').find({ postingDate: { $gt: dayBefore }, cancelled: { $ne: true } })
        .project({ itemNo: 1, postingDate: 1, salesType: 1, quantity: 1 }).toArray()
      : db.collection('bc_item_ledger').find({ postingDate: { $gt: dayBefore } })
        .project({ itemNo: 1, postingDate: 1, entryType: 1, quantity: 1, customerNo: 1 }).toArray(),
  ]);

  // ---- run rates ----
  const issuance = new Set(cfg.issuanceEntryTypes.map(norm)), sales = new Set(cfg.salesEntryTypes.map(norm));
  const bidders = new Set(cfg.biddingCustomers);
  const rr = new Map(); // itemNo → { reg, bid, iss, prev }
  for (const e of ledger) {
    const month = String(e.postingDate || '').slice(0, 7);
    const isCur = curSet.has(month), isPrev = prevSet.has(month);
    if (!isCur && !isPrev) continue;
    let kind, out;
    if (fabric) {
      // JARC Fabric sales lines: base-UOM quantity, positive for invoices (credit memos carry their own sign)
      kind = norm(e.salesType) === 'bidding' ? 'bid' : 'reg';
      out = Number(e.quantity) || 0;
    } else {
      const t = norm(e.entryType);
      if (issuance.has(t)) kind = 'iss';
      else if (sales.has(t)) kind = bidders.has(e.customerNo) ? 'bid' : 'reg';
      else continue;
      out = -(Number(e.quantity) || 0); // outbound entries are negative in BC
    }
    const a = rr.get(e.itemNo) || { reg: 0, bid: 0, iss: 0, prev: 0 };
    if (isCur) a[kind] += out; else a.prev += out;
    rr.set(e.itemNo, a);
  }
  // JARC Fabric issuance slips (key S&OP2) → RR Issuance Slip
  if (fabric) {
    const slips = await db.collection('fabric_issuance').find({ _active: true, issueDate: { $gt: dayBefore } })
      .project({ itemNo: 1, issueDate: 1, quantity: 1 }).toArray();
    for (const e of slips) {
      const month = String(e.issueDate).slice(0, 7);
      const isCur = curSet.has(month), isPrev = prevSet.has(month);
      if (!isCur && !isPrev) continue;
      const a = rr.get(e.itemNo) || { reg: 0, bid: 0, iss: 0, prev: 0 };
      const q = Math.abs(Number(e.quantity) || 0);
      if (isCur) a.iss += q; else a.prev += q;
      rr.set(e.itemNo, a);
    }
  }

  // ---- inventory by location bucket ----
  const whCodes = new Set(cfg.warehouses.map(w => w.code));
  const bucketOf = loc => whCodes.has(loc) ? 'wh'
    : cfg.allocationLocations.includes(loc) ? 'allocation'
    : cfg.biddingLocations.includes(loc) ? 'bidding'
    : cfg.tieUpInLocations.includes(loc) ? 'tieUpIn'
    : cfg.tieUpOutLocations.includes(loc) ? 'tieUpOut' : null;
  const inv = new Map(); // itemNo → { near:{}, good:{}, allocation, bidding, tieUpIn, tieUpOut, lots:[] }
  for (const l of lots) {
    const b = bucketOf(l.location);
    if (!b || !l.remainingQty) continue;
    const a = inv.get(l.itemNo) || { near: {}, good: {}, allocation: 0, bidding: 0, tieUpIn: 0, tieUpOut: 0, lots: [] };
    const exp = l.expirationDate ? String(l.expirationDate).slice(0, 10) : null;
    const isNear = !!exp && monthsUntil(exp, win.today) <= cfg.nearExMonths;
    if (b === 'wh') (isNear ? a.near : a.good)[l.location] = ((isNear ? a.near : a.good)[l.location] || 0) + l.remainingQty;
    else a[b] += l.remainingQty;
    if (b === 'wh' || b === 'allocation' || b === 'bidding') a.lots.push({ qty: l.remainingQty, exp, isNear });
    inv.set(l.itemNo, a);
  }

  const transit = new Map();
  for (const p of purchases) transit.set(p.itemNo, (transit.get(p.itemNo) || 0) + (Number(p.outstandingQty) || 0));

  // ---- rows ----
  const cats = new Set(cfg.categories.map(c => c.toUpperCase()));
  const groups = new Set(cfg.mondayGroups.map(g => g.toUpperCase()));
  const rows = [];
  for (const p of products) {
    if (!cats.has(String(p.category || '').toUpperCase())) continue;
    // monday group filter; records without a group (demo data) are kept
    if (groups.size && p.mondayGroup && !groups.has(String(p.mondayGroup).toUpperCase())) continue;
    const r = rr.get(p.productId) || { reg: 0, bid: 0, iss: 0, prev: 0 };
    const i = inv.get(p.productId) || { near: {}, good: {}, allocation: 0, bidding: 0, tieUpIn: 0, tieUpOut: 0, lots: [] };
    const lt = Number(p.leadTimeMonths) || 0, moq = Number(p.moq) || 0;
    const row = {
      productId: p.productId, productName: p.productName, businessUnit: p.businessUnit, division: p.division,
      supplier: p.supplier, category: p.category, uom: p.uom, leadTimeMonths: lt, moq, mov: Number(p.mov) || 0,
      shelfLifeMonths: Number(p.shelfLifeMonths) || 0,
      rrRegular: r2(r.reg / cfg.rrMonths), rrBidding: r2(r.bid / cfg.rrMonths), rrIssuance: r2(r.iss / cfg.rrMonths),
      prevRr: r2(r.prev / cfg.rrMonths),
    };
    row.rr = r2((r.reg + r.bid + r.iss) / cfg.rrMonths);
    row.safetyStock = r2(row.rr * lt);
    row.reorderPoint = r2(row.safetyStock + row.rr);
    let near = 0, good = 0;
    for (const w of cfg.warehouses) {
      row['near_' + w.code] = i.near[w.code] || 0; near += row['near_' + w.code];
      row['good_' + w.code] = i.good[w.code] || 0; good += row['good_' + w.code];
    }
    row.nearExTotal = near; row.goodStockTotal = good;
    row.totalInventory = near + good;
    row.inventoryMonths = row.rr ? r2(row.totalInventory / row.rr) : null;
    row.allocation = i.allocation; row.bidding = i.bidding;
    row.totalInventoryAll = row.totalInventory + i.allocation + i.bidding;
    row.inTransit = transit.get(p.productId) || 0;
    row.tieUpIn = i.tieUpIn; row.tieUpOut = i.tieUpOut; row.outOfStock = 0;
    row.endingInventory = r2(row.totalInventoryAll + row.inTransit + row.tieUpIn - row.tieUpOut - row.outOfStock - row.rr);
    row.endingInventoryMonths = row.rr ? r2(row.endingInventory / row.rr) : null;
    row.soqSafety = r2(Math.max(0, row.safetyStock - row.endingInventory));
    row.soqReorder = r2(Math.max(0, row.reorderPoint - row.endingInventory));
    row.soqSafetyMoq = roundUpTo(row.soqSafety, moq);
    row.soqReorderMoq = roundUpTo(row.soqReorder, moq);
    row.possibleExpiry = leftoverAtDeadline(i.lots, row.rr, win.today, l => l.exp, () => true);
    row.possibleNearEx = leftoverAtDeadline(i.lots, row.rr, win.today, l => addMonthsIso(l.exp, -cfg.nearExMonths), l => !l.isNear);
    rows.push(row);
  }
  rows.sort((a, b) => String(a.supplier).localeCompare(String(b.supplier)) || String(a.productId).localeCompare(String(b.productId)));

  const lastSync = await db.collection('sync_runs').find({ status: 'success' }).sort({ finishedAt: -1 }).limit(1).toArray();
  return {
    generatedAt: new Date(), lastSyncAt: lastSync[0]?.finishedAt || null,
    months: win, nearExMonths: cfg.nearExMonths,
    columns: columns(), assumptions: assumptions(), rows,
  };
}

// Same filters as the screen: bu, division, supplier, category (repeat the parameter for several values),
// q (text search) and orderOnly=1 (only rows with SOQ @ Reorder Point > 0).
function applyFilters(rows, q = {}) {
  const sel = k => { const v = [].concat(q[k] ?? []).map(String).filter(Boolean); return v.length ? v : null; };
  const f = { businessUnit: sel('bu'), division: sel('division'), supplier: sel('supplier'), category: sel('category') };
  const text = String(q.q || '').trim().toLowerCase();
  return rows.filter(r => Object.entries(f).every(([k, v]) => !v || v.includes(String(r[k] ?? '')))
    && (!text || `${r.productId} ${r.productName}`.toLowerCase().includes(text))
    && (!q.orderOnly || r.soqReorder > 0));
}

module.exports = { build, applyFilters, columns, monthWindows };
