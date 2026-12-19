// Read-only PostgREST helper shared by the Time Off readiness dry-run scripts
// (scripts/time-off-staged-grants-dryrun.mjs, scripts/time-off-routing-dryrun.mjs).
// GET-only by construction: there is no write path in this file. Needs VITE_SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY in the environment (never printed, never written to disk).
export async function getAll(table, query = 'select=*') {
  const base = process.env.VITE_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  const out = [];
  for (let off = 0; ; off += 1000) {
    const res = await fetch(`${base}/rest/v1/${table}?${query}`, {
      method: 'GET', headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${off}-${off + 999}` },
    });
    if (!res.ok) throw new Error(`${table}: HTTP ${res.status}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
