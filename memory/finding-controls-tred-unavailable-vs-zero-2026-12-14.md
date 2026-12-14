# Controls & Integrity: T-Red "paused" vs. a false confident "0" (2026-12-14)

## What this closes

Owner report (screenshot, 2026-12-14): At-A-Glance's Controls & Integrity tile showed T-Red
After %/Before % as "—" while T-Red After Count showed a confident "0", for the same period,
right next to real numbers for every OTHER Controls field (Cash O/S %, Cash O/S $, Cash Refunds,
POS Overrings, Promo/Disc %) on the same tile.

This is one step past the `v6.090-6.091` fix (task #234, 2026-12-13,
`mapOpsCashSheetRow`'s null-vs-confirmed-zero coercion for `tRedACnt`/`tRedBCnt`) — that fix is
still correct and unchanged; it addresses a *within-row* ambiguity (does a missing `$` amount
mean "zero incidents" or "not reported"?) for whichever rows DO exist. This finding is about a
different layer: what happens when **no rows with T-Red fields exist for the period at all**.

## Measured root cause

Direct service-role REST query against `qsr_cash_sheet` (Supabase) for 2026-12-09–12-13: **zero
rows**. Its most recent row anywhere is `dt: 2026-11-17` — the same QSRSoft ops-pull compliance
pause date as `qsr_daily_activity` and every other `qsrsoft-ops-pull.mjs` table (already
documented district-wide in `memory/finding-dar-pause-ripple-audit-2026-12-12.md`, which listed
`qsr_cash_sheet` as paused but did not trace this specific Controls-tile T-Red symptom).

Traced `at-a-glance.js`'s `ctrlAuto` build (the `ds.opsCashRows` layer, ~line 2005-2023):
**`tRedAPct`/`tRedBPct`/`tRedACnt`/`tRedBCnt` are set EXCLUSIVELY from `ds.opsCashRows`**
(`qsr_cash_sheet`, now stale). Unlike Cash O/S %/Promo %/Refunds/POS Overrings — which also land
on the same merged rows via the still-fresh **emailed** `ds.glimpseRows`/`ds.cashRows`
(`daily_glimpse_daily`/`cash_sheet_daily`) layers — T-Red has no such fallback. The emailed Cash
Sheet stream's own T-Red-shaped columns (`loadCash()`'s `tRedVoidCnt`/`tRedDeletedCnt`) are a
**different metric** (void/deleted transactions) and were never wired to this tile's
`tRedAPct`/`tRedACnt` fields.

So every row reaching `ctrlSec` has `tRedAPct`/`tRedACnt`/`tRedBPct`/`tRedBCnt` structurally
`undefined`. `avgOf(rows,'tRedAPct',true)` correctly filters `undefined` out and returns `null` →
"—" (honest). But `sumOf(rows,'tRedACnt') = rows.reduce((a,r)=>a+(r.tRedACnt||0),0)` has no such
filter — `undefined||0` sums to a confident-looking **"0"** for every row, exactly the same
"can't tell missing from zero" shape the Aug-2026 `avgOf` fix addressed, just on `sumOf` this
time, in the opposite direction.

## What shipped

`src/views/at-a-glance.js`:
- `ctrlSec` gains `hasTRed = ctrlScoped.some(r => r.tRedAPct!=null || r.tRedACnt!=null || r.tRedBPct!=null || r.tRedBCnt!=null)` — a real "does any row carry this field at all" check, independent of what value it carries.
- The Integrity Metrics render rows for T-Red After %/After Count/Before % now check `!ctrlSec.hasTRed` (`unavailable`): when true, show **"paused"** (muted, not the 0/— value) in place of the number, and replace the (empty, since `ok`/`fl` are also null in this state) market-comparison badge slot with an explanatory line: *"QSRSoft Cash Sheet pull paused since Nov 17 — no T-Red data from any source"*.
- Every other Controls field, and T-Red's own behavior once `qsr_cash_sheet` resumes (or a real future day genuinely has 0 incidents on an otherwise-populated row), is unchanged — `hasTRed` only flips when the stream is truly silent, not whenever a value happens to be 0.

## Not done / explicitly out of scope

- `qsr_cash_sheet`/the QSRSoft ops-pull is not touched — resuming it stays the owner's compliance call (CLAUDE.md's QSRSoft Operator Security Notice).
- No substitute T-Red number derived from the emailed streams — `tRedVoidCnt`/`tRedDeletedCnt` are a genuinely different metric, not a stand-in.
- The `v6.090-6.091` per-row null-vs-zero coercion in `mapOpsCashSheetRow` is untouched; this fix is additive, at the aggregation/render layer, for the all-rows-silent case that coercion doesn't cover.
- Task #232 (Cash Sheet + Sales Ledger silent stream failures, still open) is a different, narrower historical gap in the **emailed** streams — not the same finding as this one (this is the **ops-pull** `qsr_cash_sheet` table, paused by the known Nov 17 compliance event).

## Verification

`npm run build` clean (811.86 KB gzip entry, unchanged — same chunk, swapped markup only).
`dispatch-tred-pct-null-vs-zero-2026-12-13.test.js` (the prior fix's own regression test) and
`at-a-glance-all-sections-toggleable-2026-12-10.test.js` pass unchanged — neither constructs rows
with real `tRedAPct`/`tRedACnt` values, so `hasTRed` behavior in those fixtures matches intent.
