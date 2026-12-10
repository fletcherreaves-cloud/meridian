---
description: "The standing, scheduled cross-stream reconciliation job (owner-requested live in session, 2026-12-10) — turns the one-off per-field reconciliation audits this repo has done by hand (dispatch #165, CLAUDE.md's LifeLenz-vs-QSRSoft sales measurement) into a weekly GitHub Actions job. Covers which 4 stream pairs, the baseline-diff/escalation mechanism (state lives in a GitHub issue body, not a new Supabase table), the cadence + exact Supabase read cost, and what was deliberately left for a future pass."
---

# Standing stream reconciliation job (2026-12-10)

## Why

The owner liked a suggestion made live in this session: the per-field cross-stream
reconciliation this repo has done by hand before — most notably
`memory/audit-emailed-stream-redundancy-2026-08-27.md` (dispatch #165), which measured
`daily_glimpse_daily`/`sales_ledger_daily`/`cash_sheet_daily` against their
`qsrsoft-ops-pull.mjs` API-pulled siblings field by field (channel-mix/promo fields: 97-100%
match; cash O/S and refund fields: 44-79% match, flagged as a real open question), and
CLAUDE.md's LifeLenz-`net_sales`-vs-QSRSoft-`product_sales` measurement (-0.04% aggregate,
28 stores, 1 day) — should be a **standing, scheduled** job instead of something that only
happens when someone remembers to check by hand.

## What this is NOT

- Not `scheduled-pull-watchdog.mjs`. That job asks "is this one stream as fresh as it should
  be by now." This job asks "do two streams that are both supposed to describe the same real
  number actually agree, and has that agreement moved from what it used to be." Freshness and
  agreement are independent questions — a stream can be perfectly fresh and still disagree with
  its sibling on the actual values, which is exactly what dispatch #165 found for cash-handling
  fields.
- Not an auto-fix. It never changes a metric's source, a `metric-source.js` chain, or any
  Supabase row. If a measurement surfaces something that looks like a real code gap (the
  `dtMixPct`-style "this chain has zero fallback at all" bug dispatch #165 found and fixed in
  the same PR), this job only reports it in the tracking issue — fixing it is separate,
  Tier-B-or-higher work per CLAUDE.md's sweep-dimensions framework, deliberately not bundled
  into this PR.

## Stream pairs covered (4 — explicitly bounded, not every pair in the app)

| Pair key | Emailed/LifeLenz side | API side | Fields reconciled |
|---|---|---|---|
| `glimpseVsOpsCash` | `daily_glimpse_daily` | `qsr_cash_sheet` (`metrics` JSONB) | Promo $, POS Over $, Cash Over/Short $ |
| `cashSheetDailyVsOpsCash` | `cash_sheet_daily` | `qsr_cash_sheet` | Cash Over/Short $, POS Over $, Cash Refunds $ |
| `salesLedgerVsOpsSalesMix` | `sales_ledger_daily` | `qsr_sales_mix` (`metrics` JSONB) | DT/Breakfast/Kiosk/MOP/Delivery/Eat-In/All-Net sales $ |
| `lifelenzDarVsQsrDar` | `lifelenz_dar` (hourly, summed to daily) | `qsr_daily_activity_rollup` | Net Sales (LifeLenz) vs Product Sales (QSRSoft DAR) |

The exact field list for each pair is lifted directly from dispatch #165's own measured
fields (not invented) — see `scripts/lib/reconciliation-pairs.mjs`'s header for the full
reasoning and the exact column names (`qsr_cash_sheet`/`qsr_sales_mix` store their fields
inside a `metrics` JSONB column, confirmed by reading `scripts/qsrsoft-ops-pull.mjs`'s
`ENDPOINTS`/`mapCols`, not the flat-column shape `src/lib/supabase.js`'s loaders present
after their own `...r.metrics` spread — a direct-Supabase-query script like this one has to
read the JSONB itself).

**Deliberately NOT covered this pass** (named so a future pass doesn't have to rediscover the
boundary):
- `qsr_service_stats`' `oepe`/`kvst`/`park` — these are computed client-side from several raw
  columns (`src/lib/supabase.js`'s `loadOpsServiceStats`), not stored as flat fields.
  Reconciling them here would mean re-implementing that derive a second place for it to drift
  from the real one. Dispatch #165 itself never measured these per-field either (it only cited
  a pre-existing comment claiming r=0.9958), so there's no real precedent to automate yet.
