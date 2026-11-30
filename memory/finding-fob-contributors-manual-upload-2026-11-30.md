---
name: finding-fob-contributors-manual-upload-2026-11-30
description: "Owner (2026-11-30, same thread as the 2026-11-28 on-hand/variance manual-upload fallback): 'how can i supply the most current FOB numbers so the reports are accurate' during the QSRSoft Operator Security Notice compliance pause, then supplied a real 'Contributors Current Month' export for store 03708 asking if it 'might be the report it's using.' It is — wired it into the same local-watcher pipeline that already feeds On-Hand/Variance Stat."
metadata:
  type: finding
---

# FOB Contributors manual-upload fallback (2026-11-30)

## Context

The automated `qsr_fob` pull (the daily QSRSoft scrape feeding the EOM Dashboard's 🔬 Diagnose
report's FOB dollar layer) is schedule-paused since 2026-11-16 for the same QSRSoft Operator
Security Notice compliance reason as the On-Hand/Variance pulls (CLAUDE.md). Unlike those two,
FOB had no manual-upload fallback at all until now — CLAUDE.md's External Data Sources table
still lists it as "📤 Manual (Excel upload)" generically, but nothing actually wired an Excel
upload into `qsr_fob`.

Owner asked two things in one message: (1) is On-Hand + Variance alone enough to use Diagnose
meaningfully, (2) how to supply current FOB numbers. Answered (1) by reading `eom-dashboard.js`'s
`buildDiagResult`/`runDiagnosis` (`eom-diagnosis.js`): yes — on-hand/variance/waste/transfers/
rawItems are sufficient for count-completeness + variance-driver diagnosis; `fob` is an optional
extra dollar-narrative layer, not a gate (`c.sales` falsy → `data.fob = null`, report still runs).
For (2), the owner then supplied a real export, "Contributors Current Month" (store 03708,
2026-11-01_to_2026-11-29), asking if it might be the right report. It is.

## Why this report is the right shape (not a guess — traced the real consumer)

`fobSnapshotByStore(fobRows, period)` (`src/engine/eom-inventory.js:128`) does **not** sum/
aggregate `qsr_fob` rows across a month. It picks the single **latest-dated** row per store
within the period and uses its 6 dollar components as-is. That only makes sense if `qsr_fob`'s
daily rows are themselves MTD-cumulative snapshots — which is exactly the shape of a "Current
Month" Contributors report pulled once (or periodically): each pull's Actual $ column is already
the running MTD total as of that pull. So there's no reconciliation/delta-reconstruction needed —
a single row write per store/date, dated the day the report covers THROUGH.

**Cross-verified the column mapping against the real file, not assumed:** the 6 controllable
components' Actual $ sum to EXACTLY the file's own "Food Over Base" Actual $ row —
661.55 (Completed Waste) + 483.6 (Raw Waste) + 6562.03 (Condiments) + 1237.71 (Emp/Mgr Meals) +
3161.54 (Variance Stat) − 142.87 (Unexplained) = **11963.56**, matching the file's "Food Over
Base" row exactly. This is `fobSnapshotByStore`'s own comment ("6 controllable components") and
confirms `comp_waste_amt`/`raw_waste_amt`/`condiments_amt`/`emp_mgr_meals_amt`/
`stat_variance_amt`/`unexplained_amt` is the right field set, not a guess.

**One real gap**: this report has no sales figure, and `eom-dashboard.js`'s FOB-components gate
(`const pct = v => sales ? v/sales : null`) requires a real `prod_sales_amt` for the whole FOB
components object to resolve non-null — without it, Diagnose runs but silently skips the FOB
dollar narrative, same as today. Rather than back-calculate sales from the report's own ROUNDED
percentage columns (26.93% of an unknown total ≈ ~$323k, a worse estimate), the pipeline
cross-queries `sales_ledger_daily` — an already-flowing, NOT paused, email-ingested stream
(unaffected by the QSRSoft compliance pause) — for the exact MTD dollar sum over the same window.
Measured for 03708/2026-11: `sales_ledger_daily` gave **$318,912.15** (28 of 29 days present) vs.
the back-calculated ~$323,042 — a real, material difference, and the API/measured figure is the
one actually used.

## What shipped

Reused the SAME Storage + Edge Function + scheduled-parse pipeline the 2026-11-28 On-Hand/
Variance fallback already built (`memory/finding-onhand-variance-manual-upload-2026-11-28.md`) —
"check whether a helper exists before writing one" (CLAUDE.md Dev Rules) — rather than a new
ingestion path:

1. **`src/parsers/inventory-parse.js`**: new `detectFobContributorsWorkbook(wb)` +
   `parseFobContributors(wb, filename)`. Detects on header needles `['category', 'target',
   'actual $']`; parses by CATEGORY LABEL (not column position, since this report has no WRIN
   rows to anchor on) via a `FOB_CONTRIB_CATEGORIES` lookup table. Pulls loc + the as-of date from
   the title row via a new `_parseLocAndAsOfDate` (distinct from the existing
   `_parseLocAndPeriod` used by on-hand/variance — this report needs the range's exact END date
   for `qsr_fob`'s `loc,date` PK, not just the start month). Refuses (`[]`) rather than writes an
   understated total if any of the 6 required controllable components fails to parse — e.g. a
   renamed category or wrong report shape. Discounts/coupons and Base Food stay honest nulls if
   absent (not in the required 6). The two derived/display-only rows (Food Over Base, Total Food
   Cost) are deliberately skipped, not mis-mapped onto a real field.
2. **`scripts/qsrsoft-email-parse.mjs`**: new `mapFobContributorsManual(r)` (re-pads loc to 7
   chars, same convention as the on-hand/variance mappers; keyed only by real `qsr_fob` columns
   per `supabase/schema.sql`'s DDL) + new `enrichFobContributorsWithSales(rows)` — an async
   per-row Supabase query the main loop now awaits via a new, generic `h.enrich` hook (`if
   (h.enrich) rows = await h.enrich(rows)`, right after the existing sync `parsed.map(h.map)` and
   before `upsertRows`) since `h.map` itself is called via plain `.map()` and can't be async.
   `enrichFobContributorsWithSales` sums `sales_ledger_daily.all_net_sales` for
   `[month-start, as-of date]` using the SHORT (un-padded) loc form that stream keys on — writes
   an honest `prod_sales_amt: null` (never a fabricated 0) when no matching rows exist, and on a
   query error logs it and passes the row through unchanged rather than writing a bad value.
   `fob-contributors` registered in `HANDLERS` with the default `onConflict:'loc,date'`/
   `requireKeys:['date']` (matches `qsr_fob`'s real PK, no override needed).
3. **`supabase/functions/ingest-report/index.ts`**: `detectReportType()` now maps any filename
   containing "contributors" → `'fob-contributors'`.
4. **Local-watcher filename filter — NOT changed in this repo; told the owner the one-line fix
   directly.** The watcher script (`watch-eom-uploads.sh` + its launchd agent) lives only on the
   owner's own Mac — it was handed to him directly in the 2026-11-28 session and isn't committed
   here, and this session has no live Remote Control connection to that machine
   (`list_computer_folders` still returns both of its folders as `not_available`). Rather than
   blindly regenerate a replacement script (risking dropping his real baked-in secret/anon key),
   gave him the exact one-line instruction: add a check for `"contributors"` alongside the
   existing `"on hand"`/`"on-hand"`/`"variance stat"` filename-substring checks in the script's
   filter, so Contributors exports dropped in the watched folder actually get forwarded to
   `ingest-report` instead of being silently ignored. `ingest-report` and `qsrsoft-email-parse.mjs`
   are both already correct and deployed-pending regardless of this edit.

## Verification

- `detectFobContributorsWorkbook`/`parseFobContributors` tested against the real file's exact
  values (fixture built from the actual export, not guessed) — including the 6-component-sum
  cross-check against the file's own "Food Over Base" row, confirming the mapping independently
  of the code under test.
- `mapFobContributorsManual` tested against the real `qsr_fob` DDL column list (copied from
  `supabase/schema.sql`, not derived from the mapper) — same precedent as the on-hand/variance
  write-side tests.
- `enrichFobContributorsWithSales` tested with a mocked Supabase chain: correct loc
  normalization (short form), correct `[month-start, as-of]` window, correct sum, honest null on
  no match, unchanged-row passthrough on a query error.
- `ingest-report`'s Deno `detectReportType` change verified via source-text regex (Deno is
  outside this repo's Vitest/Node coverage — same precedent as the 2026-11-29 EOM sync-button
  fix's own scan of `trigger-dar-sync/index.ts`).
- New test file: `dispatch-fob-contributors-manual-upload-2026-11-30.test.js` (15 tests).
- Full suite + `npm run build`: see commit body for the exact counts (run both with and without
  ambient Supabase env vars, matching this session's standing verification bar).

## Not yet deployed / not yet live

- ✅ **RESOLVED END-TO-END 2026-11-30 (same day, do not re-diagnose) — real data confirmed landing
  in `qsr_fob` for 27 of 28 stores.** Getting here took far more than one deploy; the paragraph
  below this one is the REAL root cause, superseding this file's own earlier (wrong) "version 14,
  DONE" claim. Final verification: `node scripts/qsrsoft-email-parse.mjs` parsed all 28 dropped
  Contributors files into `qsr_fob` (1 row each, upserted on `loc,date`); spot-checked store
  `0003708`/`2026-11-29` field-for-field against the real file (`comp_waste_amt`/`raw_waste_amt`/
  `emp_mgr_meals_amt`/`stat_variance_amt`/`unexplained_amt` matched exactly; `condiments_amt`/
  `discount_coupons_amt`/`total_base_food` differed slightly from the EARLIER sample file examined
  in this same finding — expected, since the watched-folder export was pulled at a later point in
  the day, not a parsing bug); `prod_sales_amt` real and non-null for 27/28 stores (the one null,
  `0044689`, is the new Lindsay location with no `sales_ledger_daily` history yet — an honest null,
  not a defect, consistent with the owner's own earlier note that this store hasn't done its first
  EOM count).

- ⚠️ **REAL ROOT CAUSE of the whole-afternoon 401 saga (superseding this file's own earlier "version
  14, DONE" claim above) — the owner's local Mac checkout of this repo had not been pulled since
  BEFORE the local-watcher feature existed.** `git log` on his machine showed `HEAD -> main,
  origin/main` sitting at `a03ea904` (#2039) while the real `fletcherreaves-cloud/meridian` main
  was at `c4416df8` (#2074) — dozens of merges ahead, missing the entire `okGmail`/`okLocal`/
  `LOCAL_INGEST_SECRET` local-watcher auth logic (`grep -c 'okGmail\|LOCAL_INGEST_SECRET'` on his
  file returned **0**). Every `supabase functions deploy ingest-report` he ran today — including
  the one this file originally reported as "DONE" at version 14 — silently republished that stale
  code, overwriting a correctly-working version that had been deployed by an earlier session and
  was still live when On-Hand/Variance succeeded at 17:38-18:13 CT. This is why the SAME exact
  secret value, confirmed byte-for-byte correct and freshly re-set server-side, kept 401ing no
  matter how many times the function was redeployed or the secret re-synced — the deployed CODE
  itself had no idea `LOCAL_INGEST_SECRET` existed. `ezbr_sha256` staying constant across versions
  14→17 (3 separate deploys) was the tell in hindsight — it only finally changed once he ran
  `git pull origin main` and redeployed from the correct, up-to-date checkout (version 21,
  confirmed via a live probe: `HTTP 200`, not 401). **Lesson for any future session walking the
  owner through a Supabase deploy on his own machine: confirm `git log --oneline -1` matches the
  real repo's current `main` HEAD *before* trusting any `supabase functions deploy` output from
  that machine — "Deployed Functions on project ... ingest-report" prints success unconditionally,
  regardless of how stale the local source actually is.** Also: never trust a mid-diagnosis
  secret/UUID read off a screenshot (OCR can misread 0/O, 1/l) — route every such value through a
  file-to-command pipe with zero manual retyping on either end, as this session eventually did via
  `grep | sed` feeding `supabase secrets set` directly.

- The watcher script's filename-filter edit — ✅ **DONE, confirmed working** (owner applied the
  `sed` one-liner this session; real files are now flowing through it end-to-end, per the
  verification above).
- The client-side in-app drag-drop path (`src/parsers/index.js`'s `detectType()` /
  `src/engine/pipeline.js`'s type dispatch, the same session-only fallback on-hand/variance also
  have) was deliberately NOT extended to Contributors in this pass — the owner's workflow here is
  the watched folder, not in-app upload, and the on-hand/variance precedent shows that path is a
  separate, session-only mechanism anyway (`ds.onHandRows`/`ds.varianceRows`, never persisted) —
  not what feeds the Diagnose report's `qsr_fob` read. Worth adding later only if the owner
  specifically wants in-app drag-drop for this report too.
- This covers ONE store per upload (the report is per-location, per the owner's own framing of
  the file: "it is per location"). No multi-store batching was needed or attempted — each
  store's Contributors export is its own file with its own title-row loc, same as on-hand/
  variance.
