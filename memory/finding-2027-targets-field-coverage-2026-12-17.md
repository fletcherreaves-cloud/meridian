---
name: finding-2027-targets-field-coverage-2026-12-17
description: Field-by-field audit of every 2027 yearly target (plus the seven gap fields) across the grid, Targets vs Actual, Smart Targets and the merged targets object, what was missing and what v6.224 changed.
metadata:
  type: finding
---

# 2027 targets: field coverage (2026-12-17, v6.224)

Owner ask: "make sure 2027 targets are updated in app to reflect new target fields as well". Field names only below; the
values live in `yearly_targets` (27 rows, year 2027, loaded 2026-12-16, see `finding-2027-yearly-targets-load-2026-12-16.md`)
and are never written into the repo. Tests use made-up numbers.

## How this was measured

Field list = `YEARLY_BASE_COLS` + `YEARLY_2027_COLS` (`src/lib/supabase.js`, 52 columns) + the seven gap fields from
`target-override-fields.js`. For each field the code was grepped (not assumed) for: the Yearly Targets grid, Targets vs
Actual (Monthly / Daily / Yearly), Smart Targets, the merged flat object (`mergeTargetsForDate`, what store dashboard, Daily
Review, shift scoreboard, At a Glance and performance review read), the resolver, and the upload preview. Live row counts
were NOT re-measured: this session had no Management API access; the 27 rows / 1,317 cells figure is from the 2026-12-16
load note.

## What was missing before this change

1. **Yearly Targets grid showed none of the 2027-only columns** (per-peak x15, total-day x5, bonus x3, crew trainers, year
   sales and guest goals): loaded and saved, but invisible and not editable.
2. **Targets vs Actual Yearly tab** graded the speed rows against the 3-peak target with a whole-day actual, graded Sales $
   against the old `prod_sales` column / monthly roll-up (never the year sales goal), and had no guest-count, bonus labor or
   bonus FOB row.
3. **Targets vs Actual Daily tab** had no R2P or KVS usage row, so those two total-day targets graded nowhere on this report.
4. **Flat merged targets** repointed only OEPE to its total-day column from 2027; KVS time, Parked %, R2P and KVS usage were
   still the 3-peak values graded against whole-day actuals on every legacy screen.
