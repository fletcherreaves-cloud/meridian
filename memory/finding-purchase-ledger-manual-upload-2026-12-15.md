---
name: finding-purchase-ledger-manual-upload-2026-12-15
description: "Built the parser + pipeline wiring for a new QSRSoft 'Purchase Ledger' manual
  export, following the exact Register Audit / DAR-manual / Product Mix precedent from
  memory/finding-manual-pull-folder-expansion-2026-12-01.md. Feeds fob_rows.ops_supplies -- the
  ONLY qsr_ebos_daily category any panel/engine actually reads -- during the QSRSoft Operator
  Security Notice compliance pause that froze the automated eBOS Purchases pull. Live-corrected
  the one real row this session has real data for (store 3708, November 2026) from $0 to the
  real $1,882.618. Flags a separate, NOT-fixed-here finding: fob_rows.ops_supplies is 0/null for
  literally all 1454 rows ever written by the FOB Excel upload pipeline."
metadata:
  type: finding
---

# Purchase Ledger manual-upload fallback (2026-12-15) — Ops Supplies, fob_rows field-level write

## The gap (measured, not re-derived — confirmed live this session via service-role query)

- `qsr_ebos_daily` (automated "eBOS Purchases" pull) is frozen district-wide:
  `select max(date), count(distinct loc) filter (where date >= '2026-11-18') from qsr_ebos_daily`
  → `max=2026-11-17, count=0`. Already correctly flagged in-code
  (`src/engine/stream-freshness.js`'s `{key:'ebos', paused:true, pausedReason:
  QSR_COMPLIANCE_PAUSE, ...}`) — not a new finding, just re-confirmed accurate.
- The ONLY eBOS category any loader/panel/engine file reads anywhere in the app is
  `ops_purchases` → `ds.ebosRows[].opsPurchases` (`loadEbosDaily()` in `src/lib/supabase.js`,
  `.select('loc,date,ops_purchases')` — confirmed by reading every call site; Food/Paper/
  Non-Product-Kids-Meal-Premiums/etc. have zero consumers). `opsPurchases` feeds
  `_ebosSum(ds, loc, range)` in `src/engine/fob-reference.js`, which in turn feeds the FOB
  Reference Table's "Op Supply Target" row. When `_ebosSum` finds nothing in a window (which is
  now always true for any date past 2026-11-17), a same-day-merged PR
  (`claude/targets-vs-actual-crewlabor-fob-manual-fallback-2026-12-15`, already merged to
  `claude/meridian-pm-onboarding-l5heel`) falls back to `_fobManualWindowAvg(ds, loc,
  'opsSupplies', ...)`, which reads `ds.fobRows` (the monthly manual FOB Excel upload table,
  `fob_rows.ops_supplies`).
- **Measured live, 2026-12-15:** every `fob_rows` row for November 2026, all 27 stores (54 rows),
  has `ops_supplies` = 0 or null. Store 3708's real November Ops Supplies figure (from the real
  Purchase Ledger sample, "Total Purchases" row) is **$1,882.6180** — confirmed by hand from the
  real file and cross-checked against the `sales` column on the same `fob_rows` row
  ($335,882.86, matching CLAUDE.md's own cited "Prod Net Sales $335,882.86" for 3708 Nov). So the
  new fallback was feeding a false $0 into Op Supply Target district-wide.

## What shipped

`src/parsers/inventory-parse.js`'s `parsePurchaseLedger(wb, filename)` — new function, placed
right after `parseFobContributors` (same file, same domain: both are manual fallbacks for a
paused QSRSoft credential-login stream).

- **Shape confirmed against the real sample** (store 03708, `2026-11-01_to_2026-11-30`): one
  sheet, header row 3 (`Vendor / Invoice, Invoice, Posted, Type, WRIN, Description, Totals /
  WRIN Status, Food, Paper, Ops Supplies, Linens, Non-Product Kids Meal Premiums, Non-Product
  Other, Other Charges or Credits, Tax 1, Tax 2, Tax 3, State Tax`), row 4 `Total Purchases`
  (the whole-period category totals), row 5 `Total Transfers`, then `Vendor Total` → `Invoice
  Total` → WRIN line-item rows for the rest of the sheet (970 rows total in the real sample).
- **Money cells are literal TEXT strings, not formatted numeric cells** — confirmed directly
  (both via `openpyxl`'s `data_type` on the real file and via the repo's own `xlsx` Node package
  reading the same file): `"$1,882.6180"`, `"-$435.8000"`. `parseFloat` alone returns `NaN` on a
  string starting with `$` or `-$` (it only accepts a bare leading sign), so a new helper
  `_moneyToNum()` strips `$`/`,` before `parseFloat`. The Tax columns (15–18) ARE real numeric
  cells, unrelated to this parser.
- **Only "Total Purchases" is read.** Scans a small window (`hi+1` through `hi+10`) for the row
  labeled `total purchases` rather than hardcoding row index `hi+1`, in case a future export adds
  a row above it.
- **"Total Transfers" netting — explicitly NOT done, per the dispatch's own instruction not to
  guess a rule from one data point.** `Total Transfers`' own Ops Supplies column in the one real
  sample is exactly `$0.0000`. The parser reads it (for a sanity check) but does not net it
  against `Total Purchases`; if a future export ever shows a nonzero value there, the parser logs
  a `console.warn` naming the exact figure rather than silently applying an unverified rule. This
  was deliberately tested (`dispatch-purchase-ledger-manual-upload-2026-12-15.test.js`'s "warns"
  case, built from a synthetic AOA since a second real sample with a nonzero Transfers figure
  does not exist yet).
- **loc/date extraction reuses `_parseLocAndAsOfDate()`**, the exact same helper
  `parseFobContributors` already uses (title row or filename, whichever has it; the period's
  LAST date, not its first — matches the write target's daily-as-of-snapshot shape). No new
  filename-parsing logic was written; this is "check whether a helper exists before writing one"
  applied directly, and also avoids a circular import (`src/parsers/index.js` already imports
  FROM `inventory-parse.js`, so `inventory-parse.js` importing `locFromFilename`/
  `lastDateFromFilename` back from `index.js` would create a cycle — `_parseLocAndAsOfDate` is
  local to `inventory-parse.js` already, sidestepping that entirely).
- **Food/Paper/Linens/Non-Product-etc. categories are deliberately NOT parsed** — confirmed
  (see above) that nothing in the app reads them. Flagged as a possible future idea, not built.

### Write side (`scripts/qsrsoft-email-parse.mjs`)

- New `'purchase-ledger'` HANDLERS entry: `table: 'fob_rows'`, `parse: (wb, fn) =>
  parsePurchaseLedger(wb, fn)`, `map: mapPurchaseLedgerManual`, `onConflict: 'loc,date'`.
- `mapPurchaseLedgerManual(r)` returns **only** `{loc, date, ops_supplies, updated_at}` — a
  deliberate field-level payload. `fob_rows` has ~24 other columns (sales, base_food_pct,
  raw_waste, comp_waste, ...) that may already carry real data from the monthly FOB Excel upload
  for the same `(loc, date)` row; PostgREST's `upsert` only sets the columns present in the JSON
  body, so a payload this narrow cannot null out or overwrite anything else on an existing row —
  same "never let a manual write clobber other real fields" discipline
  `dispatch-223-autofirst-merge.test.js` guards for a sibling case elsewhere in this repo.
- **⚠️ `fob_rows.loc` is UNPADDED** — measured live (`select distinct loc, length(loc) from
  fob_rows`): `'3708'` (4 chars), `'33222'` (5 chars), never `'0003708'`. This is the OPPOSITE of
  every other manual-upload mapper in this same file (`mapOnHandManual`/`mapVarianceManual`/
  `mapFobContributorsManual`/`mapRegisterAuditManual`/`mapDarManual`/`mapPmixManual` all
  `padStart(7,'0')`, matching their own tables' live conventions). `mapPurchaseLedgerManual` uses
  the file's existing `normLoc()` helper instead (already defined for `mapSalesLedger` etc.) —
  confirmed this is correct by reading the live table, not assumed from the sibling mappers'
  pattern. **Do not "fix" this to match the other mappers without re-measuring `fob_rows.loc`
  first.**

### `ingest-report` filename detection (`supabase/functions/ingest-report/index.ts`)

- New `if (fn.includes('ledger')) return 'purchase-ledger';`, placed AFTER the existing
  `fn.includes('sales ledger')` check. Checked for collision before adding: `detectReportType()`
  returns on first match, so any filename containing `"sales ledger"` already returns
  `'sales-ledger'` before reaching the new line — a bare `'ledger'` needle cannot shadow it.
  Confirmed by a source-text test asserting the `'sales ledger'` check's string index is before
  the new `'ledger'` check's string index in the file.

### Local-watcher filename filter — NOT changed in this repo (same precedent as every prior
addition to this pipeline)

The watcher script lives only on the owner's own Mac, isn't committed here, and this session has
no Remote Control connection to it. **One-line instruction for the owner:** add a `"ledger"`
substring check alongside the existing `"on hand"`/`"variance stat"`/`"contributors"`/`"register
audit"`/`"daily activity report"`/`"product mix"` checks in the watcher script's filter.