- The Labor Analysis / Labor Exceptions emailed tables (shipped 2026-11-16) — no audited API
  sibling exists for these yet to reconcile against.
- On-Hand / Variance / Inventory Summary — no emailed counterpart exists at all for these, so
  there's nothing to reconcile them AGAINST; not a reconciliation case, just a single source.
- Any pair not already measured by hand at least once. This job automates repeating a known
  measurement on a schedule; it does not go looking for brand-new pairs to compare.

## ⚠️ The QSRSoft compliance pause matters for reading this job's output

As of 2026-11-16 (`memory/finding-qsrsoft-security-notice-2026-11-16.md`), the API-pulled side
of every pair above except `lifelenzDarVsQsrDar`'s own `dar` sibling is **paused for
compliance** (`qsrsoft-ops-pull.yml`'s `schedule:` trigger was removed; `qsr_cash_sheet`,
`qsr_sales_mix`, and `qsr_daily_activity_rollup` itself are all fed by paused pulls). That
finding's own Phase-1 note also measured that `qsr_daily_activity_rollup` was NOT stale as of
2026-11-17 despite the pause, likely because the in-app Manual Pull Triggers (task #168) keep
it current by hand — so "paused" does not mean "guaranteed frozen," but it does mean these
tables could stop advancing at any point with no warning specific to this job.

This is exactly why `MIN_OVERLAP_ROWS` (20, in `scripts/lib/stream-reconciliation.mjs`) exists:
if a paused API table's rows fall outside the lookback window, the pair reports
`insufficient-data` instead of a misleading "match rate collapsed to 0%." A transition between
`insufficient-data` and `ok` (either direction) is itself flagged once via the escalation
comment — informative (e.g. "the pause lifted and reconciliation resumed, here's the first
real number"), not spammed on every subsequent run once the new status is the stored baseline.

## How the measurement works (`scripts/lib/stream-reconciliation.mjs`)

1. **Join by `(loc, date)`.** Rows present on only one side are dropped, not counted as a
   mismatch — there's nothing to reconcile them against.
2. **Per-field match rate**, not just row counts — this is the actual value dispatch #165 added
   over a naive "do the tables have the same number of rows" check. A field counts as matched
   when `|a-b| <= max(tolerance.abs, tolerance.pct * max(|a|,|b|,1))`. Dollar fields default to
   2 cents absolute / 0.1% relative (mirrors the audit's own "matched exactly, to the cent"
   standard); the one ratio field (`lifelenzDarVsQsrDar`) uses a looser $5/0.5% tolerance,
   reasoned from the audit's own measured per-store spread (-0.00% to +0.14%).
3. **A pair needs 20+ overlapping (loc,date) rows** before its match rates are trusted at all
   — below that, `status: 'insufficient-data'`, no drift comparison attempted.
4. **Baseline diff**: a field is "worth a human's attention" when it moved >=10 percentage
   points from its last stored baseline, OR crossed a match-quality band (poor <50% / partial
   50-80% / good 80-95% / exact >=95% — breakpoints chosen to mirror dispatch #165's own prose
   categories). Both thresholds are **reasoned defaults, not live-measured** (same posture
   `scheduled-pull-watchdog.mjs`'s own `GRACE_HOURS` comment takes) — recalibrate once this job
   has accumulated real weekly measurements to compare against, the same way the swing alarm's
   -10% and the count-completeness 75% were eventually grounded in measured distributions
   instead of a first guess.

## Baseline persistence & escalation (no new Supabase table, no repo commit)

State lives in **one GitHub issue per pair**, labeled `stream-reconciliation-baseline`:
- The issue's body is fully rewritten every run: a human-readable per-field match-rate table,
  plus the current measurement embedded as JSON inside an `<!-- RECONCILE_BASELINE ... -->`
  HTML comment (hidden from the rendered view, parsed back out verbatim next run). This is the
  same "state lives where the escalation already lives" idiom `scheduled-pull-watchdog.mjs`
  uses for its own retrigger-throttle issues, extended to carry a small JSON payload instead of
  just "is there an open issue."
- A **comment** is posted on that same issue only when `diffPairAgainstBaseline()` finds
  something flagged (a field moved meaningfully, or the pair's overlap status changed) — never
  on a stable re-run, so a reconciliation that's been "yes, still ~75%, still known, still not
  acted on" for months doesn't generate a new notification every week.
- The issue itself is never auto-closed (it's a persistent baseline record, not an incident) —
  a human closing it by hand gets silently reopened on the next run that needs to write to it.

This deliberately differs from `scheduled-pull-watchdog.mjs`'s issue lifecycle (open-on-
incident, close-on-recovery, at-most-one-retrigger-per-incident) because the two jobs' jobs are
different: the watchdog's issue IS the incident; this job's issue is a running baseline that
happens to also carry escalation comments. The two scripts' small GitHub-REST helpers are
intentionally NOT shared (duplicated, ~15 lines) to keep that lifecycle difference from
becoming an implicit coupling between two otherwise-unrelated scripts.

## Cadence & cost — weekly, not daily (with the actual numbers)

**Weekly** (`cron: '0 9 * * 0'`, Sundays 09:00 UTC = 3am CT), `workflow_dispatch` for a manual
run. Chosen because a field-level reconciliation rate between two already-live pull pipelines
is a property of the two pipelines' own correctness, not of fast-changing store data — it
moves slowly if at all week to week. Running it daily would be **7x the read cost for
essentially the same signal**, which is exactly the cost-discipline posture CLAUDE.md already
applies elsewhere (the pull watchdog itself was "dialed back from every 30 min to every
2h... owner request, containing Supabase usage while on a tight budget").

**Exact incremental Supabase read cost, one run:**
- Daily-grain pairs (3): `daily_glimpse_daily`, `cash_sheet_daily`, `sales_ledger_daily`,
  `qsr_cash_sheet`, `qsr_sales_mix` — 5 distinct tables, each queried once for a **35-day**
  window across ~27 stores → up to ~945 rows per table, **narrow `select=` lists** (3-9 named
  columns, or `loc,dt,metrics` for the two JSONB tables — never `select=*`). ≈4,725 rows total.
- The hourly-grain pair: `lifelenz_dar` queried for a **14-day** window (not 35 — an hourly
  table is ~24x the rows of a daily one at the same lookback, so its window is shortened to
  keep the read bounded) → ~27 stores × 14 days × 24 hours ≈ 9,072 rows, but only 3 narrow
  columns (`loc,dt,net_sales`) each. `qsr_daily_activity_rollup`'s own 14-day window on the
  other side of that same pair ≈ 378 rows (`loc,dt,product_sales`).
- **Total ≈ 14,175 rows read, once a week**, all via narrow per-column selects, no `select=*`
  anywhere. Amortized to a daily-equivalent rate, that's ≈2,025 rows/day — well under the
  pull watchdog's own ~21 LIMIT-1 freshness probes running every 2 hours (≈252 queries/day) in
  query-count terms, and a small, bounded batch rather than an open-ended one in row terms.
- Plus a handful of GitHub REST calls per pair (label check, issue lookup, one body update,
  zero-or-one comment) — negligible, same mechanism every other scheduled script in this repo
  already uses.

## Files

- `scripts/lib/stream-reconciliation.mjs` — pure match-rate/baseline-diff math (no I/O),
  directly unit-tested.
- `scripts/lib/reconciliation-pairs.mjs` — the 4 pairs' exact table/column wiring + row-shaping.
- `scripts/stream-reconciliation.mjs` — CLI orchestrator (Supabase reads, GitHub issue
  lifecycle), deps-injected for testability (`fetchRows`/`fetchImpl`), same pattern
  `scheduled-pull-watchdog.mjs`'s `checkStream()` uses.
- `.github/workflows/stream-reconciliation.yml` — weekly schedule + `workflow_dispatch`.
- `.github/workflows/sync-failure-watch.yml` — `Standing Stream Reconciliation` added to the
  watched list (it's a real scheduled workflow; a silent failure here means a stale/misleading
  baseline, worth knowing about the same as any other scheduled job failing).
- `src/__tests__/stream-reconciliation.test.js` — 29 tests: the pure math (join, match rate,
  banding, baseline diff, round-trip through an issue body, the hourly-sum aggregation never
  averaging an average) and `runPair()`'s own GitHub-issue lifecycle (first-run baseline
  creation, a stable re-run posting no comment, a real drift posting exactly one comment, an
  insufficient-overlap first run not crashing or false-flagging).