5. **Accepted gap-field overrides** (PR #2542) reached only the Daily tab; the store dashboard, cockpit and At a Glance read
   the merged object and never saw them. Smart Targets' Official column for Average Check and Promo % was always blank.
6. **Monthly tab, a 2027 month with no monthly row**: TPPH and FOB target used built-in values although the yearly file has
   both (Smart Targets already used the yearly fallback, labeled temporary).
7. `attention-now.js` graded drive-thru speed against the raw built-in OEPE target.

## Field table

Legend. Grid = Yearly Targets grid (Planning > Yearly > Target Categories, editable). TvA-M/D/Y = Targets vs Actual tabs.
Merged = `mergeTargetsForDate` flat object. "no actual" = no verified actual source exists, so the target is shown and
editable but nothing grades against it (unchanged by this change, reason given).

| Field | Stored | Shows | Graded | Changed |
|---|---|---|---|---|
| tOepe, tPark, tKvst, tKvsu, tR2p (3 peaks) | yearly_targets oepe_pace, park_pct, kvs_pace, kvs_usage_pct, r2p_pace | Grid (Service & Ops) | Kept as the 3-peak value; flat merged object keeps it as `t<Name>3Peaks` for 2027 | merged flat field now reads total-day (below) |
| tOepePk1..3 | oepe_pk1..3 | Grid (Per-peak speed, new) | Store analytics per-slice OEPE (oepeTarget, v6.194) | added to grid |
| tR2pPk1..3, tKvstPk1..3, tKvsuPk1..3, tParkPk1..3 | r2p_pk*, kvs_pk*, kvs_usage_pk*, park_pk* | Grid (Per-peak speed, new) | not graded: no daypart-windowed actual exists for these four metrics | added to grid; not wired (reason) |
| tOepeDay, tKvstDay, tParkDay | oepe_day, kvs_day, park_day | Grid (Total-day speed, new) | Daily tab (v6.193); Yearly tab (new); merged flat tOepe/tKvst/tPark for 2027 dates (new for Kvst/Park) | grid, Yearly tab, merged |
| tR2pDay | r2p_day | Grid (new) | Daily tab R2P row (new), Yearly tab R2P (new), merged tR2p | grid, Daily row, Yearly, merged |
| tKvsuDay | kvs_usage_day | Grid (new) | Daily tab KVS Healthy Usage % row (new), merged tKvsu (Daily Review, shift scoreboard, store dash) | grid, Daily row, merged |
| tBonusLabor | bonus_labor_pct | Grid (Bonus, new) | Yearly tab Bonus Crew Labor % (new), same punched-labor actual as Crew Labor %. Never overridable | grid, Yearly row |
| tBonusFOB | bonus_fob_pct | Grid (Bonus, new) | Yearly tab Bonus FOB % (new), graded on the FOB Target % actual. Which FOB measure the bonus reads is still an open owner confirmation (`finding-target-resolver-2026-12-17.md` item 3) | grid, Yearly row |
| tBonusOepe | bonus_oepe_open_11pm | Grid (Bonus, new) | Bonus OEPE panel (`bonus-oepe.js`, v6.194) | grid |
| tCrewTrainers | crew_trainer_target | Grid (People, new) | not graded: no trainer-count actual exists | grid |
| tYearSales | year_sales_target | Grid (Year goals, new) | Yearly tab Sales $ now graded against it when present (monthly roll-up stays the fallback) | grid, Yearly tab |
| tYearGuests | year_guest_count_target | Grid (Year goals, new) | Yearly tab Guest Count row (new), paced like Sales $, 2027+ only | grid, Yearly row |
| tOsat, tOsatB2B, tVoiceEAD, t1800Contacts | voice_osat_pct, osat_b2b_pct, voice_ead_pct, contacts_1800 | Grid (CSAT) | performance review KPIs (REVIEW_METRIC_TARGET_FIELD, by date) | none needed |
| tDigAppPct, tDigAppGCRD, tMcdGCRD, tMcdWait, tMcdStars | dig_app_*, mcd_* | Grid (Digital). Blanks for the two non-delivery stores are deliberate | review KPIs; not on TvA (no daily actual, per its own header) | none needed |
| tCrewStaffing, tShiftLeaders, tManagers, tHeadcount, tToShiftLeader, tToCrew090, tToCrewYTD | crew_staffing_target ... turnover_crew_ytd_pct | Grid (People) | review KPIs | none needed |
| tTpph, tFOBTarget, tLabor | tpph_target, fob_target_pct, labor_pct | Grid (Labor & FOB) | Yearly tab TPPH / FOB; Smart Targets planned-month Official through the resolver; Monthly tab 2027 month without a monthly value now uses the yearly TPPH / FOB value, labeled temporary (new) | Monthly tab |
| tProdSales, tCrewLabor | prod_sales, crew_labor_pct | monthly sheet | Monthly tab, Yearly tab roll-up | none |
| tAvgCheck, tRedAPct, tRedBPct, tPosOverPct, tCashOSPct, tDrawer, tPromoPct | target_overrides rows (scoped store/month, from accepted Smart Targets proposals or the Targets editor); no yearly column | Smart Targets 2027 screen, Targets editor | Daily tab (#2542); merged flat object for 2027 dates (new) so store dash / cockpit / At a Glance grade the same value; Smart Targets Official column for Average Check and Promo % (new) | merged, Smart Targets Official |

## Rules kept

- Blank stays null: a store with a 2027 row but no total-day cell shows a dash and ungraded status on Daily / Yearly and a
  null flat target; never 0, never the 3-peak value, never a built-in value. The two stores with no McDelivery targets stay
  blank by design.
- 2026 dates and the 2026 yearly tab are byte-identical: the new rows exist only for 2027+ (Guest Count, Bonus rows,
  Daily R2P / KVS usage), and every repoint is gated on the date or target year.
- All lookups go through `resolveTarget` or `mergeTargetsForDate`; no second lookup path was added. The one new read of
  `target_overrides` in `targets-by-date.js` uses the same `resolveOverrideWithSource` the resolver uses.

## Not wired (reasons)

- Per-peak R2P, KVS time, KVS usage and Parked %: shown and editable only. Grading needs a per-daypart actual for each; only
  OEPE has one (slice rows). A later pass can reuse the OEPE slice mapping if the DAR hour slots carry these.
- Crew Trainers: no actual source for trainer headcount.
- Bonus FOB: the actual measure is the owner's call (open item 3 above); wired to the FOB Target % actual in the meantime and
  labeled as such in the engine comment.
- At a Glance's `getTgt` still falls back to a literal default (for example 140 for OEPE) when a flat target is null; a blank
  total-day OEPE for 2027 therefore shows the default there. Not changed (shared helper, wider blast radius).

## Verification

`src/__tests__/dispatch-2027-targets-field-coverage-2026-12-17.test.js` renders the Yearly Targets grid and the Targets vs
Actual panel (Daily and Yearly tabs) for a 2027 range, and runs the engine and merge for 2027 versus 2026, with made-up
numbers. Changed expectation in `dispatch-smart-targets-proposals-2026-12-17.test.js`: Average Check Official is now a day-lens
read (still blank with nothing accepted).
