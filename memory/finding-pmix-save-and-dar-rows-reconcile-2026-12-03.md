# Product Mix save-on-upload + dar_rows/qsr_dar_manual reconciliation (tasks #52/#53, 2026-12-03)

## Task #52 — Product Mix save-on-upload

On-Hand and Variance Stat's save-on-upload already shipped 2026-12-01 (commit `25f6ef2`). This
closed the one piece still missing: Product Mix.

**Why it needed different handling than On-Hand/Variance:** `parsePMixData(wb)` (`src/parsers/
index.js`) carries no `loc`/`date` on its own rows — it was built for the client upload flow,
which historically just displayed `ds.pmixData` (keyed by filename, holding `{rows, byFamily}`)
without ever needing a loc/date per row. The Node local-watcher script's `'pmix-manual'` HANDLERS
entry already solved this by deriving both from the filename (`<loc>_Product Mix_<start>_to_
<end>.xlsx`), via two small regexes (`locFrom`/`lastDateFrom`) that lived only in
`scripts/qsrsoft-email-parse.mjs`.

**What shipped:**
- `locFromFilename`/`lastDateFromFilename` — moved from being local-only in the Node script into
  `src/parsers/index.js` as real exports, so both the client upload path and the Node watcher
  agree on the exact same convention instead of risking two hand-copied regexes drifting apart.
  The Node script's own `locFrom`/`lastDateFrom` are now thin aliases to the shared functions —
  zero behavior change there, confirmed by the pre-existing `pmix-manual` parse test still
  passing unchanged.
- `saveProductMixManual(rows)` (`src/lib/supabase.js`) — plain upsert into `qsr_pmix_manual`,
  `onConflict:'loc,date,item'`. **No auto-priority check** (unlike `saveOnHandManual`/
  `saveVarianceManual`): `qsr_pmix_manual` has no `source` column and no real auto-pull
  counterpart at its own key grain — `qsr_product_mix` (the automated table) keys on
  `(loc,date,item,PRICE)`, which `parsePMixData` never extracts, so a manual row can never
  collide with a real pull row on the full key. Same precedent as `audit_rows`/`fob_rows`'
  manual saves (plain upsert, public-write RLS already in place, verified directly against
  `supabase/schema.sql`'s `qsr_pmix_manual` definition — no migration needed).
- `App.js`'s `handleFiles`: since `ds.pmixData` is keyed by filename (not a flat accumulating
  array like `onHandRows`/`varianceRows`), the "what's fresh this batch" diff is file-based —
  track `Object.keys(currentDS.pmixData)` before the upload loop, then after merging, any new
  filename key is this batch's fresh data. For each new file, derive `loc`/`date` from the
  filename and flatten `pmx.rows` with those attached, then call `saveProductMixManual`. A
  filename that doesn't carry a recognizable store number/date is skipped with a console warning
  (still viewable in-session, just not persisted) rather than guessed.

**Tests:** `src/__tests__/dispatch-onhand-variance-save-on-upload-2026-12-01.test.js` gained a
`saveProductMixManual` describe block (payload shape, missing-key row dropping, empty-batch
no-op). `src/__tests__/dispatch-dar-pmix-manual-upload-2026-12-01.test.js` gained a
`locFromFilename`/`lastDateFromFilename` describe block for the shared helpers directly.

## Task #53 — qsr_dar_manual vs dar_rows reconciliation

**The finding:** `qsr_dar_manual` (added 2026-12-01, for the Node local-watcher's manual DAR
ingestion) and `dar_rows` (the original, much older table, fed by the in-app Data Manager's
client-side DAR upload) turned out to have the **identical column shape** — `loc, date, hour,
oepe, oepe_pk, r2p, ctp, sales, gc, check_avg, updated_at`, same `(loc,date,hour)` primary key.
Nothing in the memory trail that introduced `qsr_dar_manual` (`finding-manual-pull-folder-
expansion-2026-12-01.md`, `finding-dar-manual-prod-net-sales-2026-12-02.md`) compared it against
`dar_rows` — the duplication looks like an oversight, not a deliberate decision.

