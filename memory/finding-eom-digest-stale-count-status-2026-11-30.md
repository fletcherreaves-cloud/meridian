---
name: finding-eom-digest-stale-count-status-2026-11-30
description: "Same-session follow-on to finding-eom-scoreboard-tile-stale-count-status-2026-11-30.md. Owner, asked whether to dig into it: 'nothing's being sent to anybody right now so it's not super urgent but might as well fix it.' Fixed scripts/eom-digest-send.mjs's per-class count status to compute live from qsr_onhand instead of the frozen eom_count_status/eom_count_progress_log tables — the exact same bug class as the AAG tile, in the script that actually emails supervisors."
metadata:
  type: finding
---

# EOM digest email would have lied to every supervisor — fixed live (2026-11-30)

## Context

Same root cause as `finding-eom-scoreboard-tile-stale-count-status-2026-11-30.md`: `eom_count_status`
and `eom_count_progress_log` are written EXCLUSIVELY by `qsrsoft-onhand-pull.mjs`'s own upsert — the
automated QSRSoft credential-login pull paused for compliance since 2026-11-16 (CLAUDE.md). Both
tables have been frozen at a single `updated_at`/`snapshot_at` of 2026-11-17T17:02 ever since, with
every one of 28 stores reading 0% / not-started for every class.

`scripts/eom-digest-send.mjs`'s own header comment stated this plainly: *"Data sources — reads ONLY
tables `scripts/qsrsoft-onhand-pull.mjs` already writes."* That script is the thing that actually
emails supervisors (district/patch/org/operator-level roll-up digests, hourly cron + on-demand).

## Why this mattered more than the AAG tile

The AAG tile is a passive display a person has to look at. This script **sends real email**. If its
hour-gate (`sendHourUtc`, default 23 UTC) and `inCountWindow()` ever lined up during an active count
window, it would have mailed every supervisor a roll-up digest claiming every one of their stores had
0% counted / not started — a false "nobody's doing their job" signal, not a cosmetic bug.

## Measured, not assumed

- **Reproduced the exact bug live against production** (not inferred) by calling the real,
  unmodified `buildStoreRows('2026-11', new Date('2026-11-30'))` before any fix: all 28 stores came
  back with every class `not_started`/`pct: 0`, `countComplete: false` — including stores verified
  earlier the same session to have genuine, substantial on-hand counting activity (store 0003708 had
  qsr_onhand rows dated through 2026-11-29).
- **Checked whether it had actually fired recently**: the workflow (`eom-digest-send.yml`, hourly
  cron) IS running (`gh api .../runs` showed recent `success` conclusions), but every run this month
  logged `skipping — current UTC hour N != configured sendHourUtc 23` — GitHub's documented
  silent-scheduled-run-drop behavior means the hour-23 slot has apparently never actually landed
  during this month's 3-day count window (2026-11-28 through 30). That's WHY "nothing's being sent
  right now" per the owner — a second, separate, pre-existing scheduler-reliability issue, not
  something this pass fixes (same class the repo's own `scheduled-pull-watchdog.yml` exists as a
  backstop for elsewhere). The data-correctness bug fixed here is real and independent of that luck;
  if the scheduler issue resolves itself (or `DIGEST_FORCE=1` is ever used, which the in-app "Generate
  Report" action does), this bug would otherwise have fired for real.
- **Confirmed `eom_count_notifications` is also empty for period 2026-11** — 0 rows. This script's
  `uncountedValue` ($ at-risk figure in the email) will read $0 for every store this period
  regardless of real risk. The email's own template already caveats this explicitly ("a store that
  hasn't fired one yet reads $0 here, which is 'not yet observed,' not 'confirmed clean'") — left as
  a known, honestly-caveated gap, not fixed in this pass (see "Not fixed" below).

## Fix

New `classStatusesFromOnHand(prog)` in `scripts/eom-digest-send.mjs`, built from
`computeCountProgress()`'s own `byClass` breakdown (`src/engine/eom-inventory.js`) — the exact same
engine `eom-dashboard.js`'s real Scoreboard uses, and the same fix pattern just applied to the AAG
tile. `buildStoreRows()` now computes this live whenever a store has any `qsr_onhand` rows for the
period (already being loaded into this function for `diagnoseIncompleteCount`'s recount-opportunity
list — no new data load), falling back to the old `classStatusesFromStatusAndLog(status, log)` only
when a store genuinely has zero on-hand rows for the period at all (early in the count window, or a
brand-new store) — that fallback still happens to read correctly in that one case ("not started" is
also true then), it just can't be trusted once real counting is underway.

`completedAt`/`countComplete` (used only to caption the FOB figure, never to gate whether it shows)
now prefer the live result too: when the live `food`/`condiment` classes both read `complete`,
`completedAt` is taken from `computeCountProgress`'s `fullCountDate` (the day the BULK of items were
counted — the same anchor the EOM Dashboard itself attributes a count to), falling back to the stale
`food_done_at`/`condiment_done_at` only when no on-hand data exists.

**Verified live against production, before vs after** (read-only — `buildStoreRows()` does not send
email, confirmed by reading the function: it only builds and returns row data):
- Before: Ardmore-Broadway (0003708) — Food/Condiment/Paper/Non-Product all `not_started`, 0%.
- After: Food 95.8% in_progress, Condiment 97.3% in_progress, Paper 84.4% in_progress, Non-Product
  81.8% in_progress — Chickasha-So 4th's Condiment class reads `complete` at exactly 100%.
- Lindsay (0044689, the new location) correctly still reads `not_started` across every class — an
  honest result, not a bug, since that store hasn't begun its first EOM count yet.

## Not fixed in this pass (documented, not silently dropped)

- **`eom_count_notifications`/`uncountedValue`** — the $ at-risk figure in the email body still comes
  from the dead table (empty for the current period). Already honestly caveated in the email
  template itself. Recomputing it live would mean building a NEW "uncounted $ value" calculation
  (not a reuse of `computeCountProgress`, which has no dollar dimension) — a separate, scoped
  follow-on, not attempted here.
- **GitHub's scheduler dropping the hourly cron's hour-23 slot** — a different, pre-existing
  reliability class of bug (same one `scheduled-pull-watchdog.yml` exists elsewhere in this repo to
  catch), not something this pass touches.
- `resend-notify.mjs` (single-store coaching alerts, separate from this district/patch digest
  script) was NOT audited in this pass — flagged as worth checking given the same table dependency,
  but not independently measured.

## Tests

`src/__tests__/eom-digest-send.test.js` — extended with a new describe block for
`classStatusesFromOnHand()`: partial-count → `in_progress` with the real pct, full-count →
`complete`, untouched → `not_started`, a class with zero items for the store → `not_applicable`
(same semantics as the stale-table version), and both "no rows" / "null prog" no-crash cases. Same
pure-function-only testing convention this file already established (the live Supabase paths are
verified by a real run against production, documented above, not mocked).

## Verification

Full suite + `npm run build` — see commit body for counts.
