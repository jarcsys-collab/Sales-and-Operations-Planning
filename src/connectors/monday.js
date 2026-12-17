// monday.com connector — GraphQL API, cursor pagination over a board's items.
//
// Each item becomes one Product Master record in the same format as the Purchase Plan export
// (data/mock-fixture.json): productId, productName, businessUnit, division, supplier, category,
// uom, leadTimeMonths, moq, mov, shelfLifeMonths. The item name is the productName.
//
// Column mapping: columns are matched by their TITLE on the board (see TITLES below), so no setup
// is needed when the board uses the usual names. MONDAY_COLUMN_MAP (JSON, app field → monday
// column ID) overrides any field, e.g. {"productId":"text_mkx1","leadTimeMonths":"numbers_6"}.
// GET /api/integrations/monday/preview shows the board's columns, the mapping in use and sample rows.
const env = process.env;

const FIELDS_ORDER = ['productId', 'businessUnit', 'division', 'supplier', 'category', 'uom', 'leadTimeMonths', 'moq', 'mov', 'shelfLifeMonths'];
const NUMERIC = new Set(['leadTimeMonths', 'moq', 'mov', 'shelfLifeMonths']);

// Accepted column titles per field (compared lower-case, ignoring spaces, dots, dashes, underscores, slashes, brackets).
const TITLES = {
  productId: ['productid', 'productcode', 'itemno', 'itemnumber', 'itemcode', 'sku', 'bcitemno', 'materialcode', 'code', 'productno'],
  businessUnit: ['businessunit', 'bu'],
  division: ['division', 'div'],
  supplier: ['supplier', 'vendor', 'suppliername', 'vendorname', 'principal'],
  category: ['category', 'regularspecial', 'productcategory', 'routine', 'routinespecial', 'type'],
  uom: ['uom', 'unitofmeasure', 'unit', 'baseuom', 'baseunitofmeasure'],
  leadTimeMonths: ['leadtime', 'leadtimemonths', 'leadtimemo', 'leadtimeinmonths', 'lt', 'ltmonths'],
  moq: ['moq', 'minimumorderquantity', 'minorderqty', 'minimumorderqty'],
  mov: ['mov', 'minimumordervalue', 'minordervalue'],
  shelfLifeMonths: ['shelflife', 'shelflifemonths', 'shelflifemo', 'shelflifeinmonths'],
};
const norm = s => String(s || '').toLowerCase().replace(/[\s._\-/()[\]#:]+/g, '');

function configured() { return !!(env.MONDAY_API_TOKEN && env.MONDAY_BOARD_ID); }

// Accept a plain board ID or a pasted board link (…/boards/1234567890…).
const boardId = () => String(env.MONDAY_BOARD_ID || '').match(/(\d{6,})/)?.[1] || String(env.MONDAY_BOARD_ID || '').trim();

function explicitMap() {
  try { return JSON.parse(env.MONDAY_COLUMN_MAP || '{}'); }
  catch { throw new Error('MONDAY_COLUMN_MAP is not valid JSON'); }
}

async function gql(query, variables) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try { res = await fetch('https://api.monday.com/v2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: env.MONDAY_API_TOKEN, 'API-Version': env.MONDAY_API_VERSION || '2025-04' },
      body: JSON.stringify({ query, variables }),
    }); } catch (e) { throw new Error(`Could not reach monday.com (api.monday.com): ${e.cause?.code || e.message}`); }
    const j = await res.json().catch(() => ({}));
    const complexity = (j.errors || []).some(e => /complexity|rate/i.test(e.message || ''));
    if ((res.status === 429 || complexity) && attempt < 4) { await new Promise(r => setTimeout(r, 5000 * (attempt + 1))); continue; }
    if (res.status === 401) throw new Error('monday.com rejected the API token (401). Check MONDAY_API_TOKEN.');
    if (!res.ok || j.errors) throw new Error(`monday API error: ${JSON.stringify(j.errors || j).slice(0, 300)}`);
    return j.data;
  }
}

async function boardInfo() {
  const data = await gql('query($b:[ID!]){ boards(ids:$b){ id name items_count columns { id title type } } }', { b: [boardId()] });
  const board = data.boards?.[0];
  if (!board) throw new Error(`monday board ${boardId()} not found, or the token's user has no access to it`);
  return board;
}

// Resolve app field → column ID: explicit map first, then title match. Each column is used once.
function resolveMap(columns) {
  const map = {}, used = new Set();
  for (const [field, colId] of Object.entries(explicitMap())) if (colId) { map[field] = colId; used.add(colId); }
  for (const field of FIELDS_ORDER) {
    if (map[field]) continue;
    const col = columns.find(c => !used.has(c.id) && TITLES[field].includes(norm(c.title)));
    if (col) { map[field] = col.id; used.add(col.id); }
  }
  return map;
}