**Who actually reads each one, confirmed by grep, not assumed:**
- `dar_rows` (via `ds.darRows`, loaded eagerly at startup): read **directly** by ~8 panels —
  `forecast.js` (Hour View/Dayparts/Capacity), `labor-tools.js` (DAR stats tab), `analytics.js`,
  `signals.js`, `curated-home.js`, `at-a-glance.js`, `morning-brief.js`, `lifelenz.js`. Never
  referenced inside `metric-source.js`'s `METRIC_SOURCES` at all (confirmed: no `darRows` string
  anywhere in that file, only `darManualDailyRows`).
- `qsr_dar_manual` (via `darManualDailyRows`, metric-source.js's lazy-fill): read **only** as the
  very last fallback leg in the `sales`/`gc`/`oepe`/`r2p`/`avgCheck` metric chains. Never read
  directly by any panel.

So the Node watcher's manually-uploaded DAR data was invisible to every one of `dar_rows`' direct
consumers — it only ever reached 5 metric chains, and only when every better source (auto pulls,
LifeLenz, labor rows) had nothing for that day.

**What shipped — dual-write, not a retarget:** `scripts/qsrsoft-email-parse.mjs`'s `'dar-manual'`
handling now writes the SAME already-mapped rows into `dar_rows` in addition to `qsr_dar_manual`
(mirrors the existing `ops_report`→`ctrl_rows` and `labor-exceptions`→`labor_exceptions_detail_
daily` secondary-write precedent already in this file's `main()`). This was chosen over
retargeting `darManualDailyRows`'s read path onto `dar_rows` instead of `qsr_dar_manual`, for one
concrete reason: `loadDarManual()` returns `date` as a plain string, while `loadDarRows()` returns
`date` as a `Date` object — `aggregateDarManualDaily`'s grouping key (`${r.loc}|${r.date}`) and
every downstream consumer of its output would need re-verifying against the different type. A
dual-write of already-computed rows touches zero read-path code and carries none of that risk,
at the cost of one extra `qsr_dar_manual` table that nothing but the fallback chain still reads
(left in place — dropping it is a DDL action outside this session's reach, and it costs nothing
to leave unused).

**The one real gotcha, not safe to skip:** `mapDarManual()` zero-pads `loc` to 7 characters
("0003708") for `qsr_dar_manual` — harmless there, since `loadDarManual()`'s own reader already
re-strips it (`String(parseInt(r.loc, 10))`). But `dar_rows`' existing convention (via
`saveDarRows`, the in-app client upload path) is **unpadded** ("3708"), matching what
`parseDARData` extracts raw off the sheet — and none of `dar_rows`' ~8 direct consumers normalize
`loc` themselves (unlike `qsr_daily_activity`'s consumers, which already have to, per this
file's standing loc-padding trap warning). Writing the Node script's padded rows straight into
`dar_rows` would have silently duplicated every store under two different `loc` strings. Fixed
with a small exported transform, `toDarRowsPayload(mappedRows)`, that re-strips the padding back
off before the `dar_rows` upsert — directly unit-tested rather than only exercised through a
full `main()` integration test.

**Net effect:** the local-watcher's manually-uploaded DAR data is now visible everywhere
`ds.darRows` already is, not just the 5-chain fallback — a real, intended behavior change
(more data reaching more panels), not just plumbing.

## Testing

- `src/__tests__/dispatch-dar-pmix-manual-upload-2026-12-01.test.js`: +2 describe blocks
  (`toDarRowsPayload`, `locFromFilename`/`lastDateFromFilename`), 6 new tests. All pre-existing
  tests in this file (`mapDarManual`, `HANDLERS['dar-manual']`, `HANDLERS['pmix-manual']` parse)
  still pass unchanged, confirming the `locFrom`/`lastDateFrom` alias swap is behavior-identical.
- `src/__tests__/dispatch-onhand-variance-save-on-upload-2026-12-01.test.js`: +1 describe block
  (`saveProductMixManual`), 3 new tests.
- Full suite + build run after both changes — see the shipping commit for the exact counts.
