const express = require('express');
const { get, storeKind } = require('../db');
const DATASETS = require('../datasets');
const engine = require('../sync/engine');
const monday = require('../connectors/monday');

const router = express.Router();
const SOURCES = { bc: 'Business Central', monday: 'monday.com', fabric: 'JARC Fabric', fabric2: 'JARC Fabric S&OP2' };

// Overview for the Integration page: each dataset with its latest run and record counts.
router.get('/', async (req, res, next) => {
  try {
    const db = get();
    const items = await Promise.all(DATASETS.map(async ds => {
      const [last] = await db.collection('sync_runs').find({ dataset: ds.id }).sort({ startedAt: -1 }).limit(1).toArray();
      const [lastOk] = await db.collection('sync_runs').find({ dataset: ds.id, status: 'success' }).sort({ startedAt: -1 }).limit(1).toArray();
      return {
        id: ds.id, source: ds.source, label: ds.label, description: ds.description, collection: ds.collection, mode: ds.mode,
        activeRecords: await db.collection(ds.collection).countDocuments({ _active: true }),
        running: engine.isRunning(ds.id), lastRun: last || null, lastSuccessAt: lastOk?.finishedAt || null,
      };
    }));
    res.json({
      store: storeKind(),
      sources: Object.entries(SOURCES).map(([id, name]) => ({ id, name, status: engine.connectionStatus(id) })),
      datasets: items,
    });
  } catch (e) { next(e); }
});

// Trigger a refresh. Body: { datasets: ["bc_items", ...] | "all", source?: "bc"|"monday", full?: boolean }
router.post('/sync', async (req, res, next) => {
  try {
    let { datasets, source, full } = req.body || {};
    let ids = datasets === 'all' || !datasets ? DATASETS.map(d => d.id) : [].concat(datasets);
    if (source) ids = ids.filter(id => DATASETS.find(d => d.id === id)?.source === source);
    // "Sync all" skips sources that are not connected (and have no demo fallback) instead of failing them.
    const skipped = datasets === 'all' || !datasets ? ids.filter(id => {
      const ds = DATASETS.find(d => d.id === id), status = engine.connectionStatus(ds.source);
      return status === 'missing' || (status === 'connected' && ds.serviceEnv && !ds.service); // no web service named yet
    }) : [];
    ids = ids.filter(id => !skipped.includes(id));
    const trigger = req.get('x-sync-key') ? 'scheduled' : 'manual';
    res.status(202).json({ runs: await engine.start(ids, { full: !!full, trigger, user: req.user || null }), skipped });
  } catch (e) { next(e); }
});

// Run history, newest first. Query: dataset, status, limit
router.get('/runs', async (req, res, next) => {
  try {
    const q = {};
    if (req.query.dataset) q.dataset = req.query.dataset;
    if (req.query.status) q.status = req.query.status;
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    res.json(await get().collection('sync_runs').find(q).sort({ startedAt: -1 }).limit(limit).toArray());
  } catch (e) { next(e); }
});

// monday.com board check: columns, the mapping in use, missing fields and sample products. Read-only.
router.get('/monday/preview', async (req, res, next) => {
  try {
    if (!monday.configured()) return res.status(400).json({ error: 'MONDAY_API_TOKEN and MONDAY_BOARD_ID are not set' });
    res.json(await monday.preview(Number(req.query.n) || 10));
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// Remove leftover demo data for a source that is NOT connected (e.g. Business Central before go-live),
// so it can't mix with real data. Refuses connected sources. Body: { source: "bc"|"monday", confirm: "DELETE DEMO DATA" }
router.post('/clear-demo', async (req, res, next) => {
  try {
    const { source, confirm } = req.body || {};
    if (!['bc', 'monday'].includes(source)) return res.status(400).json({ error: 'source must be bc or monday (only they have demo data)' });
    if (confirm !== 'DELETE DEMO DATA') return res.status(400).json({ error: 'confirm must be "DELETE DEMO DATA"' });
    if (engine.connectionStatus(source) === 'connected') return res.status(409).json({ error: `${SOURCES[source]} is connected; its data is real and is not cleared` });
    const db = get(), out = {};
    for (const ds of DATASETS.filter(d => d.source === source)) {
      if (engine.isRunning(ds.id)) return res.status(409).json({ error: `${ds.label} is syncing; try again when it finishes` });
      out[ds.id] = (await db.collection(ds.collection).deleteMany({})).deletedCount;
      await db.collection('sync_state').deleteOne({ _id: ds.id });
    }
    res.json({ cleared: out });
  } catch (e) { next(e); }
});

module.exports = router;
