// MongoDB connection. Without MONGODB_URI the app falls back to an in-memory store
// (demo only: data is lost on restart). Production on Render must set MONGODB_URI.
const { MongoClient } = require('mongodb');

let db = null, kind = 'memory';

async function connect() {
  if (process.env.MONGODB_URI) {
    const client = new MongoClient(process.env.MONGODB_URI);
    await client.connect();
    db = client.db(process.env.MONGODB_DB || 'snop');
    kind = 'mongodb';
  } else {
    db = memoryDb();
    console.warn('[db] MONGODB_URI not set — using in-memory store (demo only)');
  }
  return db;
}

const get = () => db;
const storeKind = () => kind;

/* ---------- minimal in-memory stand-in for the driver calls this app uses ---------- */
function memoryDb() {
  const cols = {};
  return { collection: name => (cols[name] ||= memoryCollection()) };
}

function match(doc, q) {
  return Object.entries(q).every(([k, cond]) => {
    const v = doc[k];
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
      return Object.entries(cond).every(([op, x]) =>
        op === '$in' ? x.includes(v) : op === '$ne' ? v !== x : op === '$lt' ? v < x : op === '$gt' ? v > x : op === '$exists' ? (v !== undefined) === x : false);
    }
    return v === cond;
  });
}

function applyUpdate(doc, u, inserting) {
  Object.assign(doc, u.$set || {});
  if (inserting) Object.assign(doc, u.$setOnInsert || {});
  for (const [k, n] of Object.entries(u.$inc || {})) doc[k] = (doc[k] || 0) + n;
}

function memoryCollection() {
  const docs = [];
  let seq = 0;
  const updateOne = (filter, update, opts = {}) => {
    const d = docs.find(x => match(x, filter));
    if (d) { applyUpdate(d, update, false); return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 }; }
    if (opts.upsert) {
      const nd = { _id: filter._id ?? ++seq };
      for (const [k, v] of Object.entries(filter)) if (typeof v !== 'object' || v === null) nd[k] = v;
      applyUpdate(nd, update, true); docs.push(nd);
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: nd._id };
    }
    return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
  };
  const updateMany = (filter, update) => {
    const hit = docs.filter(x => match(x, filter));
    hit.forEach(d => applyUpdate(d, update, false));
    return { matchedCount: hit.length, modifiedCount: hit.length };
  };
  const cursor = rows => {
    let r = rows;
    const c = {
      project: () => c,
      sort: s => { const [k, dir] = Object.entries(s)[0]; r = [...r].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * dir); return c; },
      limit: n => { r = r.slice(0, n); return c; },
      toArray: async () => r.map(x => ({ ...x })),
    };
    return c;
  };
  return {
    createIndex: async () => 'ok',
    insertOne: async d => { const nd = { _id: d._id ?? ++seq, ...d }; docs.push(nd); return { insertedId: nd._id }; },
    findOne: async q => { const d = docs.find(x => match(x, q)); return d ? { ...d } : null; },
    find: (q = {}) => cursor(docs.filter(x => match(x, q))),
    countDocuments: async (q = {}) => docs.filter(x => match(x, q)).length,
    updateOne: async (f, u, o) => updateOne(f, u, o),
    updateMany: async (f, u) => updateMany(f, u),
    deleteMany: async (q = {}) => { const before = docs.length; for (let i = docs.length - 1; i >= 0; i--) if (match(docs[i], q)) docs.splice(i, 1); return { deletedCount: before - docs.length }; },
    deleteOne: async (q = {}) => { const i = docs.findIndex(x => match(x, q)); if (i >= 0) docs.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
    bulkWrite: async ops => {
      const res = { upsertedCount: 0, modifiedCount: 0, matchedCount: 0 };
      for (const op of ops) {
        const r = op.updateOne ? updateOne(op.updateOne.filter, op.updateOne.update, { upsert: op.updateOne.upsert })
          : updateMany(op.updateMany.filter, op.updateMany.update);
        res.upsertedCount += r.upsertedCount || 0; res.modifiedCount += r.modifiedCount; res.matchedCount += r.matchedCount;
      }
      return res;
    },
  };
}

module.exports = { connect, get, storeKind };
