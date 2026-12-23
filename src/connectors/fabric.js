// JARC Fabric connector: the read-only external API of the JARC database (jarc-database on Render),
// which republishes Business Central sales and inventory for all companies.
//   GET {FABRIC_BASE_URL}/{dataset}/export?fields=...&dateFrom=YYYY-MM-DD  → NDJSON stream
//   lines: {"type":"start"} {"type":"record","record":{"id","values":{...}}} {"type":"partition"|"checkpoint"} {"type":"end","complete":true}
// Auth: header "Authorization: Bearer <key>". Never put the key in the URL (the API refuses it).
// Each key sees only its own datasets, so there is one connector per key:
//   fabric  = FABRIC_API_KEY       (key "S&OP":  sales, inventory)
//   fabric2 = FABRIC_SOP2_API_KEY  (key "S&OP2": issuance, purchase orders, receiving reports, sales orders, customer ledger)
const env = process.env;
const BASE = () => (env.FABRIC_BASE_URL || 'https://jarc-database.onrender.com/api/v1/external/fabric').replace(/\/+$/, '');
const PAGE = 1000;

function make(keyEnv, name) {
const configured = () => !!env[keyEnv];
// The API allows one export per key at a time: exports of the same key wait for each other.
let queue = Promise.resolve();
const lock = () => { let release; const prev = queue; queue = new Promise(r => { release = r; }); return prev.then(() => release); };

async function open(path) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(BASE() + path, { headers: { Authorization: `Bearer ${env[keyEnv]}`, Accept: 'application/x-ndjson, application/json' } });
    } catch (e) { throw new Error(`Could not reach JARC Fabric (${new URL(BASE()).host}): ${e.cause?.code || e.message}`); }
    if ((res.status === 429 || res.status >= 502) && attempt < 8) {
      const wait = Number(res.headers.get('retry-after')) || 15 * (attempt + 1);
      await new Promise(r => setTimeout(r, wait * 1000));
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new Error(`JARC Fabric refused the API key (${res.status}). Check ${keyEnv} and its dataset access.`);
    if (!res.ok) throw new Error(`JARC Fabric error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  }
}

// Stream an export and yield arrays of raw record values (each with _rowId = the API's row id).
// A response stops after 10 minutes with {"type":"end","complete":false,"cursor"|"resumeFrom"}: continue from there.
async function* exportRows(dataset, params) {
  const release = await lock();
  try {
    let extra = {};
    for (let part = 0; part < 50; part++) {
      const qs = new URLSearchParams({ ...params, ...extra }).toString();
      const res = await open(`/${dataset}/export?${qs}`);
      const decoder = new TextDecoder();
      let buf = '', page = [], end = null;
      const handle = line => {
        if (!line.trim()) return;
        const o = JSON.parse(line);
        if (o.type === 'record') page.push({ ...o.record.values, _rowId: o.record.id });
        else if (o.type === 'error') throw new Error(`JARC Fabric export error: ${o.message || JSON.stringify(o).slice(0, 300)}`);
        else if (o.type === 'end') end = o;
      };
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
        if (page.length >= PAGE) { yield page; page = []; }
      }
      handle(buf);
      if (page.length) yield page;
      if (!end) throw new Error('JARC Fabric export stopped before the end (connection cut). Try again.');
      if (end.complete !== false) return;
      if (end.cursor) extra = { cursor: end.cursor };
      else if (end.resumeFrom) extra = { resumeFrom: end.resumeFrom };
      else throw new Error('JARC Fabric export ended incomplete');
    }
    throw new Error('JARC Fabric export did not finish after 50 parts');
  } finally { release(); }
}

const day = d => d.toISOString().slice(0, 10);
const monthsAgo = n => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return d; };

// ds.fabric = { dataset, fields, dated }. Dated datasets pull from a start date:
//  full refresh / first run → lookbackMonths; incremental → last cursor date minus overlapDays
//  (so late cancellations and credit memos on recent invoices are picked up again).
async function* fetchPages(ds, { cursor, full }) {
  const f = ds.fabric;
  const params = f.fields ? { fields: f.fields.join(',') } : {};
  Object.assign(params, f.filters || {}); // dataset filters from the schema, e.g. { itemLines: 'true' }
  if (f.dated) {
    let from = monthsAgo(f.lookbackMonths);
    if (!full && cursor) {
      const c = new Date(cursor); c.setUTCDate(c.getUTCDate() - (f.overlapDays || 35));
      if (c > from) from = c;
    }
    params.dateFrom = day(from);
  }
  yield* exportRows(f.dataset, params);
}

async function status() {
  const res = await open('/status');
  return res.json();
}

return { name, configured, fetchPages, status };
}

module.exports = make('FABRIC_API_KEY', 'JARC Fabric');
module.exports.sop2 = make('FABRIC_SOP2_API_KEY', 'JARC Fabric S&OP2');
