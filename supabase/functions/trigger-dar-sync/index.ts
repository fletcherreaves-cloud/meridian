// trigger-dar-sync — dispatches a data-pull GitHub Actions workflow on demand so
// operators can pull fresh data straight from the app (Data Manager / Live Ops).
//
// Body: { workflow?: 'dar'|'ebos'|'fob'|'lifelenz'|'lifelenz_dar', inputs?: {...},
//         days_back?, days_recent? }  — top-level days_* kept for backward compat.
// Defaults to 'dar' when no workflow is given.
//
// Deploy:  supabase functions deploy trigger-dar-sync
// Secrets: supabase secrets set GITHUB_PAT=ghp_...
//   (PAT needs `workflow` scope; repo-scoped fine-grained token also works)

const GITHUB_PAT   = Deno.env.get('GITHUB_PAT')!;
const GITHUB_OWNER = 'fletcherreaves-cloud';
const GITHUB_REPO  = 'meridian';

// Allowlist of dispatchable workflows. `inputs` are the ONLY keys forwarded to
// GitHub — sending an input a workflow doesn't declare returns HTTP 422, so each
// entry lists exactly that workflow's dispatch inputs with fast-refresh defaults.
// QSRSoft credential-login pulls: never dispatchable from the app (owner go 2026-12-17, off-switch step a).
// The QSRSoft MCP pull (qsrsoft-mcp-pull.yml) is the sanctioned path and is NOT in this set.
const QSRSOFT_LOGIN_PULL_FILES = new Set(['qsrsoft-dar-pull.yml', 'qsrsoft-ebos-pull.yml', 'qsrsoft-pull.yml', 'qsrsoft-ops-pull.yml', 'qsrsoft-security-events-pull.yml', 'qsrsoft-forms-pull.yml']);

