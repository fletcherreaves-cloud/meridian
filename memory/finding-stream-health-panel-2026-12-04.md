# Stream Health panel — findings + what shipped (task #Wren-1, 2026-12-04)

Owner's ask (verbatim, relayed through the dispatch): a new tab, alongside or inside Data
Manager, showing for every stream Meridian pulls or accepts: what it is, its source, its pull
frequency, its *current measured* freshness, and — where an automated pull exists — a button
to refresh it on demand. "This puts it in front of me in a new way to manage, hopefully
better."

## What was verified vs. assumed

CLAUDE.md's Top Priorities section claims: **"In-app Sync buttons (Data Manager) dispatch any
pull workflow."** This was re-measured directly against the live code before building anything
new, per the standing "measure it, don't reason about it" rule — the dispatch explicitly asked
for this check.

**Verdict: the mechanism is real and works; "any" is false.**

- The mechanism: `src/lib/supabase.js`'s `triggerSync(workflow, inputs)` POSTs to the
  `trigger-dar-sync` Supabase Edge Function (`supabase/functions/trigger-dar-sync/index.ts`),
  which checks the caller's Supabase session and then calls GitHub's
  `actions/workflows/{file}/dispatches` API with that workflow's declared inputs. This is a
  genuine `workflow_dispatch` — confirmed by reading the Edge Function source directly, not
  inferred from the name.
- Before this PR, that Edge Function's `WORKFLOWS` allowlist had exactly **9** keys: `dar`,
  `ebos`, `fob`, `lifelenz_dar`, `ops`, `lifelenz`, `onhand`, `variance`, `secevents`. Every
  `triggerSync(...)` call site in `src/` was grepped directly to confirm which of those 9
  actually have a button anywhere in the app (Data Manager's "↻ Sync" row, the EOM Dashboard's
  On-Hand/Variance buttons, `EOMDataRefreshButton.js`).
- `src/engine/stream-freshness.js`'s `STREAMS` array — the real, current list of tracked
  streams — has **31** entries. So **22 of 31** streams had no on-demand dispatch path of any
  kind before this PR, including real, currently-scheduled, non-paused pulls like LifeLenz's
  three Data Explorer reports (Attendance/Schedule Variance/Compliance Audit/Employee
  Performance — 4, not 3; corrected while writing this), HME Cloud, Squadle, QSRSoft MCP, and
  the three emailed QSRSoft reports (Daily Glimpse/Cash Sheet/Sales Ledger).
- Of the 9 that DID have a button, 4 (`dar`/`ebos`/`fob`/`secevents`) are deliberately
  **disabled client-side** — `analytics.js`'s `DISABLED_SYNC_MSG` and
  `EOMDataRefreshButton.js` — because the underlying workflow is a QSRSoft credential-login
  scraper, schedule-paused since 2026-11-16 for the Operator Security Notice, with no compliant
  replacement. `onhand`/`variance` are the interesting middle case: `STREAMS` marks them
  `paused:true` (the scraper's own *schedule* is paused) but their `trigger-dar-sync` entries
  were already repointed to `qsrsoft-email-parse.yml` — a compliant re-parse of
  human-exported CSVs already sitting in Storage — so their buttons are genuinely live. This
  matters for the new panel: `paused` in `STREAMS` does **not** mean "no button," it means "the
  scheduled QSRSoft scrape is off" — those are different facts and the panel has to show both
  correctly rather than collapsing them.

Also checked, because CLAUDE.md asks for it explicitly: every stream this PR adds a dispatch
button for is already in `sync-failure-watch.yml`'s watched-workflows list (confirmed by
reading that file directly) — nothing here is a "new automated pull" requiring the standing
5-item checklist; it only adds an on-demand trigger to pulls that already exist and are already
watched.

## What shipped

