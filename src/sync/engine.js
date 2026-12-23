// Upsert sync engine.
// For every record: build a stable key from the dataset's key fields and a hash of its content.
//   key not in DB          → insert
//   key in DB, hash differs → update
//   key in DB, same hash    → unchanged (only "last seen" is touched)
// Snapshot datasets on a full pull: records not seen in this run are marked _active:false (never hard-deleted).
const crypto = require('crypto');
const { ObjectId } = require('mongodb');
const { get, storeKind } = require('../db');
const DATASETS = require('../datasets');
const bc = require('../connectors/bc');
const monday = require('../connectors/monday');
const fabric = require('../connectors/fabric');
const mock = require('../connectors/mock');

const BATCH = 1000;
const running = new Map(); // datasetId → runId (single Render instance)

const mockMode = () => String(process.env.MOCK_MODE || '').toLowerCase() === 'true';

const REAL = { bc, monday, fabric, fabric2: fabric.sop2 };
const NAMES = { bc: 'Business Central', monday: 'monday.com', fabric: 'JARC Fabric', fabric2: 'JARC Fabric S&OP2' };
// Sources with demo data. JARC Fabric has none: without its key it is simply "not configured".
const HAS_DEMO = new Set(['bc', 'monday']);
const demoAllowed = source => HAS_DEMO.has(source) && (mockMode() || process.env.ALLOW_DEMO_FALLBACK !== 'false');

function connectorFor(source) {
  const real = REAL[source];
  if (HAS_DEMO.has(source) && mockMode()) return mock.forSource(source);
  if (real.configured()) return real;
  return demoAllowed(source) ? mock.forSource(source) : null;
}

function connectionStatus(source) {
  if (HAS_DEMO.has(source) && mockMode()) return 'demo';
  if (REAL[source].configured()) return 'connected';
  return demoAllowed(source) ? 'demo' : 'missing';
}

const keyOf = (rec, fields) => fields.map(f => String(rec[f] ?? '')).join('|');
const hashOf = rec => crypto.createHash('sha1').update(JSON.stringify(rec, Object.keys(rec).sort())).digest('hex');

async function upsertBatch(col, records, ds, runId, now) {
  const keyed = records.map(r => ({ rec: r, key: keyOf(r, ds.key), hash: hashOf(r) }));
  const existing = await col.find({ _key: { $in: keyed.map(k => k.key) } }).project({ _key: 1, _hash: 1, _active: 1 }).toArray();
  const prev = new Map(existing.map(e => [e._key, e]));
  const ops = [], unchanged = [];
  let inserted = 0, updated = 0;
  for (const { rec, key, hash } of keyed) {
    const p = prev.get(key);
    if (p && p._hash === hash && p._active !== false) { unchanged.push(key); continue; }
    p ? updated++ : inserted++;
    ops.push({
      updateOne: {
        filter: { _key: key },
        update: { $set: { ...rec, _key: key, _hash: hash, _active: true, _updatedAt: now, _lastSeenAt: now, _lastSeenRun: runId }, $setOnInsert: { _createdAt: now } },
        upsert: true,
      },
    });
  }
  if (unchanged.length) ops.push({ updateMany: { filter: { _key: { $in: unchanged } }, update: { $set: { _lastSeenAt: now, _lastSeenRun: runId } } } });
  if (ops.length) await col.bulkWrite(ops, { ordered: false });
  return { inserted, updated, unchanged: unchanged.length };
}