### ⚠️ `supabase functions deploy ingest-report` was NOT run from this session

Same outstanding item as every prior pass to this pipeline (Register Audit, DAR-manual, Product
Mix) — the code change is committed and correct, but until someone runs
`supabase functions deploy ingest-report --no-verify-jwt`, a Purchase Ledger file dropped in the
folder uploads fine but tags as `report_type:'unknown'` (same dead-weight outcome the plan doc
already warned about). This deploy covers ALL of this file's accumulated undeployed detection
changes in one shot, not just this one.

## Live correction (ran directly via Supabase service-role, this session, per the standing
schema/DDL-in-a-live-session authorization and the "measure, don't file a gap" standing rule)

```sql
update fob_rows set ops_supplies = 1882.618, updated_at = now()
where loc = '3708' and date = '2026-11-30';
```

Verified by re-select immediately after: `ops_supplies` now reads `1882.618` for
`(loc='3708', date='2026-11-30')`. (`sales` on that same row is `335882.86`, matching the
November Prod Net Sales figure CLAUDE.md already cites for this store/month.)

## Deliberately left out of this dispatch

1. **Food/Paper/Linens/Non-Product-Kids-Meal-Premiums/Non-Product-Other/Other-Charges-or-Credits
   categories.** No consumer anywhere in the app reads any of these `qsr_ebos_daily` columns
   today. Possible future idea: if a panel is ever built to show full eBOS category detail
   (vendor-level food/paper cost), this same report has all of it — but that is a net-new
   feature, not part of closing today's measured gap.
