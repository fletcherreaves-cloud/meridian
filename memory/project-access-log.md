# Access Log (app_access_log) — v5.577, 2026-10-17

**Where it lives (2026-12-29, owner request): the Admin section, `kind:'nav'`.** It was in Test
Kitchen, which hides per browser, so the owner could not find it. Who can open it is unchanged
(`security.auditLog`, admin/owner only). The owner's own rows are hidden until "Real users only" is
switched off, because that account is marked as developer.

## Trigger

Owner: "Should we incorporate any usage logs/reports for auditing and so forth" — an open,
exploratory question, not a scoped ask. Researched the codebase first (not speculation) before
answering: what already exists, what's genuinely missing. Owner then gave explicit latitude to
scope and build it: "Whatever you feel is best for now. We can always pivot later."

## What research found (before building anything)

- **Several proven, append-only, data-CHANGE audit tables already exist**: `org_assignment_audit`
  (supervisor/GM reassignments), `lifelenz_punch_edits` (who edited a time punch), and
  `identity_reveal_log` (every token→real-name reveal). Same shape every time: tenant-isolation
  policy + a RESTRICTIVE role-gate policy + no update/delete policy at all.
- **Zero general application-usage logging anywhere** — no login tracking, no panel-open
  tracking, nothing. `user_settings` is upsert-only (overwritten each save, no history).
- Supabase's own `auth.audit_log_entries` exists and captures logins for free, but this app
  never reads or surfaces it.
- SAGE's ad-hoc chat has no durable, queryable record of what was asked/answered — only
  scheduled/saved prompts (`sage_prompt_runs`) get real DB history.

## Scope decision

Deliberately NOT blanket usage telemetry (tracking every panel open across the whole app) —
low value for a 1-2-operator tool, high effort, and a real scope-creep risk the owner's own
"whatever's best, pivot later" framing explicitly invited avoiding. Scoped to two event types:

1. **`login`** — a real credential-based sign-in. `AuthGate.js`'s `onAuthStateChange` callback
   fires `'SIGNED_IN'` only on an actual credential check — NOT on `'INITIAL_SESSION'` (an
   already-persisted session restored on page load/refresh) or `'TOKEN_REFRESHED'` (a silent
   background renewal). Logging those would make every page refresh look like a fresh login.
2. **`panel_view`** — a view of either of the app's two existing Owner/Admin/DO-only panels:
   Pay Rate History (`src/views/pay-rate-history.js`) and Security (`src/views/security-panel.js`,
   logged only once `permState` resolves to `'allowed'`, never on a denied attempt). Not
   instrumented on every panel — pivot to more panels later if a real need shows up.

## Extension 1 (same day, owner: "other panels sound like a good plan")

Grepped `panel-registry.js`/`permissions.js` for every panel gated behind a permission key
narrower than the broadly-granted `analytics.*` tier (the same test Pay Rate History/Security
were picked by) and found three more real, narrowly-gated panels, none of them blanket
telemetry:

- **`admin-panel`** (`AdminPanel`, `src/views/admin.js`) — full user/role management, gated
  `users.manage.all`: **admin/owner only**, the single tightest permission in the whole system
  (tighter even than `payroll.view`/`security.auditLog`). The clearest match to the original
  rationale.
- **`settings`** (`Settings`, `src/views/management.js`) — app config, gated `settings.view`:
  VP/DO/Admin/Owner (false for Supervisor/OM/Manager/GM/SM-AM-DM).
- **`panel-manager`** (`PanelManagerPanel`, `src/app/App.js` — defined inline, not a separate
  view file) — nav/registry control, same `settings.view` gate as Settings.