async function execute(ds, runId, full, trigger) {
  const db = get();
  const runs = db.collection('sync_runs'), state = db.collection('sync_state'), col = db.collection(ds.collection);
  const now = new Date();
  const stats = { fetched: 0, inserted: 0, updated: 0, unchanged: 0, deactivated: 0, skipped: 0, duplicates: 0 };
  const issues = { duplicateKeys: [], missingKey: 0 };
  const progress = async (extra = {}) => runs.updateOne({ _id: runId }, { $set: { stats, issues, ...extra } });
  try {
    const conn = connectorFor(ds.source);
    if (!conn) throw new Error(`${NAMES[ds.source]} credentials are not configured`);
    const st = (await state.findOne({ _id: ds.id })) || {};
    // cursorBy: one cursor per group (e.g. per company), kept as { group: value }
    const by = ds.cursorBy;
    let cursor = ds.mode === 'incremental' ? st.cursor ?? null : null;
    if (by && (typeof cursor !== 'object' || Array.isArray(cursor))) cursor = null;
    let maxCursor = by && cursor ? { ...cursor } : cursor;
    // buffer keyed by record key: a key repeated in the source is counted as a duplicate (last value wins)
    let buffer = new Map();
    const seen = new Set();
    const flush = async () => {
      if (!buffer.size) return;
      const r = await upsertBatch(col, [...buffer.values()], ds, runId, now);
      stats.inserted += r.inserted; stats.updated += r.updated; stats.unchanged += r.unchanged;
      buffer = new Map();
      await progress();
    };
    await progress({ connector: conn.name, stage: 'Fetching' });
    for await (const page of conn.fetchPages(ds, { cursor, full })) {
      const recs = conn.preMapped ? page : page.map(ds.map);
      for (const r of recs) {
        if (!r) { stats.skipped++; continue; } // map() returned null: blank/placeholder source row
        if (ds.key.some(k => r[k] == null || r[k] === '')) { stats.skipped++; issues.missingKey++; continue; }
        if (by) { maxCursor ||= {}; if (maxCursor[r[by]] == null || r[ds.cursorField] > maxCursor[r[by]]) maxCursor[r[by]] = r[ds.cursorField]; }
        else if (ds.cursorField && (maxCursor == null || r[ds.cursorField] > maxCursor)) maxCursor = r[ds.cursorField];
        const k = keyOf(r, ds.key);
        const prev = buffer.get(k);
        if (prev && ds.aggregate) { for (const f of ds.aggregate.sum) prev[f] += r[f]; continue; }
        if (seen.has(k) && !ds.aggregate) {
          stats.duplicates++;
          if (issues.duplicateKeys.length < 25 && !issues.duplicateKeys.includes(k)) issues.duplicateKeys.push(k);
        }
        seen.add(k);
        buffer.set(k, ds.aggregate ? { ...r } : r);
      }
      stats.fetched += page.length;
      // aggregated datasets must see all rows for a key before upsert → flush only at the end
      if (!ds.aggregate && buffer.size >= BATCH) await flush();
      else await progress();
    }
    await flush();
    if (ds.mode === 'snapshot') {
      const r = await col.updateMany({ _active: true, _lastSeenRun: { $ne: runId } }, { $set: { _active: false, _deactivatedAt: now } });
      stats.deactivated = r.modifiedCount;
    }
    const total = await col.countDocuments({ _active: true });
    await state.updateOne({ _id: ds.id }, { $set: { cursor: maxCursor, lastSuccessAt: new Date(), lastRunId: runId } }, { upsert: true });
    await progress({ status: 'success', stage: 'Done', finishedAt: new Date(), activeRecords: total });
  } catch (err) {
    console.error(`[sync] ${ds.id} failed:`, err);
    await progress({ status: 'failed', stage: 'Failed', finishedAt: new Date(), error: String(err.message || err) });
  } finally {
    running.delete(ds.id);
  }
}

async function start(datasetIds, { full = false, trigger = 'manual', user = null } = {}) {
  const runs = get().collection('sync_runs');
  const out = [];
  for (const id of datasetIds) {
    const ds = DATASETS.find(d => d.id === id);
    if (!ds) { out.push({ dataset: id, error: 'Unknown dataset' }); continue; }
    if (running.has(id)) { out.push({ dataset: id, runId: running.get(id), alreadyRunning: true }); continue; }
    const runId = storeKind() === 'mongodb' ? new ObjectId() : `${id}-${Date.now()}`;
    running.set(id, runId);
    await runs.insertOne({
      _id: runId, dataset: id, source: ds.source, mode: ds.mode === 'incremental' && !full ? 'incremental' : 'full',
      trigger, user, status: 'running', stage: 'Queued', startedAt: new Date(), stats: {},
    });
    execute(ds, runId, full, trigger); // runs in background; page polls /status
    out.push({ dataset: id, runId: String(runId) });
  }
  return out;
}

// On boot, any run still marked "running" was interrupted by a restart.
async function recoverInterrupted() {
  await get().collection('sync_runs').updateMany({ status: 'running' }, { $set: { status: 'failed', stage: 'Failed', error: 'Interrupted by server restart', finishedAt: new Date() } });
}

async function ensureIndexes() {
  const db = get();
  for (const ds of DATASETS) {
    await db.collection(ds.collection).createIndex({ _key: 1 }, { unique: true });
    await db.collection(ds.collection).createIndex({ _active: 1, _lastSeenRun: 1 });
  }
  await db.collection('sync_runs').createIndex({ dataset: 1, startedAt: -1 });
  await db.collection('sync_runs').createIndex({ startedAt: -1 });
}

module.exports = { start, recoverInterrupted, ensureIndexes, connectionStatus, isRunning: id => running.has(id) };
