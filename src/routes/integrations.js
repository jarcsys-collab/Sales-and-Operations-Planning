const express = require('express');
const { get, storeKind } = require('../db');
const DATASETS = require('../datasets');
const engine = require('../sync/engine');

const router = express.Router();
const SOURCES = { bc: 'Business Central', monday: 'monday.com' };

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
    const trigger = req.get('x-sync-key') ? 'scheduled' : 'manual';
    res.status(202).json({ runs: await engine.start(ids, { full: !!full, trigger, user: req.user || null }) });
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

module.exports = router;
