// monday.com connector — GraphQL API, cursor pagination over a board's items.
// MONDAY_COLUMN_MAP maps app fields to monday column IDs, e.g.
// {"productId":"text_mkx1","businessUnit":"status_1","division":"dropdown_2","supplier":"text_3",
//  "category":"status_4","uom":"text_5","leadTimeMonths":"numbers_6","moq":"numbers_7","mov":"numbers_8","shelfLifeMonths":"numbers_9"}
// The item name is used as productName. If productId is not mapped, the item name is used as the key.
const env = process.env;
const NUMERIC = new Set(['leadTimeMonths', 'moq', 'mov', 'shelfLifeMonths']);

function configured() { return !!(env.MONDAY_API_TOKEN && env.MONDAY_BOARD_ID); }

function columnMap() {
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
    if (!res.ok || j.errors) throw new Error(`monday API error: ${JSON.stringify(j.errors || j).slice(0, 300)}`);
    return j.data;
  }
}

const FIELDS = 'cursor items { id name column_values { id text } }';

function toRecord(item, map) {
  const byId = Object.fromEntries(item.column_values.map(c => [c.id, c.text]));
  const rec = { mondayItemId: item.id, productName: item.name };
  for (const [field, colId] of Object.entries(map)) {
    let v = byId[colId] ?? null;
    if (v === '') v = null;
    if (v != null && NUMERIC.has(field)) v = Number(String(v).replace(/,/g, '')) || 0;
    rec[field] = v;
  }
  if (!rec.productId) rec.productId = item.name;
  return rec;
}

async function* fetchPages() {
  const map = columnMap();
  let data = await gql(`query($b:[ID!]){ boards(ids:$b){ items_page(limit:500){ ${FIELDS} } } }`, { b: [env.MONDAY_BOARD_ID] });
  let page = data.boards?.[0]?.items_page;
  if (!page) throw new Error(`monday board ${env.MONDAY_BOARD_ID} not found or token has no access`);
  while (page) {
    yield page.items.map(i => toRecord(i, map));
    if (!page.cursor) break;
    data = await gql(`query($c:String!){ next_items_page(limit:500, cursor:$c){ ${FIELDS} } }`, { c: page.cursor });
    page = data.next_items_page;
  }
}

module.exports = { name: 'monday.com', configured, fetchPages, preMapped: true };