1. **`src/engine/stream-freshness.js`** — added `vendor` (short source tag) and `what` (plain
   one-line description) to all 31 `STREAMS` entries. Deliberately did NOT touch
   `analytics.js`'s own `SRC_INFO` map (a different, overlapping, dsField-keyed description
   table for Data Manager's own rows) — that's a larger unification than this dispatch, and
   `SRC_INFO` covers a few manual-only streams (`laborRows`/`ctrlRows`/`opsRows`) that
   `STREAMS` intentionally excludes (manual uploads are excluded from the auto-freshness check
   by design, per CLAUDE.md's `#362` rule — a stale manual upload must never read as healthy).

2. **`src/views/stream-health.js`** (new) — `StreamHealthPanel`. Groups `STREAMS` by
   `GROUPS` (sales/scheduling/service/controls/foodcost/people), one row per stream:
   severity dot + label (via the REAL `streamFreshness()`/`severityColor()`, not a
   reimplementation), vendor + plain description + cadence + measured age, and a "↻ Refresh"
   button wherever `DISPATCH_WF` names a real Edge Function key. A paused stream with no
   dispatch path at all shows "⏸ no refresh" with its real `pausedReason` as a tooltip instead
   of a dead button.

3. **`supabase/functions/trigger-dar-sync/index.ts`** — added 11 new `WORKFLOWS` entries for
   streams that are real, currently-scheduled, and NOT QSRSoft-scrape-paused: `glimpse`,
   `cashSheet`, `salesLedger` (all → `qsrsoft-email-parse.yml`, same workflow `onhand`/
   `variance` already dispatch, just re-parsing the other two report types in that bucket),
   `lifelenzAttendance`, `scheduleVariance`, `complianceAudit`, `employeePerformance` (the four
   LifeLenz pulls), `hmeDt`, `squadle`, `qsrMcp`, and `forecastWeekCache`. Every input set was
   copied from that workflow's own `workflow_dispatch.inputs` block, read directly — not
   guessed. **⚠️ NOT deployed from this session** — no `supabase` CLI access in the sandbox.
   Needs `supabase functions deploy trigger-dar-sync` after merge, the same manual step
   CLAUDE.md documents for `sage-chat`. Until deployed, the 11 new buttons will dispatch and
   get back an "Unknown workflow" error from the LIVE function (which still has the old
   allowlist) — cosmetic until the deploy happens, not a landmine (nothing auto-retries or
   silently "succeeds").

4. **`src/app/panel-registry.js`** — new entry `stream-health` (label "Stream Health", icon
   📡, `perm:'data.upload'` — same gate as Data Manager, `kind:'nav'` from day one since this
   is a finished tool built to the owner's own explicit spec, not an experiment,
   `section:'admin'`, `route:true`). Wired in `src/app/App.js` (lazyPanel import,
   `onOpenModal`/`goRoute` branch, `routePanel===` render branch wrapped in `RoutePanelShell`
   at the call site — same shape as the `access-log`/`security` panels). No `shell.js` edit
   needed: the v2 sidebar renders `kind:'nav'` panels generically from `panelsForSection()`.

5. **Deliberately NOT store-scoped / no `LocationSelector`** — `streamFreshness()` itself
   reports one district-wide verdict per stream (latest date across every store's rows); a
   per-store breakdown would be a different, larger feature (closer to Data Manager's own
   per-stream coverage tiles) and isn't what "is the pull healthy" needs.

## What was deliberately deferred, and why

- **Live auto-refresh-after-dispatch polling** — Data Manager's own sync buttons poll the
  target table's `updated_at` every 45s for up to 15 minutes and then reload `ds` in place
  (`App.js`'s `onStreamSynced` + `STREAM_RELOADERS`, scoped today to `lifelenz`/`fob`/`dar`/
  `ebos`). Wiring that same live-reload UX for the 11 newly-dispatchable streams would mean
  adding 11 new reloader entries and merge logic to `App.js` — real scope, and a different kind
  of change (touching the already-large startup-loader merge logic) than this panel's own job.
  The new panel's buttons dispatch and show the server's "started" confirmation only; the data
  itself lands on the normal next load/session refresh. Flagged as a good, scoped follow-on, not
  silently dropped.
- **Unifying `STREAMS`' new `vendor`/`what` fields with `analytics.js`'s separate `SRC_INFO`
  map** — both now describe overlapping ground with slightly different shapes and coverage
  (`SRC_INFO` also covers manual-only streams `STREAMS` excludes on purpose). Left as two
  tables rather than force a merge inside this dispatch's blast radius.
- **A cross-link from Data Manager into Stream Health (or vice versa)** — the owner said
  "alongside (or inside)"; this shipped as a true sibling nav entry (discoverable from the Admin
  section same as Data Manager itself) rather than also editing Data Manager's own 2000+-line
  component to add a pointer. Easy, low-risk follow-on if wanted.
