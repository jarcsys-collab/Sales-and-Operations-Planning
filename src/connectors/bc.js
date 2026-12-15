// Business Central (online) connector — OAuth2 client credentials + OData v4 web services.
const env = process.env;

let token = null, tokenExp = 0;

// fetch with a readable error when the host can't be reached
async function call(url, opts, what) {
  try { return await fetch(url, opts); }
  catch (e) { throw new Error(`Could not reach ${what} (${new URL(url).host}): ${e.cause?.code || e.cause?.message || e.message}`); }
}

function configured() {
  return !!(env.BC_TENANT_ID && env.BC_CLIENT_ID && env.BC_CLIENT_SECRET && env.BC_COMPANY);
}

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

function baseUrl() {
  const envName = env.BC_ENVIRONMENT || 'Production';
  const company = encodeURIComponent(env.BC_COMPANY.replace(/'/g, "''"));
  return `https://api.businesscentral.dynamics.com/v2.0/${env.BC_TENANT_ID}/${envName}/ODataV4/Company('${company}')`;
}

function isoDate(d) { return d.toISOString().slice(0, 10); }

// Async generator yielding pages of raw rows; follows @odata.nextLink.
async function* fetchPages(ds, { cursor, full }) {
  const filters = [];
  if (ds.filter) filters.push(`(${ds.filter})`);
  if (ds.mode === 'incremental') {
    if (cursor != null && !full) filters.push(`${ds.cursorBcField} gt ${cursor}`);
    else {
      const from = new Date(); from.setMonth(from.getMonth() - ds.lookbackMonths, 1);
      filters.push(`${ds.dateBcField} ge ${isoDate(from)}`);
    }
  }
  const qs = new URLSearchParams();
  if (filters.length) qs.set('$filter', filters.join(' and '));
  if (ds.cursorBcField) qs.set('$orderby', `${ds.cursorBcField} asc`);
  let url = `${baseUrl()}/${ds.service}?${qs}`;

  while (url) {
    let res, attempt = 0;
    for (;;) {
      res = await call(url, {
        headers: { Authorization: `Bearer ${await getToken()}`, Accept: 'application/json', Prefer: 'odata.maxpagesize=5000' },
      }, 'Business Central');
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        await new Promise(r => setTimeout(r, 2000 * 2 ** attempt++));
        continue;
      }
      break;
    }
    if (!res.ok) throw new Error(`BC ${ds.service} returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = await res.json();
    yield j.value || [];
    url = j['@odata.nextLink'] || null;
  }
}

module.exports = { name: 'Business Central', configured, fetchPages };