Deliberately did NOT add Performance Reviews (`reviews.view` is broadly granted to almost every
role — doesn't fit the "restricted tier" test) or Data Manager (`data.upload`, also broad).
Checked for a dedicated roster/PII viewer (CLAUDE.md's `employeeRoster` PII fields) — none
exists in the UI; that data never reaches a panel, so there's nothing to instrument there.

No schema change needed — `app_access_log.panel_id` is free text with no `check` constraint, so
the three new `panel_id` values need only the app-side change + `access-log.js`'s `PANEL_LABELS`
map, not a new migration. All three panels only ever mount after their own `perm(...)` gate in
`App.js` has already passed, so (like Pay Rate History, unlike Security) no internal
`permState` resolution dance was needed — a plain mount-effect suffices.

## What shipped

- `supabase/schema-app-access-log.sql` — `app_access_log` table. Columns: `actor_id`,
  `event_type` (`'login'|'panel_view'`), `panel_id` (null for login), `created_at`. RLS: tenant
  isolation (permissive) + self-insert-only (`actor_id = auth.uid()`) + admin/owner-only read
  (RESTRICTIVE `get_my_role() in ('admin','owner')`) + no update/delete policy at all.
  **Deliberately tighter than `employee_pay_rate_changes`'s `('admin','owner','do')` precedent**
  — this log is oversight OF a DO's own logins/panel views too, not something a DO reviews for
  others, so DO is excluded from read access.
- `src/lib/supabase.js`'s `logAppAccess(eventType, panelId)` / `loadAppAccessLog(limit)` —
  same best-effort, never-block-the-UI pattern as `logOrgAssignmentChange`.
- New permission key `security.auditLog` (`src/engine/permissions.js`) — `true` only for
  `admin`/`owner` (via `ALL_PERMISSION_KEYS` auto-grant), explicitly `false` everywhere else
  including `do`.
- New viewer panel `src/views/access-log.js` (`AccessLogPanel`) — plain chronological table
  (who/event/panel/when), resolving actor names/roles via a `profiles` query. Deliberately NOT
  built on `ReportShell` — this content has no real store/date-range scope to filter on (it's
  "who accessed what, across the whole tenant"), so the location-selector/date-range machinery
  doesn't fit. `panel-registry.js` entry: `kind:'test-kitchen'` (new, unproven, needs a manual
  SQL migration run — same status `employee_pay_rate_changes` had at ship time), real eventual
  `section:'admin'` given from day one per the kind-vs-section convention, `route:true`.

## Manual action — DONE

`supabase/schema-app-access-log.sql` was run in the Supabase SQL editor the same day (owner
confirmed). `app_access_log` is live; the three new `panel_id` values above need no further SQL.

## Verification

25 new tests from the original cut (see git history for the exact names), plus 3 more for this
extension: `admin-panel-access-log.test.js`, `settings-panel-access-log.test.js`, and one added
INTO the existing `dispatch-panel-manager-core-section-2026-09-18.test.js` (not a third new
file) — each mounts the REAL panel component (not a stand-in) and asserts the exact
`logAppAccess('panel_view', '<id>')` call on mount, same pattern as
`pay-rate-history-panel.test.js`'s own logging test.

**PanelManagerPanel's test deliberately did NOT get its own new test file.** `PanelManagerPanel`
is defined inline in `src/app/App.js` (not a separate view module), so any test exercising it has
to import that whole file. A first attempt added a dedicated
`panel-manager-access-log.test.js` alongside the pre-existing
`dispatch-panel-manager-core-section-2026-09-18.test.js` (which already imports the same
component from the same place) — under the full suite, Vitest's per-file module isolation meant
App.js's module graph loaded a SECOND time, and a stray dynamic import
(`at-a-glance.js`→`count-cycle.js`→`weekly-cadence.js`, unrelated to Panel Manager itself)
resolved after that second file's environment had already torn down
(`EnvironmentTeardownError`, surfaced only under the full-suite run, not in isolation). Fixed by
adding the logging assertion into the one existing test file instead of a second one.

Full suite run alongside this work also surfaced 3 unrelated, pre-existing failures
(`item-velocity-panel.test.js`, `labor-opportunity-cost-panel.test.js`,
`weather-impact-panel.test.js`) caused by the sandbox's wall-clock date rolling from 2026-10-16 to
2026-10-17 mid-session: each test's `D(d) = new Date(Date.now() - d*86400000)` fixture dates are
relative to real "now", but so is ReportShell's own default date-range
(`resolveDatePreset`→`lastClosedBusinessDay(today)`, `src/components/PanelControls.js`/
`src/utils/date.js`) — a day-boundary rollover shifts which fixture days fall inside the real
default range out from under a test written against a specific prior "now". Fixed by pinning
`Date.now()` with `vi.useFakeTimers()`/`vi.setSystemTime()` in each date-dependent test (the same
established pattern already used in 10 other files in this suite), not by touching
ReportShell/resolveDatePreset themselves — those were never the bug.

## Extension 2 (live, 2026-12-10) — panel-view DURATION + active/idle, broadened to every route panel

Owner, verbatim, looking at this same panel: "can we add what panels are viewed and how much time
spent on them and if possible how much active time vs idle time." A direct, live ask, not a
backlog item — explicit authorization to broaden past the original narrow scope, per this file's
own Extension 1 framing ("pivot later if a real need shows up").

### Why a new table, not a widened `app_access_log`

`app_access_log` is a narrow, tamper-evident, point-in-time AUDIT event log — `event_type` is a
2-value CHECK constraint, no update/delete policy at all, by design. A session row has a
fundamentally different shape: it has a START and an END that legitimately need to be written,
then EXTENDED while the panel stays open (the periodic-flush design below). Forcing that into
`app_access_log` would mean either breaking its append-only guarantee or shoehorning duration
into a model that was never built to carry it. New table: `app_panel_sessions`
(`supabase/schema-app-panel-sessions.sql`). `app_access_log` itself is completely unchanged.

### Idle threshold and the active/idle/hidden model

No existing idle-detection pattern was found anywhere in this app (grepped mousemove/inactivity/
auto-logout/session-timeout/visibilitychange across `src/` before writing anything — the only
timeout-shaped mechanisms in the repo, AuthGate's `force_relogin_at`/`timeoff_only` session-
security gates, answer "should this session require a fresh sign-in," a different question
entirely). So this is a new, first-of-its-kind pattern, documented here rather than assumed to
exist. **IDLE_THRESHOLD_MS = 60s** (`src/lib/panel-tracking.js`) — the conventional default for
this class of engagement measurement, long enough that reading a dense power-user panel without
touching the mouse for a beat doesn't misclassify as idle, short enough that "opened it and
walked away" reads as mostly idle. **Three mutually-exclusive buckets per session, summing to
elapsed wall-clock time:** `active_seconds` (real input within the threshold), `idle_seconds`
(visible, no recent input), `hidden_seconds` (`document.hidden` was true). Hidden time is tracked
SEPARATELY, never folded into either active or idle — a backgrounded tab says nothing about
engagement either way, so counting it as either would misstate it; it gets its own column so a
reader of the data decides what it means for their question.

### Write path

One write per mousemove would violate CLAUDE.md's "keep write volume genuinely low" rule. Chosen
shape: accumulate locally in a ref for the life of the mount, write ONE row on close with final
totals, AND flush the same row (upsert by a stable client-generated uuid) every
**FLUSH_INTERVAL_MS = 90s** while the panel stays open — so a crashed tab or an abandoned/
forgotten-open panel loses at most one interval instead of the whole session. Local engagement
classification ticks far more often than that (every real activity event, throttled to ~1/s, plus
a 15s no-network heartbeat) so the active/idle split stays fine-grained between network flushes —
only the WRITE is throttled to 90s, not the classification.

### Instrumentation scope — what's covered and what's deliberately not

**One `useEffect` in `App.js`, keyed on `routePanel`** (the single state variable every
route:true panel already funnels through — 98 of 148 registry ids, `panel-registry.js`)
instruments ALL of them generically, with zero per-view-file edits, today and for any future
route:true panel. This is the only way broadening to "every panel" was tractable in one pass —
editing ~98 individual view files was never going to happen in one session.

The 3 modal-driven (non-route:true) panels that were ALREADY instrumented for `app_access_log`
(Settings/`management.js`, Admin Panel/`admin.js`, Panel Manager/inline in `App.js`) each get an
explicit `usePanelViewSession(panelId)` call alongside their existing `logAppAccess` mount effect
— same precedent, now carrying duration too. Pay Rate History and Security were also on that
original list but are BOTH `route:true`, so they're already covered by the generic hook; no
separate wiring needed for them.

**Deliberately NOT tracked, with reasons:**
- **The top-level view screens** (`command`/`district`/`org`/`patch`/`store`) — these are an
  always-on canvas underneath whatever panel is open, not something a user opens/closes the way a
  panel is. Treating "At-A-Glance left open all morning" as a tracked panel-view session would
  conflate idle-dashboard-left-open with real panel engagement and dominate the data with noise.
- **The remaining ~25 legacy `showX`-boolean-driven modal panels** that were never previously
  instrumented at all (dialedin/pvsa/model-assign/forms-reviews/forecast-audit/revintel/compare/
  district-lens/opportunity-dollars/priority-brief/data-manager/aiscan/why-engine/about/targets/
  workflow/troubleshoot/kb/email-digests/…). App.js has no single state variable for "which modal
  is open" the way `routePanel` is for route panels — each is its own independent `showX` boolean
  — so covering these needs one `usePanelViewSession` call added per file, the same mechanical
  edit repeated ~25 times. Named explicitly here as a bounded, well-scoped follow-up (a spawned
  task), not silently dropped.

### Same-session scope addition (owner-approved, live) — never-opened / bounces / cadence / roles / action-taken

All five read from the SAME `app_panel_sessions` rows already being written — no second schema,
no second instrumentation pass. Pure aggregation functions in `src/engine/panel-usage.js`:

- **`buildPanelSummary`** — cross-joins EVERY live registry id (not just ids with sessions) so a
  never-opened panel shows up as an honest zero row. `neverOpenedRecently` flags a panel with zero
  sessions ever, or none in the last 30 days.
- **`buildBounceReport`** — sessions under **`BOUNCE_THRESHOLD_MS` = 5s**, a deliberately separate
  signal from low average time (a panel can have a fine median visit and still have a bounce
  problem). 5s chosen as below the time it takes to register any real content, above the time a
  genuinely fast-but-real glance takes.
- **`buildUserPanelCadence`** — per (user, panel), distinct CALENDAR days viewed in a rolling
  28-day window. This is a named approximation of "business days" (the owner's own framing,
  "18 of the last 20 business days") — a true business-day count needs a holiday/weekend-aware
  calendar this function doesn't have, so it reports calendar days and says so in the UI rather
  than silently passing one off for the other.
- **`buildRoleBreakdown`** — per panel, view counts by the viewer's role, resolved via the same
  `profiles` lookup Access Log's Timeline tab already does for actor identity — not a second way
  of answering "who is this."
- **`buildActionTakenSummary`** — `action_taken` is `null` (not `false`) for every panel never
  wired to call `markAction()`; a real `true`/`false` only exists for the small, named set that
  IS wired: Admin Panel's Owners-tab grant/revoke ownership, and Panel Manager's per-panel
  visibility toggle. Settings was deliberately left out — it has dozens of independent
  save-as-you-go toggles, no single primary CTA an "did they act" signal could honestly attach to.

**Explicitly declined by the owner and NOT built:** correlating usage with store performance
metrics — too easy to draw a wrong causal conclusion from at this stage.

**Lower priority, not pursued this pass:** day-of-week/time-of-day usage patterns — would fall out
naturally from `started_at` if someone wants it later, but no extra instrumentation was added
chasing it now.

### Schema + RLS — run live, verified by direct read-back

`supabase/schema-app-panel-sessions.sql`, applied via the Supabase Management API in this live
session (CLAUDE.md's standing schema/DDL authorization) and verified two ways, not just "the SQL
didn't error": (1) `information_schema.columns` read back all 11 columns with their real types/
defaults; (2) `pg_policy` read back all 4 policies with their real `USING`/`WITH CHECK`
expressions (`app_panel_sessions: tenant` permissive, `: self insert` / `: self update` /
`: role` all restrictive, `: role` reading `get_my_role() in ('admin','owner')` — the same
narrower-than-`payroll.view` reasoning as `app_access_log`'s own read policy). The one deliberate
departure from `app_access_log`'s "no update policy at all" stance: a narrow self-update policy
(`actor_id = auth.uid()` on both `USING` and `WITH CHECK`), justified by the periodic-flush write
pattern above — a session's end time and running totals legitimately need to be written and then
extended while the panel stays open, which an insert-only table can't represent without either a
new row per flush (defeats the low-write-volume goal) or losing append-only semantics somewhere.
Still only ever touches the caller's OWN rows, same trust level as `app_access_log`'s self-insert.

### UI

`src/views/access-log.js` gained 4 tabs alongside the existing Timeline: **Panels**, **Bounces**,
**Cadence**, **Roles** — same admin/owner-only RLS boundary as before, no new access surface, same
dense/sortable-table style as the rest of this app's admin panels (CLAUDE.md UI Conventions).

### Verification

38 new tests, 3 new files: `panel-tracking.test.js` (19 — the pure accumulator with plain
millisecond timestamps, plus the React hook with fake timers: mount/unmount flush, periodic
flush reusing one session id, panelId-switch flushing the old session, `markAction` semantics, a
swallowed write failure), `panel-usage.test.js` (13 — every aggregation function against plain
fixture arrays), `access-log-panel-sessions.test.js` (6 — the REAL `AccessLogPanel` component's 4
new tabs against real-shaped rows, not the engine in isolation, per this repo's "would this still
pass if reverted" standing rule). Pre-existing `access-log-panel.test.js` updated for the new
`loadAppPanelSessions` call (empty-array mock, Timeline-tab assertions unaffected).

Live DDL verification detail (exact queries/results) and the full file list are in the PR this
shipped in — see the PR description for the Management API read-backs.
