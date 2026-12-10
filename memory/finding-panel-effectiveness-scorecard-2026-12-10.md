# Panel effectiveness scorecard — measurement + build (2026-12-10)

## Trigger

The Pass decision card from the 2026-12-04 strategic review (`memory/strategic-review-2026-12-04.md`)
named 4 stale items; the owner replied "Yes to all, order doesn't matter." Item 2 is the "Panel
effectiveness scorecard" — the owner's own 2026-07 vision-doc ask ("Score & polish every panel on
effectiveness... produce a scorecard + fixes") that was never started, 94+ panels, zero scored.

This dispatch's job, true to Marlowe's Night Audit remit: measure first, decide what
"effectiveness" should mean from real data, don't invent a rubric from vibes.

## What already existed (read before writing anything)

`app_panel_sessions` (`supabase/schema-app-panel-sessions.sql`) and its engine
`src/engine/panel-usage.js` shipped in v6.045, hours before this dispatch started — a separate,
parallel station's work (PR #2309). That engine already computes, per panel: session count,
active/idle/hidden seconds, bounce count (<5s visits), last-viewed/never-opened-in-30-days, per-
(user,panel) repeat-view cadence over a rolling 28-day window, and per-role view breakdown — all
already surfaced in `src/views/access-log.js`'s Panels/Bounces/Cadence/Roles tabs. The owner
explicitly declined, when that telemetry was first scoped, correlating usage with store
performance to imply causation (`memory/project-access-log.md`) — carried forward here unchanged.

So the open gap was specifically: nobody had turned those *separate* signals, plus
`panel-registry.js`'s own metadata (kind/section/route), into ONE classification per panel
answering the owner's own framing — "which panels are pulling their weight, which are dead
weight." That's what this dispatch built.

## Live measurement (done BEFORE writing the scorecard, per the "measure it" standing rule)

Credential: `SUPABASE_SERVICE_ROLE_KEY` (an `sb_secret_...` key), sent as both `apikey` and
`Authorization: Bearer`, against `$VITE_SUPABASE_URL/rest/v1/app_panel_sessions`.

| Query | Result |
|---|---|
| `app_panel_sessions?select=id`, `Prefer: count=exact`, `Range: 0-0` | `HTTP 206`, `content-range: */0`, body `[]` |
| `app_panel_sessions?select=*`, same headers | `HTTP 200`, `content-range: */0`, body `[]` |
| Calibration — `app_access_log?select=id`, same credential/recipe | `HTTP 206`, `content-range: 0-0/925` — **925 real rows**, same session/credential proves reads work |
| Calibration — `app_panel_sessions?select=totally_fake_col_xyz` | `HTTP 400`, `{"code":"42703", "message":"column ... does not exist"}` — a wrong column errors distinctly, not `*/0` |

**Conclusion: `app_panel_sessions` has exactly 0 rows in production as of 2026-12-10, measured
with a credential independently proven (on the same request pattern) to read real rows from a
sibling table.** This is not a broken probe, not a wrong credential, not a scan that times out —
it is the honest, current state of a table that went live (v6.045) literally hours before this
measurement. `app_access_log` (925 rows) has history going back to 2026-10-17 for its narrow
5-panel/login scope, but that's a different, older, narrower table and doesn't substitute for
the new per-session duration data `app_panel_sessions` is for.

## Decision: what "effectiveness" means here, and why it's built this way

Given zero real usage rows, there is nothing to score yet. The instruction this dispatch was
given anticipated exactly that outcome and explicitly sanctioned it: scope the engine/panel so
it's ready to populate, say plainly that's what was done, and don't render fabricated scores.
That's what shipped:

