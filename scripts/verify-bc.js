// Checks the Business Central connector against a simulated BC (no network, in-memory store, made-up data).
//   npm run verify:bc
process.env.MOCK_MODE = 'false'; process.env.MONGODB_URI = '';
Object.assign(process.env, { BC_TENANT_ID: 't', BC_CLIENT_ID: 'c', BC_CLIENT_SECRET: 's', BC_ENVIRONMENT: 'Production2', BC_COMPANIES: 'MEDTEK PH,MAN PHARMA,MDX', BC_COMPANY: '', BC_SVC_PURCHASES: '', BC_SVC_LEDGER: '', BC_SVC_INVENTORY: '' });
const db = require('../src/db');
const DATASETS = require('../src/datasets');
const engine = require('../src/sync/engine');

const iso = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const E = (Entry_No, Item_No, q, rem, extra = {}) => ({ Entry_No, Item_No, Location_Code: 'PRQ01', Lot_No: 'L1', Posting_Date: iso(-20), Entry_Type: 'Sale', Document_Type: 'Sales Shipment', Document_No: 'S' + Entry_No, Quantity: q, Remaining_Quantity: rem, Expiration_Date: '0001-01-01', Source_No: 'C1', ...extra });
const LEDGER = {
  'MEDTEK PH': [E(1, 'A', -5, 0), E(2, 'A', 10, 10, { Entry_Type: 'Purchase', Expiration_Date: '2027-05-01' }), E(3, 'A', 4, 4, { Entry_Type: 'Purchase', Expiration_Date: '2027-05-01' })],
  'MAN PHARMA': [E(1, 'A', -7, 0), E(900, 'B', -2, 0, { Entry_Type: 'Negative_x0020_Adjmt.' }), E(901, 'B', -1, -1)],
  MDX: [E(5, 'C', 3, 3, { Entry_Type: 'Purchase' })],
};
const calls = []; let deny = null, busy = 1;
const reply = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
global.fetch = async (url, o = {}) => {
  const u = decodeURIComponent(String(url)); calls.push([o.method || 'GET', u]);
  if (u.includes('login.microsoftonline.com')) return reply(200, { access_token: 'x', expires_in: 3600 });
  if (!u.startsWith('https://api.businesscentral.dynamics.com/v2.0/t/Production2/')) return reply(404, 'wrong environment');
  if (busy-- > 0) return reply(429, 'busy', { 'retry-after': '1' });
  if (u.endsWith('/companies')) return reply(200, { value: Object.keys(LEDGER).map(n => ({ id: 'id-' + n, name: n, displayName: n })) });
  if (/companies\(id-/.test(u)) return reply(200, { value: [{ number: 'A', displayName: 'Item A', baseUnitOfMeasureCode: 'KIT', blocked: false }] });
  const co = /Company\('([^']+)'\)/.exec(u)[1];
  if (co === deny) return reply(403, 'no permission');
  let rows = LEDGER[co];
  if (u.includes('Remaining_Quantity ne 0')) rows = rows.filter(r => r.Remaining_Quantity !== 0);
  const gt = /Entry_No gt (\d+)/.exec(u); if (gt) rows = rows.filter(r => r.Entry_No > +gt[1]);
  const skip = +(/[?&]skip=(\d+)/.exec(u)?.[1] || 0), more = rows.length > skip + 2; // two rows a page
  return reply(200, { value: rows.slice(skip, skip + 2), ...(more && { '@odata.nextLink': String(url).replace(/[?&]skip=\d+/, '') + `&skip=${skip + 2}` }) });
};

const out = []; const ok = (n, c, info = '') => { out.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ' ' + JSON.stringify(info)}`); };
const sync = async (id, full) => {
  await engine.start([id], { full }); while (engine.isRunning(id)) await new Promise(r => setTimeout(r, 20));
  return (await db.get().collection('sync_runs').find({ dataset: id }).toArray()).at(-1);
};
const all = c => db.get().collection(c).find({ _active: true }).toArray();
(async () => {
  await db.connect(); const error = console.error; console.error = () => {};
  let r = await sync('bc_item_ledger'), rows = await all('bc_item_ledger');
  ok('ledger: every page of every company, after a "busy" reply', r.status === 'success' && rows.length === 7, r);
  ok('ledger: same entry no. in two companies stays separate', rows.filter(x => x.entryNo === 1).length === 2);
  ok('ledger: escaped option text is cleaned', rows.some(x => x.entryType === 'Negative Adjmt.'));
  LEDGER['MEDTEK PH'].push(E(4, 'A', -1, 0));
  r = await sync('bc_item_ledger');
  ok('incremental: finds a new entry although another company is at a higher number', r.stats.inserted === 1 && r.stats.fetched === 1, r.stats);
  r = await sync('bc_inventory_lots'); rows = await all('bc_inventory_lots');
  const a = rows.find(x => x.itemNo === 'A');
  ok('stock: summed per company and lot, with expiry; negative stock kept', rows.length === 3 && a.remainingQty === 14 && a.expirationDate === '2027-05-01' && rows.find(x => x.itemNo === 'B').remainingQty === -1, rows);
  deny = 'MDX'; r = await sync('bc_inventory_lots');
  ok('no access to one company: run fails and names it, stock is kept', r.status === 'failed' && /MDX/.test(r.error) && /read access/.test(r.error) && (await all('bc_inventory_lots')).length === 3, r); deny = null;
  LEDGER.MDX[0].Remaining_Quantity = 0; r = await sync('bc_inventory_lots');
  ok('stock used up becomes inactive', r.stats.deactivated === 1 && (await all('bc_inventory_lots')).length === 2, r.stats);
  r = await sync('bc_items'); ok('items: one per company', r.status === 'success' && (await all('bc_items')).length === 3, r);
  r = await sync('bc_open_purchases'); ok('purchase lines without a web service: clear message', /BC_SVC_PURCHASES/.test(r.error), r);
  ok('only reads from BC', calls.every(([m, u]) => m === 'GET' || u.includes('login.microsoftonline.com')));
  console.error = error; process.exit(out.every(Boolean) ? 0 : 1);
})();
