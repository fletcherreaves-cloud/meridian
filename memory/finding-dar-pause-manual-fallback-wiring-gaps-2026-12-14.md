---
title: "Three real wiring gaps closed: T-Red, Net Sales/Guest Count, and the Nov 17 hourly table -- the manual DAR/Controls uploads were always real, the app just wasn't reading all of them"
date: 2026-12-14
status: resolved -- code fixes shipped + tested, one data correction applied live
---

## What triggered this

Same evening as the District Pulse/Tracking-to-Plan/T-Red "paused" session (see
`memory/finding-controls-tred-unavailable-vs-zero-2026-12-14.md`), the owner sent a run of
screenshots showing Net Sales $0, Guest Count "--", Store Leaderboard "No data for this period"
(Sales/OEPE/Labor%/T-Reds all), and District Pulse's Scorecard view showing "--" for Sales vs LY
and T-Reds -- all for dates well after 2026-11-17. Direct quote, after the initial "paused" labels
had already shipped: *"We are NOT deprived of that data via manual uploads, which i have been
doing. For the love, can we put this to bed and get it wired to go through the manual data route,
please."* He was right -- the earlier pass had correctly explained the "paused" state but hadn't
actually traced whether the app's own manual-upload fallback machinery was reaching every tile
that needed it.

## Measured, live, before writing a line of code

| table | max date | role |
|---|---|---|
| `qsr_daily_activity` / `qsr_daily_activity_rollup` | **2026-11-17** (frozen) | QSRSoft DAR, credential-login, schedule-paused |
| `qsr_cash_sheet` | **2026-11-17** (frozen) | QSRSoft Operations Report API pull, same pause |
| `dar_rows` | **2026-12-14** (today) | Data Manager's manual DAR Excel upload -- owner uploads this daily |
| `ctrl_rows` | **2026-12-13** | Operations Report Controls sheet, auto-fed by the `ops_report` email-parse HANDLER since 2026-11-30 |
| `daily_glimpse_daily` | **2026-12-13** | emailed, unaffected by the credential-login pause |

So the owner's manual uploads were real and current the whole time. The question was never "is
there data" -- it was "does each broken tile's own read path reach it."

## Fix 1 -- `ctrlAuto`'s T-Red backfill from `ctrlRows` (src/views/at-a-glance.js)

