# Scoring rulebook, first slice (card req-1797474900005, 2026-12-17, v6.199)

## What shipped
- `src/engine/scoring-rulebook.js`: `scoreColor({metric, actual, target, direction, cutoffs, bands})` returns green / yellow / red / null. Green at target or better; yellow when the miss is within the cutoff; red beyond; a blank (null) cutoff means no yellow. Direction comes from `tolDirectionFor` (tolerance-status.js), plus a small `EXTRA_DIRECTION` map for metrics that file does not list (osat, kvsu, unex, opsupply, sales).
- Cutoff order: the uploaded Settings-tab map (`ds.scoringCutoffs`) wins outright if it lists the metric (null = blank = no yellow). Only a metric the upload does not list falls through to `RULEBOOK_STARTING_BANDS`. Then nothing (green or red).
- `RULEBOOK_STARTING_BANDS` = owner decision D5 (2026-12-16): OEPE 10 s, labor 0.5 pt, FOB 0.25 pt, sales 3% (relative), OSAT 2 pt. Frozen code constants, clearly marked as starting values. Storage and the editor are NOT in this slice (card item 6, gated by `canEditOfficialTargets` / `can_edit_official_targets()` when built).
- `rollupValue(metric, rows, {compOnly})` and `rollupBasis(metric)`: speed and satisfaction by guest count, percents by sales, counts and sales summed, comp roll-ups from comp stores only. Built on `weightedMean` in `src/engine/weighted.js`; never falls back to a plain mean of percents.

## Was the Settings tab already parsed? No.
`parseMonthlyTargets` (src/parsers/index.js) reads only the `Table 1 (2)` / first sheet. Nothing read a Settings tab or "Yellow up to". New: `src/parsers/scoring-cutoffs.js` (`parseScoringCutoffsRows`, label to metric id patterns, blanks kept as null, unmapped labels kept as `label:<slug>`), and `src/lib/scoring-cutoffs-db.js` (`parseScoringCutoffs(wb)`, `ingestScoringCutoffs`, `loadScoringCutoffs`, `saveScoringCutoffs`), reached by dynamic import only so the eager bundle stays flat.
- Hook: pipeline.js, projections branch, right after the monthly targets are staged (already behind the official-targets gate). App.js T2 stage `_stScoringCutoffs` loads the newest stored month into `ds.scoringCutoffs` via `cutoffMapFromRows`.
- Units: the workbook value is stored raw (`yellow_up_to`); `normalizeCutoff` turns percent-metric points into fractions, keeps TPPH as a number, and Ops Supplies / Sales as a fraction of the target (kind `rel`).
- DDL (NOT applied): `supabase/schema-scoring-cutoffs-2026-12-17.sql`, appended to `supabase/schema.sql`. One new table `scoring_cutoffs` (tenant_id, metric, year, month, yellow_up_to nullable, source_label), RLS tenant policy plus RESTRICTIVE insert/update/delete behind `can_edit_official_targets()`. Nothing existing is altered. Code works with the table absent (load returns nothing).

## What moved onto the rulebook
- Patch Heatmap (`patch-heatmap.js`): Sales, FOB, Labor, Speed for stores (`storeDimensions`) and patches (`patchDimensions`). `bandFromGap` and the four #219 badAt constants are gone; `band` is now the color as a number (100/65/20). Controls stays a 0-100 composite score (not a target comparison). Patch speed still weights by sales because this layer has no per-store guest count (named in `patchDimensions`).
- At A Glance (`at-a-glance.js`): Labor % cell (now vs a sales-weighted target, was hardcoded .28/.32), Service rows (OEPE, DT parked, KVS time, KVS usage, R2P; their targets are still the tile's own constants, a separate issue) and the metric drill-down, FOB % cell and the component delta lines, the Labor line in the signal list. Dead `Chip` and `KpiRow` helpers deleted.

## Not moved (remaining ratchet work)
Ratchet pattern and ceiling: `src/__tests__/ratchet-scoring-rulebook.test.js` (before 41 lines / 10 files, after 25 / 8). Still own-coloring: features/projections.js, views/analytics.js, eom-dashboard.js, inventory.js, labor-analysis.js, labor-tools.js, store-analytics.js, store-dash.js. Also invisible to the detector and not touched: At A Glance's Tolerance rollup tile (tol x 2 bands), curated-home severity colors (rule severity, not a target compare), the Unified Targets table's `statusCol`.

## Open points for the owner
1. Item 3 of the card says the rulebook's own bands apply only to metrics the Settings tab does not cover, but the D5 list includes labor and FOB, which the workbook very likely covers. Implemented: a metric the upload lists uses only its cutoff (blank = no yellow); the labor and FOB starting bands apply only until a cutoff for that metric is uploaded. If labor and FOB must never show yellow before the upload, delete those two entries from `RULEBOOK_STARTING_BANDS`.
2. The Settings-tab layout was never seen (synthetic tests only). The reader finds a header cell containing "Yellow up to" and takes the first text cell to its left as the label; the label patterns need a check against the real tab on first upload (unmapped labels are kept, so nothing is lost).
3. Workbook values are read as points as written ("0.5" means 0.5 point). A percent-formatted cell stored as a fraction would read 100x too small.
4. DONE WHEN 1 (same color in the app and on the workbook's patch sheets) cannot be proven until the Settings cutoffs are filled in and uploaded.

## Correction, 2026-12-17 (v6.203): the Settings tab had never been read

Owner said the Settings tab was uploaded, but `scoring_cutoffs` held 0 rows. Two causes, both measured:

1. **Timing.** The January 2027 workbook landed in storage (`reports/manual/2026-12-17/…`) at 00:16 UTC. The
   reader merged at 03:29 UTC (v6.199). The upload never passed through it.
2. **Units bug in the reader.** Run against that stored file, the reader found the table, but the real tab
   stores a cutoff typed as a percent as a percent-formatted cell (raw value = fraction). The reader took the
   raw value as points, so every percent cutoff came out 100x too tight. The synthetic test had typed points
   as plain numbers and could not catch it. Fixed in `parseScoringCutoffs` (`withPercentCells`): a numeric
   cell whose formatted text ends in % is read as points; a plain number (TPPH) as written. The reader also
   now stops at the first blank row after the table (the tab carries numbered instructions below it), and
   `unex` (Unexplained %) is mapped and scored in points. P & L Food Cost % / P & L Paper Cost % have no
   app metric and are kept as `label:` rows.

After the fix the stored January 2027 file was re-read and its rows written to `scoring_cutoffs`
(service role, source `upload`, 2027-01). Values are the owner's and are not recorded here (public repo).