// "2.24", "1,200", "60 days", "₱1,000.00" → number; days are converted to months when the text says so.
function toNumber(field, text) {
  const s = String(text).replace(/,/g, '');
  const n = Number(s.match(/-?\d+(\.\d+)?/)?.[0]);
  if (!Number.isFinite(n)) return 0;
  if ((field === 'leadTimeMonths' || field === 'shelfLifeMonths') && /day/i.test(s)) return Math.round((n / 30.4375) * 100) / 100;
  if ((field === 'leadTimeMonths' || field === 'shelfLifeMonths') && /week|wk/i.test(s)) return Math.round((n * 7 / 30.4375) * 100) / 100;
  if ((field === 'leadTimeMonths' || field === 'shelfLifeMonths') && /year|yr/i.test(s)) return n * 12;
  return n;
}

function toRecord(item, map) {
  const byId = Object.fromEntries(item.column_values.map(c => [c.id, c.text]));
  const rec = { productId: null, productName: (item.name || '').trim() };
  for (const field of FIELDS_ORDER) {
    if (field === 'productId' && !map.productId) continue;
    let v = map[field] ? byId[map[field]] ?? null : null;
    if (typeof v === 'string') v = v.trim();
    if (v === '') v = null;
    if (NUMERIC.has(field)) v = v == null ? 0 : toNumber(field, v);
    rec[field] = v;
  }
  if (!rec.productId) rec.productId = map.productId ? null : rec.productName || null; // no ID column → name is the key
  rec.mondayItemId = item.id;
  rec.mondayGroup = item.group?.title || null;
  return rec;
}

const ITEM_FIELDS = 'cursor items { id name group { title } column_values { id text } }';

// One record per Product ID. The board keeps extra rows for the same ID (e.g. a "(copy)" row with
// another UOM in "PRODUCT UOM RETAIN"); like the Power BI report, the main row wins:
// group ACTIVE, then FOR VALIDATION, then other groups, then inactive/archive groups; a "(copy)" row last.
const LOW_GROUPS = /inactive|archive|duplicate/i;
const rank = r => (/^active$/i.test(r.mondayGroup) ? 0 : /^for validation$/i.test(r.mondayGroup) ? 1 : LOW_GROUPS.test(r.mondayGroup) ? 3 : 2) * 2
  + (/\(copy\)\s*$/i.test(r.productName) ? 1 : 0);
function dedupe(records) {
  const best = new Map(), noKey = [];
  for (const r of records) {
    if (!r.productId) { noKey.push(r); continue; }
    const cur = best.get(r.productId);
    if (!cur || rank(r) < rank(cur)) best.set(r.productId, r);
  }
  return { records: [...best.values(), ...noKey], dropped: records.length - best.size - noKey.length };
}

async function* pages(limit = 500) {
  const board = await boardInfo();
  const map = resolveMap(board.columns);
  let data = await gql(`query($b:[ID!]){ boards(ids:$b){ items_page(limit:${limit}){ ${ITEM_FIELDS} } } }`, { b: [board.id] });
  let page = data.boards?.[0]?.items_page;
  while (page) {
    yield { board, map, records: page.items.map(i => toRecord(i, map)) };
    if (!page.cursor || limit < 500) break;
    data = await gql(`query($c:String!){ next_items_page(limit:500, cursor:$c){ ${ITEM_FIELDS} } }`, { c: page.cursor });
    page = data.next_items_page;
  }
}

// Whole board in one go (a few thousand items), so duplicates can be resolved before the upsert.
async function* fetchPages() {
  const all = [];
  for await (const p of pages()) all.push(...p.records);
  yield dedupe(all).records;
}

// For the preview endpoint: board, its columns, the mapping in use, missing fields and sample rows.
async function preview(n = 10) {
  for await (const p of pages(Math.min(Math.max(n, 1), 50))) {
    const mapped = new Set(Object.values(p.map));
    return {
      board: { id: p.board.id, name: p.board.name, items: p.board.items_count },
      mapping: FIELDS_ORDER.map(f => ({ field: f, columnId: p.map[f] || null, columnTitle: p.board.columns.find(c => c.id === p.map[f])?.title || null })),
      missingFields: FIELDS_ORDER.filter(f => !p.map[f]),
      unusedColumns: p.board.columns.filter(c => !mapped.has(c.id) && c.id !== 'name').map(c => ({ id: c.id, title: c.title, type: c.type })),
      sample: dedupe(p.records).records,
    };
  }
}

module.exports = { name: 'monday.com', configured, fetchPages, preview, dedupe, preMapped: true };
