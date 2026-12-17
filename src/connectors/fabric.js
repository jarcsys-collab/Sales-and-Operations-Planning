// JARC Fabric connector: the read-only external API of the JARC database (jarc-database on Render),
// which republishes Business Central sales and inventory for all companies.
//   GET {FABRIC_BASE_URL}/{dataset}/export?fields=...&dateFrom=YYYY-MM-DD  → NDJSON stream
//   lines: {"type":"start"} {"type":"record","record":{"id","values":{...}}} {"type":"partition"|"checkpoint"} {"type":"end","complete":true}
// Auth: header "Authorization: Bearer <FABRIC_API_KEY>". Never put the key in the URL (the API refuses it).
const env = process.env;
const BASE = () => (env.FABRIC_BASE_URL || 'https://jarc-database.onrender.com/api/v1/external/fabric').replace(/\/+$/, '');
const PAGE = 1000;

function configured() { return !!env.FABRIC_API_KEY; }

async function open(path) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(BASE() + path, { headers: { Authorization: `Bearer ${env.FABRIC_API_KEY}`, Accept: 'application/x-ndjson, application/json' } });
    } catch (e) { throw new Error(`Could not reach JARC Fabric (${new URL(BASE()).host}): ${e.cause?.code || e.message}`); }
    if ((res.status === 429 || res.status >= 502) && attempt < 4) {
      const wait = Number(res.headers.get('retry-after')) || 15 * (attempt + 1);
      await new Promise(r => setTimeout(r, wait * 1000));
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new Error(`JARC Fabric refused the API key (${res.status}). Check FABRIC_API_KEY and its dataset access.`);
    if (!res.ok) throw new Error(`JARC Fabric error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  }
}

// Stream an export and yield arrays of raw record values.
async function* exportRows(dataset, params) {
  const qs = new URLSearchParams(params).toString();
  const res = await open(`/${dataset}/export?${qs}`);
  const decoder = new TextDecoder();
  let buf = '', page = [], ended = false;
  const handle = line => {
    if (!line.trim()) return;
    const o = JSON.parse(line);
    if (o.type === 'record') page.push(o.record.values);
    else if (o.type === 'error') throw new Error(`JARC Fabric export error: ${o.message || JSON.stringify(o).slice(0, 300)}`);
    else if (o.type === 'end') { ended = true; if (o.complete === false) throw new Error('JARC Fabric export ended incomplete'); }
  };
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
    if (page.length >= PAGE) { yield page; page = []; }
  }
  handle(buf);
  if (page.length) yield page;
  if (!ended) throw new Error('JARC Fabric export stopped before the end (connection cut). Try again.');
}

const day = d => d.toISOString().slice(0, 10);
const monthsAgo = n => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return d; };

// ds.fabric = { dataset, fields, dated }. Dated datasets pull from a start date:
//  full refresh / first run → lookbackMonths; incremental → last cursor date minus overlapDays
//  (so late cancellations and credit memos on recent invoices are picked up again).
async function* fetchPages(ds, { cursor, full }) {
  const f = ds.fabric;
  const params = { fields: f.fields.join(',') };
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

module.exports = { name: 'JARC Fabric', configured, fetchPages, status };
