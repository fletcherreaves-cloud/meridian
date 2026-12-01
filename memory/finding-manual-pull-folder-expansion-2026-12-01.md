---
name: finding-manual-pull-folder-expansion-2026-12-01
description: "Owner asked to expand the local-watcher monitored folder (currently on-hand + variance stat only) to cover three more Tier-1 manual-pull candidates from memory/plan-manual-pull-schedule-2026-11-16.md: DAR-manual, Register Audit, Product Mix. All three automated sources were confirmed stale by direct query before building anything. Register Audit shipped (clean 1:1 schema match); DAR-manual and Product Mix were scoped and deliberately NOT built -- each has a real shape mismatch against its automated table that would risk writing wrong/incomplete data, the same mistake class as the same-day variance-stat wrong-month incident."
metadata:
  type: finding
---

# Manual-pull folder expansion (2026-12-01) — Register Audit shipped, DAR/Product Mix deferred

## Why these three, and why measured first

`memory/plan-manual-pull-schedule-2026-11-16.md`'s Tier 1 list (existing upload path, just needs
a recurring habit) named DAR-manual, Register Audit, Product Mix, and Shift Manager Summary as
not-yet-wired-into-the-local-watcher. Before building anything, re-measured each candidate's real
automated-pull staleness directly (not assumed from last month's doc):

| Table | Automated pull | Measured `max(date)` | Cron status |
|---|---|---|---|
| `qsr_daily_activity` | DAR | **2026-11-17** (14 days stale) | `schedule:` commented out |
| `audit_rows` | Register Audit | **2026-11-16** (15 days stale) | `schedule:` commented out |
| `qsr_product_mix` | Product Mix | **2026-11-15** (16 days stale) | `schedule:` commented out |

All three are genuine, currently-active gaps (QSRSoft Operator Security Notice compliance pause),
not hypothetical — confirmed, not reasoned about.

## What shipped: Register Audit

`src/parsers/index.js`'s `parseRegisterAudit` already existed (built for the client-side manual-
upload UI) and, verified directly against `audit_rows`' live `information_schema.columns`, already
produces a field-for-field match: `drawerSales`→`drawer_sales`, `cashOSDollar`→`cash_os_dollar`,
`tRedBCnt`→`t_red_b_cnt`, etc. — a clean drop-in, no parser changes needed.

