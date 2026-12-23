// Business Central (online) connector — OAuth2 client credentials, read-only (GET), all companies.
//   OData v4 web services:  .../ODataV4/Company('<name>')/<service>      e.g. JARCItemLedgerEntry
//   Standard API v2.0:      .../api/v2.0/companies(<id>)/<entity>        datasets with bcApi: true
const env = process.env;

let token = null, tokenExp = 0;

// fetch with a readable error when the host can't be reached
async function call(url, opts, what) {
  try { return await fetch(url, opts); }
  catch (e) { throw new Error(`Could not reach ${what} (${new URL(url).host}): ${e.cause?.code || e.cause?.message || e.message}`); }
}

function configured() {
  return !!(env.BC_TENANT_ID && env.BC_CLIENT_ID && env.BC_CLIENT_SECRET);
}

// Company names exactly as in BC, comma-separated (BC_COMPANY = the older single-company setting).
const companies = () => (env.BC_COMPANIES || env.BC_COMPANY || 'MEDTEK PH,MAN PHARMA,JARCET,MDX').split(',').map(s => s.trim()).filter(Boolean);

async function getToken() {
  if (token && Date.now() < tokenExp - 60_000) return token;
  const res = await call(`https://login.microsoftonline.com/${env.BC_TENANT_ID}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: env.BC_CLIENT_ID,
      client_secret: env.BC_CLIENT_SECRET,
      scope: 'https://api.businesscentral.dynamics.com/.default',
    }),
  }, 'Microsoft sign-in');
  if (!res.ok) throw new Error(`BC sign-in failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const j = await res.json();
  token = j.access_token;
  tokenExp = Date.now() + j.expires_in * 1000;
  return token;
}

const root = () => `https://api.businesscentral.dynamics.com/v2.0/${env.BC_TENANT_ID}/${env.BC_ENVIRONMENT || 'Production2'}`;
const odataUrl = company => `${root()}/ODataV4/Company('${encodeURIComponent(company.replace(/'/g, "''"))}')`;

// One GET with retries on 429 / 5xx.
async function getJson(url, what) {
  for (let attempt = 0; ; attempt++) {
    const res = await call(url, {
      headers: { Authorization: `Bearer ${await getToken()}`, Accept: 'application/json', Prefer: 'odata.maxpagesize=5000' },
    }, 'Business Central');
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await new Promise(r => setTimeout(r, (Number(res.headers.get('retry-after')) || 2 * 2 ** attempt) * 1000));
      continue;
    }
    const hint = res.status === 401 || res.status === 403 ? ' The app has no read access here: check Microsoft Entra Applications in this company.'
      : res.status === 404 ? ' Not found: check the environment, company and web service names.' : '';
    throw new Error(`BC ${what} returned ${res.status}.${hint} ${(await res.text()).slice(0, 300)}`);
  }
}

// API v2.0 addresses companies by id, so look the ids up by name.
async function companyId(name) {
  const list = (await getJson(`${root()}/api/v2.0/companies`, 'company list')).value || [];
  const c = list.find(x => [x.name, x.displayName].some(n => String(n || '').trim().toUpperCase() === name.toUpperCase()));
  if (!c) throw new Error(`BC company "${name}" was not found. BC has: ${list.map(x => x.name).join(', ')}`);
  return c.id;
}

function isoDate(d) { return d.toISOString().slice(0, 10); }

// Async generator yielding pages of raw rows, company by company (each row gets _company).
// Incremental datasets have one cursor per company, because every company numbers its own entries.
// Any company that fails stops the run, so a snapshot never marks unread records inactive.
async function* fetchPages(ds, { cursor, full }) {
  if (!ds.service) throw new Error(`${ds.label}: no Business Central web service is set (${ds.serviceEnv}).`);
  for (const company of companies()) {
    const filters = [];
    if (ds.filter) filters.push(`(${ds.filter})`);
    if (ds.mode === 'incremental') {
      const from = cursor?.[company];
      if (from != null && !full) filters.push(`${ds.cursorBcField} gt ${from}`);
      else {
        const d = new Date(); d.setUTCMonth(d.getUTCMonth() - ds.lookbackMonths, 1);
        filters.push(`${ds.dateBcField} ge ${isoDate(d)}`);
      }
    }
    const qs = filters.length ? `?$filter=${encodeURIComponent(filters.join(' and '))}` : '';
    const base = ds.bcApi ? `${root()}/api/v2.0/companies(${await companyId(company)})` : odataUrl(company);
    let url = `${base}/${ds.service}${qs}`;
    while (url) {
      const j = await getJson(url, `${ds.service} (${company})`);
      yield (j.value || []).map(r => ({ ...r, _company: company }));
      url = j['@odata.nextLink'] || null;
    }
  }
}

module.exports = { name: 'Business Central', configured, companies, fetchPages };