2. **The FOB-Excel upload template's own apparent Ops Supplies gap — a separate, NOT-fixed-here
   finding.** `src/parsers/index.js`'s `parseFOBData()` (the client-side monthly FOB Excel
   parser, sheet `'FOB'` in the Operations Report workbook) already has a 3-alias column lookup
   for Ops Supplies (`fc('Ops Supplies','Op Supplies','Operating Supplies')`) and is structurally
   CAPABLE of extracting a real value — this is not a missing-code gap. But measured live across
   the table's full history: **0 of 1454 `fob_rows` rows, ever, have carried a nonzero
   `ops_supplies` value.** For comparison, `raw_waste`/`comp_waste` (similarly-shaped columns on
   the same row) are nonzero in 1372–1373 of those same 1454 rows — so this isn't a general "this
   table only has ratios sparsely populated" pattern, it's specific to this one column. This
   strongly suggests either (a) the real QSRSoft "Operations Report" FOB sheet's export never
   actually has an "Ops Supplies"/"Op Supplies"/"Operating Supplies" header at all (a different
   column name than any of the 3 aliases, or the figure doesn't live on the FOB sheet in that
   workbook), or (b) it does, but the owner's actual exports have simply never had it filled in.
   **This agent has no real monthly FOB Excel sample to test against** — only the Purchase Ledger
   sample this dispatch was built around — so distinguishing (a) from (b), and fixing whichever
   it is, is explicitly NOT done here. Flagging it rather than guessing at a header string is the
   same standing rule the Product Mix price-column deferral (2026-12-01) already followed.

## Tests

`src/__tests__/dispatch-purchase-ledger-manual-upload-2026-12-15.test.js` (15 cases) — against
the REAL sample file's actual byte content
(`src/__tests__/fixtures/purchase-ledger-03708-2026-11.xlsx`, copied verbatim from the owner's
upload, not a transcribed/synthetic fixture), covering: `detectPurchaseLedgerWorkbook` (true on
the real file, false on an On-Hand export and vice versa, no collision with
`detectFobContributorsWorkbook`); `parsePurchaseLedger` (correct unpadded loc + period-end date,
the exact measured $1,882.618 value, refusal on a header-shape mismatch, refusal when neither
title nor filename carries loc/date, the Total-Transfers-not-netted warn behavior on a synthetic
nonzero-Transfers case); the write-side mapper/HANDLERS registration (field-level payload shape,
unpadded loc, correct table/onConflict); and a source-text check on `ingest-report/index.ts`'s
detection ordering.
