// Demo connector used when credentials are not set (MOCK_MODE=true or keys missing).
// Data is generated from the Purchase Plan export, with small random changes each run,
// so you can see inserted / updated / unchanged counts behave like a real refresh.
const fx = require('../../data/mock-fixture.json');

const LOCS = ['PQE', 'CDO', 'CEB', 'DVO'];
const runCount = {};
const rnd = (seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647)(42);
const addMonths = (m) => { const d = new Date(); d.setMonth(d.getMonth() + m); return d.toISOString().slice(0, 10); };
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const sleep = ms => new Promise(r => setTimeout(r, ms));

let ledgerSeq = 100000;

function build(ds, cursor, full) {
  const n = (runCount[ds.id] = (runCount[ds.id] || 0) + 1);
  const drift = n > 1; // after the first run, change a few rows
  switch (ds.id) {
    case 'monday_products':
      return [fx.products.map(p => (drift && rnd() < 0.03 ? { ...p, leadTimeMonths: +(p.leadTimeMonths + 0.5).toFixed(2) } : p))];
    case 'bc_items':
      return [fx.products.map(p => ({ No: p.productId, Description: p.productName, Base_Unit_of_Measure: p.uom, Vendor_No: null, Blocked: false }))];
    case 'bc_inventory_lots': {
      const rows = [];
      for (const s of fx.stock) for (const l of LOCS) {
        const g = s['good_' + l], ne = s['near_' + l];
        if (g > 0) rows.push({ Item_No: s.itemNo, Location_Code: l, Lot_No: `L${l}-${s.itemNo.slice(-3)}A`, Expiration_Date: addMonths(14), Remaining_Quantity: drift && rnd() < 0.08 ? Math.max(0, g - Math.ceil(rnd() * 5)) : g });
        if (ne > 0) rows.push({ Item_No: s.itemNo, Location_Code: l, Lot_No: `L${l}-${s.itemNo.slice(-3)}N`, Expiration_Date: addMonths(3), Remaining_Quantity: ne });
      }
      return chunk(rows, 500);
    }
    case 'bc_item_ledger': {
      const rows = [];
      const months = cursor == null || full ? 6 : 0;
      const push = (s, qty, docType, date) => rows.push({
        Entry_No: ++ledgerSeq, Item_No: s.itemNo, Posting_Date: date, Entry_Type: docType === 'Issuance' ? 'Negative Adjmt.' : 'Sale',
        Document_Type: docType === 'Issuance' ? 'Item Journal' : 'Sales Shipment', Document_No: `${docType.slice(0, 3).toUpperCase()}-${ledgerSeq}`,
        Location_Code: 'PQE', Lot_No: null, Quantity: -Math.round(qty), Source_No: docType === 'Bidding' ? 'C-BID-001' : 'C-REG-001',
      });
      for (const s of fx.stock) {
        for (let m = months; m >= 1; m--) {
          const d = addMonths(-m);
          if (s.rr) push(s, s.rr, 'Regular', d);
          if (s.rb) push(s, s.rb, 'Bidding', d);
          if (s.ri) push(s, s.ri, 'Issuance', d);
        }
        if (months === 0 && rnd() < 0.15 && s.rr) push(s, Math.max(1, s.rr * rnd() * 0.3), 'Regular', addMonths(0));
      }
      return chunk(rows, 1000);
    }
    case 'bc_open_purchases':
      return [fx.products.slice(0, 25).map((p, i) => ({ Document_No: `PO-26-${1000 + i}`, Line_No: 10000, No: p.productId, Location_Code: 'PQE', Outstanding_Quantity: Math.max(p.moq, 10) * (i % 3 + 1), Expected_Receipt_Date: addMonths(1) }))];
  }
  return [];
}

function forSource(source) {
  return {
    name: (source === 'bc' ? 'Business Central' : 'monday.com') + ' (demo data)',
    configured: () => true,
    preMapped: source === 'monday',
    async *fetchPages(ds, { cursor, full }) {
      for (const page of build(ds, cursor, full)) { await sleep(250); yield page; }
    },
  };
}

module.exports = { forSource };
