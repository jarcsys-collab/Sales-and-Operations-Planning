require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const db = require('./src/db');
const engine = require('./src/sync/engine');

const app = express();
app.use(express.json({ limit: '1mb' }));

app.get('/health', (req, res) => res.json({ ok: true, store: db.storeKind() }));

// Access control
//  • Browser users: HTTP Basic sign-in when APP_USER / APP_PASSWORD are set.
//  • Scheduled jobs (Render cron): header  x-sync-key: <SYNC_API_KEY>  on POST /api/integrations/sync.
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
app.use((req, res, next) => {
  const key = req.get('x-sync-key');
  if (key && process.env.SYNC_API_KEY && safeEq(key, process.env.SYNC_API_KEY) && req.path === '/api/integrations/sync') return next();
  if (!process.env.APP_USER) return next();
  const [, b64] = (req.get('authorization') || '').split(' ');
  const [u, p] = Buffer.from(b64 || '', 'base64').toString().split(':');
  if (u && safeEq(u, process.env.APP_USER) && safeEq(p || '', process.env.APP_PASSWORD || '')) { req.user = u; return next(); }
  res.set('WWW-Authenticate', 'Basic realm="S&OP Planner"').status(401).send('Sign-in required');
});

app.use('/api/integrations', require('./src/routes/integrations'));
app.use('/api/purchase-plan', require('./src/routes/purchasePlan'));
app.use('/vendor/lucide.min.js', express.static(require.resolve('lucide/dist/umd/lucide.min.js')));
app.use('/vendor/fonts', express.static(path.join(path.dirname(require.resolve('@fontsource-variable/inter/package.json')), 'files')));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.get('/', (req, res) => res.redirect('/integration'));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

(async () => {
  await db.connect();
  await engine.ensureIndexes();
  await engine.recoverInterrupted();
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`S&OP Planner listening on :${port}`));
})();
