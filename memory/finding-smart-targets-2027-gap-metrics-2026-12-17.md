# Smart Targets for the seven Daily-tab metrics with no 2027 yearly column (card req-1797474900003, follow-up A)

Status: first slice built (v6.205), draft PR, NOT merged. No DDL. Nothing written to the live database.

## The gap and the owner's answer
Avg Check, T-Red A %, T-Red B %, POS Overring %, Cash O/S %, Drawer Opens and Promo % have no column in the 2027 yearly targets
file, so from Jan 1 2027 the Daily tab kept built-in values for them (some called meaningless by the owner). Owner's answer:
build on Smart Targets, make them representative of each store's trends and actuals, and compare against similar profiled peers.

## What shipped
- `src/engine/gap-targets.js` (pure): per-store proposal, store profiles and peers, flags, the operator sentence, and the rows
  that Accept writes.
- `src/views/smart-targets-gap.js`: review screen, reached from the "2027 Daily targets" button in Smart Targets.
- `target-resolver.js`: a `day`-lens id for each of the seven; `DAILY_TAB_GAP_METRICS`.
- `targets-vs-actual.js`: the Daily tab serves an accepted override from Jan 1 2027 (month of the date viewed). No override accepted
  or any earlier date: the built-in value is untouched.
- The seven fields are in `OVERRIDABLE_FIELD_NAMES` and the Targets editor registry (`reviewKey: null`), so the editor can set them
  by hand too. `saveTargetOverridesBatch` (supabase.js) is the gated, validated bulk upsert.

## Per metric (source, window, direction), all as the Daily tab grades them
| Metric | Actual source (metric-source.js key) | Level | Direction | Unit |
|---|---|---|---|---|
| Avg Check | `avgCheck` (all net sales / guest count) | metricRate, dollar-weighted | higher better | dollars |
| T-Red A % | `tRedAPct` | metricRate | lower | fraction of sales |
| T-Red B % | `tRedBPct` | metricRate | lower | fraction of sales |
| POS Overring % | `posOverPct` | metricRate | lower | fraction of sales |
| Cash O/S % | evaluateCashIntegrity (settled-first, the one cash evaluator) | its `pct` per window | lower, graded on size (gradeAbs) | negative fraction, like the built-ins |
| Drawer Opens | `drawerOpens` | metricAvg (count per day) | lower | count/day |
| Promo % | `promoPct` | metricRate | lower | fraction of sales |

Window: trailing 91, 42 and 21 days ending the last closed business day; proposal is the median of the windows that have data
(at least two, and at least 14 resolved days in the 91-day window). Same simple-trailing family as the Smart Targets verdict; no new
forecasting math, engineered models untouched.

Cash O/S rules (judgment calls, flagged for the owner): target is a magnitude, never tighter than 0.10% of sales (a tighter one makes
nearly every day a miss under the Daily tab's 10% rule), never above the 0.50% critical line (a store already past the line is held at
the line and flagged, not handed its own level as the goal).

## Peer profile
State (INV_ORG_COORDS) plus sales-volume third (stores ranked by average daily sales over 91 days, split into thirds). Peers = same
state and same third, excluding the store; fewer than 3 widens to the same third across states (the screen says so); still fewer than 3
means no peer comparison. Closed stores have no sales and are not profiled. Flag = own proposal more than 30% from the peer median
(denominator floored per metric) AND outside the peers' own min-max. Direction decides "worse" or "better". The 30% and the thirds are
judgment calls, NOT measured thresholds. Drive-thru mix was considered as a third dimension and left out: it would shrink groups below
the 3-peer floor.

## Accept
Store-scope `target_overrides` rows, 12 per store per metric (year 2027, months 1-12), through the existing official-targets gate
(`canEditOfficialTargets`, RLS `can_edit_official_targets`). "Accept all unflagged" skips flagged stores. Re-accepting overwrites.
The current session needs a reload to see accepted values on the Daily tab (ds.targetOverrides loads at startup; same as the Targets editor).

## Not verified
- Nothing was run against live data: counts of stores with proposals / flagged are from made-up fixtures only. The first real look
  is when someone opens the screen with real `ds`.
- How many days of `ctrlRows` / `opsCashRows` / `glimpseRows` the in-memory `ds` actually holds on a device (the proposal needs 14
  days in a 91-day window; a lazy-filled or short stream would show "no proposal", not a wrong number).
- Whether post-pause (after 2026-11-17) gaps in `opsCashRows` leave `metricRate` on its mean-of-daily fallback for some stores (that
  helper's own 20% rule decides; the screen does not surface which path ran).
- No browser run of the screen; covered by happy-dom render tests only.
- Real CI (Node 20) not run; local Node differs.

## Follow-up (owner approved the judgment calls, 2026-12-17)
- Rules are adjustable: org_config key `gap_target_rules` = { cashFloor, cashCap, flagPct }. Defaults 0.10%, cap = cash-integrity.js's
  `CASH_OS_CRIT_THRESHOLD` (0.50%), 30%. Bounds in `GAP_RULE_BOUNDS`; bad/missing falls back per field; floor must be below cap.
- Who edits: official-targets grant holder OR level-1 role (admin/owner) (`canEditGapRules` in App.js). Accepting targets is unchanged
  (grant holder only). Changing a rule recomputes proposals only; accepted overrides are never rewritten.
- RLS (measured read-only on the live project): org_config write is admin / area_supervisor / legacy supervisor only, so owner and grant
  holders are refused today. `supabase/schema-org-config-gap-target-rules-2026-12-17.sql` adds one policy for that single key. NOT
  APPLIED: Mise applies it. Until then the screen shows the database's refusal; reads and defaults work.
- Every flagged row shows its reason (number, peer median, peer count, percent off, the line); too few peers says so, no flag.
