// @ts-nocheck
export default {version:'6.135', date:'2026-12-15', changes:[
  'Owner ask, prompted by the coordinator\'s own Supabase connection going dark for ~15 min '
  + 'this session with nothing in the app itself showing it: a banner at the top of the shell, '
  + 'for every signed-in user regardless of role, whenever Supabase is genuinely unreachable -- '
  + '"Can\'t reach the server right now -- the data shown may not be current." Auto-clears the '
  + 'moment reachability is confirmed back; no dismiss (a dismiss that could silence it for the '
  + 'rest of a real outage would defeat the point).',
  'Checked for existing machinery first rather than building a second one: src/engine/'
  + 'supabase-health.js + its 30-min server-side heartbeat (built 2026-12-11 for the spend-cap '
  + 'incident) already answers "is Supabase reachable," but only on a 30-min cadence and only '
  + 'inside the admin/dev Stream Health drill-down -- neither fits "every user, automatically." '
  + 'New src/lib/connectivity.js reuses that same checkSupabaseHealth() probe client-side '
  + '(a cheap, infrequent ping while healthy, tightening only while something looks off) and '
  + 'combines it with a PASSIVE signal fed from one centralized hook in src/lib/supabase.js\'s '
  + '_fetchPageWithRetry -- the single choke point fetchAll/_pagedParallel (together, nearly '
  + 'every ds.* loader) already share -- so a real failure during normal app usage counts too, '
  + 'with no new instrumentation at ~90+ individual call sites.',
  'The classifier (isConnectivityFailure) is deliberately narrow: an expected empty/RLS result '
  + '(no error at all), an expected auth state (401/403, JWT expired, no API key), and a '
  + 'permanent schema mismatch (bad column, missing table) must never flip this banner on -- '
  + 'only a client-side timeout, a raw network failure, or a 5xx/gateway-style failure (the '
  + 'exact Cloudflare-522 shape measured live on 2026-12-11) count. 23 new tests cover the '
  + 'classification boundaries, the passive/active state machine, the REAL supabase.js call '
  + 'site (not just the engine), and the React hook.',
  'Reuses the existing banner family/visual convention in src/app/shell.js (AlertBanner, same '
  + 'stacking as DataErrorBanner/AnnouncementBanner/UpdateAvailableBanner) rather than a new '
  + 'visual language. Bundle cost measured before/after: 812.35 KB -> 813.45 KB gzip eager '
  + 'payload (+1.10 KB), still within the 850 KB budget (36.55 KB headroom).',
]};