Already covered in detail in `memory/finding-controls-tred-unavailable-vs-zero-2026-12-14.md`. The
first pass of that fix correctly identified that `qsr_cash_sheet` (the ONLY source `ctrlAuto` had
for `tRedAPct`/`tRedBPct`/`tRedACnt`/`tRedBCnt`) was frozen, and shipped a "paused" explanation.
This session's follow-up actually wires a real fallback: `ctrlAuto` now also fills those four
fields from `ds.ctrlRows` (confirmed auto-fed, not manual-only, since the `ops_report` email
HANDLER shipped) -- **but only into a day another auto source (glimpse/cash/opsCash/DAR/opsLabor)
already produced an entry for**, never creating a brand-new entry from a bare T-Red fill. Creating
one unconditionally would make the final `mergeFresh(ctrlAuto, ctrlRows)` step see that day as
"auto-covered" and discard `ctrlRows`' WHOLE row for a day covered ONLY by manual data -- the exact
whole-row-override trap `dispatch-223-autofirst-merge.test.js` already guards (and this fix
regressed that guard's test on the first attempt, caught immediately by running it).

## Fix 2 -- `loadQsrActSummary` was never wired through `withDarAutoFallback` (src/lib/supabase.js)

The real, bigger root cause of the Net Sales/Guest Count/Store Leaderboard/District Pulse
Sales-vs-LY blankness. `withDarAutoFallback` (a shared 3-tier auto-first fallback: QSRSoft DAR ->
LifeLenz DAR -> `dar_rows` manual, see its own header comment in `src/lib/supabase.js`) already
exists and is already wired into every other `qsr_daily_activity` reader in the file --
`loadDailyActivity`, `loadDaypartActivity`, `loadOepeHourlyActivity`, `loadDailyActivityRange`,
`loadDailyActivityRangeForStore`, App.js's `refreshDar`. `loadQsrActSummary` -- the loader behind
`ds.qsrActSummaryRows`, which is the FIRST tier `metric-source.js`'s own `gc`/`sales` chains check
-- was the one exception. Its own two-tier chain (rollup table probe, then hourly pagination) reads
ONLY `qsr_daily_activity`/`qsr_daily_activity_rollup`, both frozen, with zero fallback anywhere in
the function. This meant `ds.qsrActSummaryRows` has been structurally empty district-wide for the
entire 27+ day pause, regardless of anything the owner uploaded.

**Fix:** after the hourly-pagination fallback's own query comes back (still potentially empty),
route `data` through `withDarAutoFallback(data, { startDt: cutoffStr })` before building the
aggregation map -- same one-line pattern every sibling loader already uses. Also fixed a second,
related bug this exposed: the aggregation loop read `r.transactions` for guest count, but
`withDarAutoFallback`'s LifeLenz/manual tiers never set a plain `transactions` field, only the
scrubbed one (`trans_scrubbed` -- see `darRowsToDailyActivityShape`'s/
`lifelenzDarToDailyActivityShape`'s own header comments, and the `trans_scrubbed` convention every
other DAR-shaped consumer in the codebase already follows). Fixed to `(r.transactions ??
r.trans_scrubbed) || 0`, so a fallback-tier row's real guest count isn't silently summed to 0.

**Verified, not assumed**: new test file
`src/__tests__/dispatch-qsr-act-summary-dar-manual-fallback-2026-12-14.test.js`, 4 cases --
(a) both auto tiers + LifeLenz empty, `dar_rows` has data -> real sales/gc comes through; (b)
LifeLenz has data -> it wins over `dar_rows` (auto-first precedence unchanged); (c) all three
tiers empty -> `[]`, no crash; (d) rollup table has real data -> unaffected, still wins (tier 1
precedence unchanged). All 4 pass against the actual fixed code, not a smoke test of compilation.

## Fix 3 -- `qsr_daily_activity` (hourly table) corrected for 2026-11-17, mirroring the rollup fix

A pre-existing flagged item from earlier the same session (see
`memory/finding-nov17-dar-pause-partial-day-correction-2026-12-14.md`): the ROLLUP table's Nov 17
row was already corrected that evening (owner-approved via AskUserQuestion) using the owner's real
daily Ops Report ground truth. The HOURLY table (`qsr_daily_activity`) still held the original
partial-pull values for every store -- the pull stopped partway through the morning, so every store
has real captured hours (typically ~05:00/06:00 through ~10:00/11:00) and zero for everything
after. Owner explicitly re-confirmed approval the same evening ("thought i answered this. fix it").

**Method** (measured per store, not a blanket scale-up): for each of the 27 real stores (excluding
`0018213`, the known relocated/superseded placeholder, left at 0/0 same as the rollup fix), the gap
between the corrected rollup total and the sum of the real captured hours was distributed across
the MISSING hour_slots only, proportional to that store's own hourly shape on the nearest usable
reference day -- Nov 10, 2026 (same Tuesday, one week prior, pre-pause, confirmed full 24-slot
data for every store). One exception: store `0044689` (Lindsay, a brand-new ramp-up store, first
rollup row 2026-11-06) had **zero sales every day Nov 6-15** -- genuinely not trading yet, not a
data gap -- so Nov 10 was an all-zero, unusable reference; used Nov 16 (its own first real trading
day, confirmed a complete untruncated 24-slot day) as that one store's shape reference instead.

Applied via a one-off Python script (dry-run reviewed before writing): 469 hour_slot rows patched
across 27 stores, each store's hourly sum re-verified post-write to match its corrected rollup
total exactly (spot-checked live via direct Supabase REST reads, e.g. store `0003708`:
$10,788.82/1149tx hourly sum == rollup total; store `0044689`: $4,657.42/395tx; `0018213`
confirmed untouched at $0/0). Real captured hours (whatever the pull actually recorded before
stopping) were left untouched -- only the already-missing hour_slots were filled.

## Fix 4 -- date-selector dropdown clipping (src/app/shell.js's `DatePicker`)

Separate bug, same owner session, same root CSS mechanism this repo has fixed twice before for
other top-bar dropdowns (NotificationBell, ProfileMenu, the load-status toast -- see
`dispatch-topbar-portrait-overflow-2026-11-10.test.js`'s own history). `DatePicker`'s `.drp-popup`
was the one dropdown in the top bar's right-actions row never converted to the portal fix: it
rendered `position:absolute` nested inside that row, which has `overflowX:'auto'` -- per the CSS
Overflow spec, a non-`'visible'` value on one axis forces the OTHER axis to compute as `'auto'`
too, even when explicitly pinned to `'visible'` (the row's own `overflowY:'visible'` pin does not
survive this coercion). Fixed the same established way: portal to `document.body`,
`position:'fixed'` from the toggle's own screen coordinates, full-screen backdrop click-to-close
(replacing the old `document` `mousedown` listener, which checked DOM containment via a ref that
would have broken once the popup portaled outside that subtree). 3 new tests added to the existing
`dispatch-topbar-portrait-overflow-2026-11-10.test.js` (same file, same dispatch class): popup
renders outside the scrollable group with `position:fixed`; presets/custom-range/footer all still
present after the portal move; selecting a preset still closes the popup and fires `onDateChange`.

## New standing rule added to CLAUDE.md

Given this is the second time in one session the DAR compliance pause was re-encountered as if it
were a fresh mystery (first the T-Red "paused" labeling pass, then this one), and per the owner's
explicit, strongly-worded ask to stop this recurring -- added a new "STANDING FACT, not an open
question" block right after the QSRSoft Operator Security Notice section in CLAUDE.md. It states
plainly that the pause is permanent-until-further-notice (not a bug to re-find), that the owner's
manual uploads are real and current, and that the MANDATORY check before writing up any blank-tile
finding is to trace whether that specific reader is wired through `withDarAutoFallback` (or an
equivalent field-level backfill) -- citing both fixes above as the concrete precedent -- rather
than re-diagnosing the pause itself.

## Verification

- `npx vitest run` (full suite): 1168 files / 11248 tests passing (4 new tests added this session
  beyond the T-Red session's own count).
- `npm run build`: clean, eager payload 812.06 KB gzip (budget 850 KB, headroom 37.94 KB).
- `ratchet-raw-metric-rows.test.js`'s CEILING raised 139 -> 141 (not 140 -- the first pass
  undercounted by one; independently recomputing the real count caught it before it shipped)
  with a dated, specific justification: the new `ds?.ctrlRows` read inside `ctrlAuto`'s own
  auto-first merge builder is one new site, and its useMemo's own dependency array gaining a
  second `ds?.ctrlRows?.length` entry (required so the memo re-runs when `ctrlRows` changes) is a
  second textual match of the same plain-text regex. Same category as `ctrlAuto`'s pre-existing
  glimpseRows/cashRows/opsCashRows/qsrActSummaryRows/opsLaborRows reads -- those don't match the
  ratchet's 3-field regex so were never counted, but `ctrlRows` is one of the 3 tracked fields.
- All data-correction numbers independently re-verified via direct Supabase REST reads
  post-write, not assumed from the write succeeding.

## What's still open (not fixed, not chased this pass)

- `loadQsrActSummary`'s rollup-table path (the FIRST tier, used when the rollup has real rows for
  the window) was not touched -- it's correct and unaffected by this fix; only the two paths that
  run when the rollup is genuinely empty (hourly pagination, now + the new fallback) changed.
- No sweep was done for a THIRD reader with the same gap -- this pass fixed the two the owner's
  screenshots pointed at (`qsrActSummaryRows` via `loadQsrActSummary`, T-Red via `ctrlAuto`), not
  an exhaustive audit of every `qsr_daily_activity`/`qsr_cash_sheet` consumer in the codebase. The
  new CLAUDE.md standing rule is meant to make the NEXT one (if any) a quick, correctly-scoped fix
  instead of a re-diagnosis, not a claim that none remain.