const WORKFLOWS: Record<string, { file: string; inputs: Record<string, string>; label: string }> = {
  // dar (qsrsoft-dar-pull.yml): REMOVED 2026-12-17, owner go (QSRSoft login-pull off-switch, step a). QSRSoft credential-login pulls may not be started from the app.
  // ebos (qsrsoft-ebos-pull.yml): REMOVED 2026-12-17, owner go (QSRSoft login-pull off-switch, step a). QSRSoft credential-login pulls may not be started from the app.
  // fob (qsrsoft-pull.yml): REMOVED 2026-12-17, owner go (QSRSoft login-pull off-switch, step a). QSRSoft credential-login pulls may not be started from the app.
  // Signals Live Ops's "⟳ Sync Now" button (src/views/signals.js's handleSync, via
  // src/lib/supabase.js's triggerDarSync wrapper). It used to dispatch the 'dar' entry above
  // (qsrsoft-dar-pull.yml), but that workflow has been schedule-paused since 2026-11-16 for
  // compliance reasons (CLAUDE.md's QSRSoft Operator Security Notice) — the button was
  // dispatching a pull that does nothing. qsr_daily_activity's own read path
  // (loadDailyActivity, lib/supabase.js) already falls back to LifeLenz's DAR when QSRSoft's
  // is empty (task #187), so the manual button now dispatches that SAME stand-in source
  // instead of the dead one. Inputs mirror .github/workflows/lifelenz-dar-pull.yml's own
  // workflow_dispatch.inputs exactly — keep both in sync.
  lifelenz_dar: { file: 'lifelenz-dar-pull.yml', label: 'LifeLenz DAR', inputs: { lookback_hours: '6', start: '', end: '', debug: '0' } },
  // EOM Supervisor Rollup / EOM Dashboard "🔄 Refresh EOM Data" button (owner req 2026-11-02:
  // a Business Day Close finishing late left Product Net Sales/Cash +/- stale for several
  // stores until a manual workflow_dispatch of fob+ops caught them up). Empty days_back/
  // days_recent/start_date/end_date defer entirely to qsrsoft-ops-pull.yml's own defaults
  // (45/14) -- same rolling-window re-pull a normal scheduled run does, just on demand.
  // ops (qsrsoft-ops-pull.yml): REMOVED 2026-12-17, owner go (QSRSoft login-pull off-switch, step a). QSRSoft credential-login pulls may not be started from the app.
  lifelenz: { file: 'lifelenz-pull.yml',     label: 'LifeLenz Schedule', inputs: { days_back: '7', safety_days: '3', days_fwd: '14', debug: '0' } },
  // EOM on-demand pulls (Notes 35). Originally dispatched qsrsoft-onhand-pull.yml/qsrsoft-
  // variance-pull.yml directly with force:'1' to bypass the count-window gate. REPOINTED
  // 2026-11-29 (same fix shape as the lifelenz_dar entry above, for the same reason): both of
  // those workflows are QSRSoft credential-login scrapers, schedule-paused since 2026-11-16 for
  // compliance (CLAUDE.md's QSRSoft Operator Security Notice) but with workflow_dispatch
  // deliberately left enabled for manual/emergency runs — meaning this button, unchanged, was
  // still live-dispatchable and would have run the real prohibited scrape on a click. The
  // owner's own compliant replacement (the local-watcher + ingest-report + qsrsoft-email-parse
  // pipeline, 2026-11-28/29) makes a QSRSoft-free refresh possible for the SAME data: this now
  // dispatches that script directly, which just re-parses whatever's already sitting in the
  // qsr-reports Storage bucket (On-Hand/Variance Stat exports already exported by a human and
  // either drag-dropped or auto-watched in) — zero QSRSoft access either way. `days:'3'` matches
  // the EOM count window these buttons exist for; the script has no need for a `force` input
  // (nothing in it gates on time-of-day). eom-dashboard.js's doPull/triggerSync call sites are
  // unchanged -- this is a server-side-only redirect, same key names, same button labels.
  onhand:   { file: 'qsrsoft-email-parse.yml', label: 'On-Hand (EOM count)',  inputs: { days: '3', debug: '0' } },
  variance: { file: 'qsrsoft-email-parse.yml', label: 'Variance / Raw Items', inputs: { days: '3', debug: '0' } },
  // Dispatch #95 (Track B) -- lets Data Manager's Security Events row dispatch an on-demand
  // pull, same as every other auto-synced stream. Empty start_date/end_date -> the workflow's
  // own rolling-window default (DAYS_BACK/DAYS_RECENT), matching a manual click on any other row.
  // secevents (qsrsoft-security-events-pull.yml): REMOVED 2026-12-17, owner go (QSRSoft login-pull off-switch, step a). QSRSoft credential-login pulls may not be started from the app.
  // dispatch #215 Task 4 — on-demand EOM roll-up digest send (Data Manager / EOM Dashboard's
  // "📧 Generate Report" -> Send action). force:'1' so a manual click sends regardless of the
  // count-window gate scripts/eom-digest-send.mjs's scheduled run otherwise respects, matching
  // the onhand/variance entries' own force:'1' pattern above. `loc` added 2026-10-29 (owner req:
  // "resend a digest report to just one location") -- the EOM Dashboard's Store-level send
  // passes exactly one loc here. `exclude` added 2026-10-30 (owner req: "make the pre-determined
  // email group selectable... unselect that person") -- whichever addresses the EOM Dashboard's
  // recipients checklist left unchecked. Inputs must stay in sync with .github/workflows/eom-
  // digest-send.yml's own `workflow_dispatch.inputs` block.
  digest: { file: 'eom-digest-send.yml', label: 'EOM Digest Report', inputs: { level: '', loc: '', exclude: '', force: '1', period: '', date: '', debug: '0' } },
  // dispatch #228 — on-demand "regenerate with fresh data and resend" for the per-store EOM
  // count-completion notification (email/SMS/push, dispatch #209/#211/#216) — distinct from the
  // `digest` entry above, which resends the roll-up digest, not the per-store fire-once
  // notification. Called by the EOM Dashboard's per-store "Store message" modal's "🔄 Resend"
  // button (eom-dashboard.js). Inputs must stay in sync with
  // .github/workflows/eom-notification-resend.yml's own `workflow_dispatch.inputs` block.
  resend_notify: { file: 'eom-notification-resend.yml', label: 'Resend Count Notification', inputs: { loc: '', period: '', debug: '0' } },
  // Task #59 (Printable Forms expansion, self-serve "add form") — lets the Printable Forms
  // panel (src/views/forms-print.js) request an on-demand re-pull of one specific form by
  // title, instead of that always requiring someone to run scripts/qsrsoft-forms-pull.mjs
  // locally with QSRSoft credentials and commit public/forms/*.json by hand. forms_match is a
  // title regex (workflow default: blank = pull every published form); forms_ids is left
  // available for a future exact-formId flow but unused by today's UI. Inputs must stay in
  // sync with .github/workflows/qsrsoft-forms-pull.yml's own `workflow_dispatch.inputs` block.
  // forms (qsrsoft-forms-pull.yml): REMOVED 2026-12-17, owner go (QSRSoft login-pull off-switch, step a). QSRSoft credential-login pulls may not be started from the app.

  // ── Added for the Stream Health panel (src/views/stream-health.js, task #Wren-1, 2026-12-04) ──
  // src/engine/stream-freshness.js's STREAMS array covers 31 streams; before this only 9 of them
  // (dar/ebos/fob/lifelenz_dar/ops/lifelenz/onhand/variance/secevents) had ANY on-demand dispatch
  // path at all, and CLAUDE.md's "In-app Sync buttons dispatch any pull workflow" claim measured
  // false against the other ~20 — verified by reading this file's own WORKFLOWS keys and every
  // triggerSync(...) call site in src/ directly (not assumed). The 11 entries below close that
  // gap for every stream that is BOTH (a) a real, currently-scheduled automated pull and (b) not
  // QSRSoft-credential-login-scraper-paused (the opsCash/opsLabor/opsService/opsSalesMix/ebos/
  // dar/fob/inventorySummary/roster*/turnover/digitalApp/mcdelivery/shiftManager/qsrSalesQtrHour/
  // securityEvents streams deliberately get NO new entry here — same QSRSoft Operator Security
  // Notice compliance reasoning as every paused entry already in this file; re-enabling their
  // dispatch would just reproduce the exact "button still runs the prohibited scrape" bug fixed
  // in analytics.js/EOMDataRefreshButton.js). Inputs below are copied verbatim from each named
  // workflow's own `workflow_dispatch.inputs` block (read directly, not guessed) — keep both in
  // sync if either side's inputs change. NOT live-tested in this PR (no `supabase` CLI access in
  // the dispatch's sandbox) — requires `supabase functions deploy trigger-dar-sync` after merge,
  // same manual step CLAUDE.md documents for sage-chat.
  glimpse:    { file: 'qsrsoft-email-parse.yml', label: 'Daily Glimpse', inputs: { days: '3', debug: '0' } },
  cashSheet:  { file: 'qsrsoft-email-parse.yml', label: 'Cash Sheet', inputs: { days: '3', debug: '0' } },
  salesLedger:{ file: 'qsrsoft-email-parse.yml', label: 'Sales Ledger', inputs: { days: '3', debug: '0' } },
  lifelenzAttendance:  { file: 'lifelenz-attendance-pull.yml',        label: 'LifeLenz Attendance',          inputs: { window_days: '28', debug: '0' } },
  scheduleVariance:    { file: 'lifelenz-schedule-variance-pull.yml', label: 'LifeLenz Schedule Variance',   inputs: { window_days: '14', debug: '0' } },
  complianceAudit:     { file: 'lifelenz-compliance-audit-pull.yml',  label: 'LifeLenz Compliance Audit',    inputs: { window_days: '14', debug: '0' } },
  employeePerformance: { file: 'lifelenz-employee-performance-pull.yml', label: 'LifeLenz Employee Performance', inputs: { window_days: '14', debug: '0' } },
  hmeDt:      { file: 'hme-cloud-pull.yml', label: 'HME Cloud (DT timer)', inputs: { debug: '0' } },
  squadle:    { file: 'squadle-pull.yml',   label: 'Squadle (food safety checklist)', inputs: { debug: '0' } },
  qsrMcp:     { file: 'qsrsoft-mcp-pull.yml', label: 'QSRSoft MCP (Time Slice Summary)', inputs: { days_back: '4', debug: '0' } },
  forecastWeekCache: { file: 'forecast-week-precompute.yml', label: 'Forecast Week Cache', inputs: {} },
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // Verify caller has a valid Supabase session
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'Unauthorized' }, 401);

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SUPABASE_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
  const userResp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_KEY, Authorization: auth },
  });
  if (!userResp.ok) return json({ error: 'Unauthorized' }, 401);

  if (!GITHUB_PAT) return json({ error: 'GITHUB_PAT secret not configured' }, 503);

  // Parse the request body
  let body: Record<string, unknown> = {};
  try { body = (await req.json()) ?? {}; } catch { /* no body — defaults fine */ }

  const key = String(body.workflow ?? '');  // no default: the old default 'dar' was a QSRSoft login pull (removed 2026-12-17)
  const wf = WORKFLOWS[key];
  if (!wf) return json({ error: `Unknown workflow '${key}'` }, 400);
  if (QSRSOFT_LOGIN_PULL_FILES.has(wf.file)) return json({ error: 'QSRSoft login pulls are turned off (owner decision 2026-12-17)' }, 403);

  // Build inputs from the workflow's declared defaults, overriding only with
  // caller-supplied values for keys that workflow actually accepts (nested
  // `inputs` object, or top-level days_* kept for backward compatibility).
  const override = (body.inputs ?? {}) as Record<string, unknown>;
  const inputs: Record<string, string> = { ...wf.inputs };
  for (const k of Object.keys(wf.inputs)) {
    if (override[k] != null) inputs[k] = String(override[k]);
    else if (body[k] != null) inputs[k] = String(body[k]); // legacy top-level days_back/days_recent
  }

  const dispatch = await fetch(
    `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${wf.file}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${GITHUB_PAT}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main', inputs }),
    }
  );

  if (!dispatch.ok) {
    const msg = await dispatch.text();
    console.error('[trigger-dar-sync] GitHub dispatch failed:', dispatch.status, msg);
    return json({ error: `GitHub API error ${dispatch.status}` }, 502);
  }

  // 204 No Content is the success response from GitHub workflow dispatch
  return json({ status: 'dispatched', workflow: key, message: `${wf.label} sync started — data will refresh in ~10 minutes.` });
});