- **`scripts/qsrsoft-email-parse.mjs`**: new `mapRegisterAuditManual(r)` (re-pads loc to 7 chars,
  converts the parsed `Date` to `YYYY-MM-DD`, defaults `register_type:'cashier'` since the manual
  export carries no register-type column of its own — matches `qsrsoft-register-audit-pull.mjs`'s
  own `mapRow()` default, so manual rows upsert under the same type and get naturally superseded
  once the automated pull resumes). `emp_id`/`emp_token`/`manual_ref_cnt` left `null` (real gaps,
  never fabricated — the manual export doesn't carry per-employee ids). New `'register-audit'`
  HANDLERS entry: `table: 'audit_rows'`, `onConflict: 'loc,date,emp,register_type'` (the real PK,
  confirmed live), `requireKeys: ['date','emp']`.
- **`supabase/functions/ingest-report/index.ts`**: `detectReportType()` now maps any filename
  containing `"register audit"` → `'register-audit'` (mirrors `detectType`'s own needle in
  `src/parsers/index.js`).
- **Local-watcher filename filter — NOT changed in this repo, same precedent as the FOB
  Contributors pass (2026-11-30).** The watcher script lives only on the owner's own Mac, isn't
  committed here, and this session has no Remote Control connection to it. Gave the owner the
  one-line instruction instead: add a `"register audit"` substring check alongside the existing
  `"on hand"`/`"variance stat"`/`"contributors"` checks in the script's filter.
- **⚠️ `supabase functions deploy ingest-report` was NOT run from this session** — blocked by the
  auto-mode permission classifier as a destructive action. The `detectReportType()` code change
  is committed and correct, but **the deployed Edge Function still has the OLD detection logic
  until someone runs the deploy** (`supabase functions deploy ingest-report --no-verify-jwt`).
  Until then, a Register Audit file dropped in the folder uploads fine but tags as
  `report_type:'unknown'` (same dead-weight outcome the plan doc warned about for the other
  undetected types) — **this is the one action item left for the owner**, not optional cleanup.

Tests: `src/__tests__/dispatch-register-audit-manual-upload-2026-12-01.test.js` (9 cases) — parser
tests against a SYNTHETIC fixture (built from `parseRegisterAudit`'s own documented grouped-row
shape, not a real owner-supplied file, unlike the FOB Contributors test which had one — flagged in
the test's own header so a future reader doesn't mistake it for verified-against-a-real-export),
plus the mapper/HANDLERS write-side tests following the FOB Contributors test's exact precedent.

## What was deliberately NOT built: DAR-manual

`qsr_daily_activity`'s real schema (~65 columns) stores **raw service-time components**
(`dt_untilserve`, `dt_untilstore`, `dt_heldtime`, `dt_trans_cnt`, etc.) — `metric-source.js`'s
`oepe`/`r2p` metrics are *derived* from these raw legs (`oepeNumSec` / `dtTransCnt`), there is no
stored `oepe`/`r2p`/`ctp` column on this table at all. The manual "Daily Activity Report" export's
existing parser (`parseDARData`, `src/parsers/index.js`) extracts the OPPOSITE: already-computed
`oepe`/`oepePk`/`r2p`/`ctp`/`sales`/`gc`/`check` ratios, with no raw transaction counts or
service-time components to reverse-engineer the real columns from.

**Writing `parseDARData`'s output into `qsr_daily_activity` directly would not work** — there are
no columns to put the computed ratios into, and a partial upsert of only the ~9 fields this parser
has would either silently null out the other ~55 columns (on a new row) or leave them stale (on an
existing one), while never actually populating the raw legs `metric-source.js` reads. The data
would load into the table and look like it worked, while OEPE/R2P would still read as missing or
stale for that period — exactly the kind of silent half-fix the "measure, don't reason" standing
rule exists to catch, and the same mistake class as this same session's earlier variance-stat
wrong-month incident (data that lands successfully but means something different than intended).

**The correct path, not yet built:** a NEW dedicated table (e.g. `qsr_dar_manual`) mirroring
`parseDARData`'s own narrow shape (`loc, date, hour, oepe, oepe_pk, r2p, ctp, sales, gc, check`),
registered as an additional LAST-RESORT fallback source in `metric-source.js`'s `srcs` arrays for
`oepe`/`r2p`/`ctp`/sales/gc/avgCheck (the same auto-first architecture `opsRows`/`glimpseRows`
already use as precomputed-ratio fallback sources — confirmed live: `oepe`'s own `srcs` array
already lists `['opsRows','oepe']` and similar, so adding `['darManualRows','oepe']` is the right
shape of change, just not a trivial one — it touches a per-metric fallback chain that several
panels read, needs its own loader in `supabase.js`, an App.js eager-load entry, and a new schema
migration). Scoped but not built in this pass — a real follow-on, not a someday nicety.

## What was deliberately NOT built: Product Mix

`qsr_product_mix`'s real onConflict/PK is `loc, date, item, price` — **price is part of the
uniqueness key**, and `parsePMixData` (`src/parsers/index.js`) does not extract a price column at
all (its own `C` object only looks for Menu Item #, Units Sold, Disc Qty, Offer Discount $, Desc,
Family Group — built for the client-side family/discount aggregate view, which never needed
price). Without a real price value, an upsert against this table's actual key is either impossible
(no value to supply) or would require fabricating one — not acceptable per the same "never invent
a value a source doesn't give you" standard the FOB Contributors `enrich` hook (sums real
`sales_ledger_daily` rows rather than back-calculating from rounded percentages) and the on-hand/
variance parsers (explicit error on a missing required column, never a silent default) already
hold to elsewhere in this exact pipeline.

**Two real paths, neither attempted this pass:** (a) check whether the real QSRSoft Product Mix
export actually has a price column the parser simply never asked for (likely, since item-level
sales reports almost always carry one) — if so, extend `parsePMixData` to extract it, then this
becomes a clean drop-in like Register Audit; (b) if not, the same dedicated-new-table pattern as
DAR-manual. **Neither can be resolved without a real sample export** — this agent has none, and
guessing the column header wording risks shipping a parser that silently matches nothing (the
`findCol`/`fc` lookups fail closed to `-1`, which several of this report's own existing error
paths already guard against, but a guessed header string that's merely CLOSE to the real one
could match wrong). Next step: get a real "Product Mix" export sample from the owner before
writing this parser extension.

## Update (same day) — DAR-manual and Product Mix built after all, per owner's explicit go-ahead

Owner's response to the above: *"Probably move right in to the others as well. Can't hurt to have
them there."* Built both, but NOT by forcing them into their automated tables' real schemas (the
shape mismatches above are real and unchanged) — instead via two NEW dedicated tables that
sidestep each mismatch entirely, same safety posture as the deferral above, just resolved by
building the correct shape rather than skipping it:

- **`qsr_dar_manual`** (`supabase/schema.sql`) mirrors `parseDARData`'s own narrow shape (`loc,
  date, hour, oepe, oepe_pk, r2p, ctp, sales, gc, check_avg`), PK `(loc, date, hour)`. Registered
  as the LAST entry in `metric-source.js`'s `oepe`/`r2p`/`sales`/`gc`/`avgCheck` `srcs` arrays —
  confirmed by reading `metricDaily`'s own resolver that `srcs` are checked strictly in order and
  a hit returns immediately (never reaching the `derive` ratio-from-raw-legs fallback below it),
  so placement matters: `darManualRows` sits after every existing source including `opsRows`
  (the pre-existing manual tier for `oepe`/`r2p`), and for `avgCheck` specifically it sits in the
  same position `laborRows` already occupies ahead of that metric's own `derive` step — not a new
  precedent, the existing design already ranks a manual `srcs` entry above a `derive` fallback.
  `LAZY_FILL_SOURCES` gained `darManualRows` (`metric-source.js`) + a `loadDarManual` loader
  (`src/lib/supabase.js`, bounded 60-day window, same shape as `loadQsrOnHand`) + a
  `configureLazyFill` registration (`App.js`) — loaded on demand the first time a chain actually
  needs it, never eagerly at startup, same pattern as `auditRows`/`wasteRows`/`pmixRows`. `ctp`
  has no existing standalone metric in `metric-source.js` to register against — stored in the new
  table regardless (real data, worth keeping) but no new metric pipeline was invented for it; that
  would be a product decision (does CTP deserve its own tracked metric?), not a wiring task.
- **`qsr_pmix_manual`** keys on `(loc, date, item)` — no `price` in the key at all, sidestepping
  the uncertainty rather than guessing a column name against a real file this agent never saw.
  `parsePMixData`'s own rows carry no `loc`/`date` (built for a client-upload flow that supplies
  both from context), so the HANDLERS `parse` step derives them from the filename itself
  (`locFrom`/`lastDateFrom`, same numeric-prefix / "last date = as-of end date" convention
  `_parseLocAndPeriod`/`parseFobContributors` already established). `pmixManualRows` is registered
  in `LAZY_FILL_SOURCES` and has a working loader (`loadPmixManual`), but **deliberately has no
  panel-level consumer wired yet** — merging it into the Pricing Engine's existing `ds.pmixRows`
  display (`labor-tools.js`) would touch a panel with its own bounded/wide-tier fetch logic this
  agent hasn't fully audited, and rushing that merge risks the same mistake class this whole file
  exists to avoid. The data lands in the real table either way (satisfies "can't hurt to have them
  there" literally); showing it in the Pricing Engine is a real, scoped follow-on, not done here.

New HANDLERS entries (`scripts/qsrsoft-email-parse.mjs`): `'dar-manual'` → `qsr_dar_manual`
(`onConflict: 'loc,date,hour'`), `'pmix-manual'` → `qsr_pmix_manual` (`onConflict:
'loc,date,item'`). New filename detection (`ingest-report/index.ts`): `"daily activity report"`/
`"daily_activity"` → `'dar-manual'`, `"product mix"`/`"product_mix"`/`"pmix"` → `'pmix-manual'`
(mirrors `detectType`'s own needles in `src/parsers/index.js`).

Tests: `src/__tests__/dispatch-dar-pmix-manual-upload-2026-12-01.test.js` (15 cases — parser
tests against synthetic fixtures built from each parser's own documented shape, same caveat as
the Register Audit test; write-side mapper/HANDLERS tests; a filename-derivation test for
Product Mix's loc/date-from-filename step). `src/__tests__/metric-source-lazy-fill.test.js`
updated (`LAZY_FILL_SOURCES` now includes `darManualRows`/`pmixManualRows`) + one new test
proving `darManualRows` actually resolves for `oepe` as the last-resort fallback via the real
`metricDaily` resolver, not just a registry-membership check.

**⚠️ Three manual steps outstanding, none done from this session (destructive-action permission
classifier blocked each one):**
1. **Schema DDL** — `supabase/schema.sql`'s new `qsr_dar_manual`/`qsr_pmix_manual` table
   definitions need to actually be run against production (Supabase SQL editor, or `supabase db
   query --yes`). Until this runs, both new HANDLERS entries will fail every upsert with a
   "relation does not exist" error the moment a matching file is dropped in the folder.
2. **Edge Function deploy** — `supabase functions deploy ingest-report --no-verify-jwt` (also
   still outstanding from the Register Audit pass above — covers all three new filename
   detections in one deploy, not three separate ones).
3. **Local-watcher filename filter** — add `"daily activity report"`/`"product mix"` substring
   checks alongside the existing ones, same one-line-instruction pattern as every prior addition
   to this pipeline (watcher script lives only on the owner's Mac, not committed here).

## Standing note

All three new wirings (Register Audit, DAR-manual, Product Mix) deliberately avoided writing into
their richer automated tables where the shapes didn't match — Register Audit got a clean 1:1
drop-in because its shape genuinely matched; DAR-manual and Product Mix got dedicated tables
instead of a forced fit. Don't reach for the "just upsert into the automated table" shortcut on a
future manual-pull candidate without first checking its shape against the real target schema the
way this file did.