- **`src/engine/panel-effectiveness.js`** — pure functions, no React/DOM/network. Takes
  `panel-usage.js`'s `buildPanelSummary()` output (which already cross-joins the full live
  registry, so a zero-session panel is a real zero row, not silently absent) and classifies each
  panel into one of 4 named statuses:
  - `insufficient-data` — fewer than `MIN_SESSIONS_FOR_SCORE` (10, a first-cut floor, not a
    measured constant) lifetime sessions. **Every single panel reads this today**, because the
    real count is 0 for all of them. This is the correct output, not a bug.
  - `healthy` — enough sessions, no flagged signal.
  - `attention` — enough sessions, but bounce rate ≥ `HIGH_BOUNCE_RATE` (30%) and/or active-
    engagement ratio < `LOW_ACTIVE_RATIO` (25% of visible [active+idle, excluding hidden] time).
  - `dead-weight` — a promoted, LIVE surface (`kind:'nav'` or `'hub-tab'` — something actually
    shown and reachable, not a test-kitchen experiment or an internal-only panel) that hasn't
    been viewed in 30+ days despite having cleared the session floor at some point. This is the
    status that most directly answers the owner's own framing from the background brief ("which
    panels are dead weight") — deliberately narrower than "any stale panel," because a
    test-kitchen panel going unused isn't the same finding as a promoted sidebar item nobody
    opens.
  - Every status (except the trivially self-explanatory `healthy`) carries the concrete,
    measured reason string(s) that produced it (e.g. "not viewed recently despite 12 lifetime
    sessions", "40% of visits are bounces (<5s)") — never a bare label.
  - Deliberately **not** a single 0–100 numeric score. A fabricated composite number implies a
    precision this data can't support, especially this early, and the owner's own standing voice
    rule ("say the number AND the decision") is better served by a named status + the measured
    reason than by an opaque score nobody can audit.
  - Still excludes correlating with store performance — this file never reads a sales/labor/P&L
    row, same as `panel-usage.js`.

- **UI**: a 6th tab, "Effectiveness," added to the existing `AccessLogPanel`
  (`src/views/access-log.js`) rather than a new panel — same admin/owner-only RLS boundary, same
  already-loaded `sessions` state (no new fetch), and per the "check whether a helper/panel
  already exists before building a new one" standing rule, this is squarely the natural home
  ("is this panel pulling its weight") rather than a near-duplicate surface. The tab's own banner
  states the real measured state plainly: when every panel reads `insufficient-data` (today's
  real state), it says so in one sentence rather than rendering a table that looks scored.

- **Thresholds are named as first-cut judgment calls, not settled**, same documentation style as
  `panel-tracking.js`'s own `IDLE_THRESHOLD_MS`/`BOUNCE_THRESHOLD_MS` precedent (which this file
  reuses the bounce definition from — `isBounceRow`/`BOUNCE_THRESHOLD_MS`, not re-derived).
  `MIN_SESSIONS_FOR_SCORE=10`, `HIGH_BOUNCE_RATE=0.30`, `LOW_ACTIVE_RATIO=0.25` should be revisited
  once real volume exists to check whether they're too strict or too loose — explicitly flagged
  in the engine file's own header so a future session doesn't mistake these for measured
  constants.

## What was deliberately NOT built

- No numeric/weighted composite score — see above.
- No correlation with store sales/labor/performance data — explicitly declined by the owner for
  this same telemetry family already; not reintroduced under a different name.
- No backfill or synthetic data to make the scorecard "look populated" for this report. The
  honest answer is: not enough real data exists yet, and that's stated plainly in both this file
  and the shipped UI copy.
- The *other* half of the owner's original 2026-07 ask — subjective content/flow quality review
  ("rate clarity, accuracy surfacing, mobile, flow") — is a human/UX judgment call, not something
  derivable from session telemetry, and was explicitly named in the 2026-12-04 strategic review
  as "squarely Vera's remit (UI/UX)." Not attempted here; this dispatch only builds the
  usage-data-grounded half of "effectiveness" it was specifically asked to measure and ground.

## Verification

- `src/__tests__/panel-effectiveness.test.js` (6 tests) — pure classification logic against
  fixture arrays, including an explicit test asserting the real current all-zero production state
  (every panel reads `insufficient-data` with zero sessions) produces exactly that output.
- `src/__tests__/access-log-panel-sessions.test.js` — 2 new tests added to the existing file,
  mounting the REAL `AccessLogPanel` component (not the engine in isolation, per the "would this
  verification still pass if reverted" rule): one confirms the zero-session production state
  renders "not enough data" copy and no fabricated Healthy/Dead-weight labels; one confirms a
  panel that clears the session floor with clean signals renders "✅ Healthy".
- Full suite, build, and bundle-budget numbers: see this dispatch's PR description.
