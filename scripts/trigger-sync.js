// Used by the Render cron job: asks the web service to run a sync (same upsert as the page's "Sync all").
// Env: APP_URL (e.g. https://snop-planner.onrender.com), SYNC_API_KEY, optional SYNC_FULL=true
(async () => {
  const res = await fetch(`${process.env.APP_URL.replace(/\/$/, '')}/api/integrations/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-sync-key': process.env.SYNC_API_KEY },
    body: JSON.stringify({ datasets: 'all', full: process.env.SYNC_FULL === 'true' }),
  });
  const body = await res.text();
  console.log(res.status, body);
  if (!res.ok) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
