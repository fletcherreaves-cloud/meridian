---
name: finding-onhand-variance-manual-upload-2026-11-28
description: "Owner asked for a manual-upload fallback for the two EOM inventory-control streams the QSRSoft compliance pause (2026-11-16) took offline with no fallback: On-Hand (count progress) and Variance Stat (diagnosis). Built, verified against the owner's own real exports, wired into the 3 real consumers (weekly-count-status-report.js, eom-dashboard.js's onHand/variance load, missed-count-report.js via that same state). Bonus fix in the same pass: the Inventory Summary & Usage filename detection was silently broken for the owner's actual export filename."
metadata:
  type: finding
---

# On-Hand / Variance Stat manual-upload fallback (2026-11-28)

## Why

`stream-freshness.js`'s `onHand` ("QSRSoft On-Hand (EOM count progress)") and `variance`
("QSRSoft Variance Stat (EOM diagnosis)") entries have been `paused:true` since the 2026-11-16
QSRSoft Operator Security Notice compliance pause (`memory/finding-qsrsoft-security-notice-2026-11-16.md`).
Unlike FOB and Inventory Summary & Usage, neither had a manual-upload fallback — so the two
views that most directly answer "how far along is this store's count" and "what's driving the
food-cost miss" (`weekly-count-status-report.js`, `eom-dashboard.js`) had no way to stay current
during this EOM window without either a manual `workflow_dispatch` catch-up of the paused
automated pull (same compliance exposure, just lower volume) or nothing at all.

## What ships

QSRSoft's own "On Hand Inventory" and "Variance Stat" report pages
(`v3.myqsrsoft.com/cimt/inventory/on-hand-inventory`, `.../stat-variance`) can be exported to
`.xlsx` by a logged-in person — the sanctioned path the Security Notice itself names. Two new
parsers (`src/parsers/inventory-parse.js`'s `parseOnHandData`/`parseVarianceData`), detected via
`detectType()` (filename hint + content-sniff fallback, `detectOnHandWorkbook`/
`detectVarianceWorkbook`), produce rows in the **exact shape their cloud-loader counterpart
already returns** (`loadQsrOnHand`/`loadQsrVarianceStat`, `src/lib/supabase.js`) — verified
field-for-field against the owner's own real exports (store 0005183, 2026-11-28: 389 on-hand
rows, 243 variance rows, exact values matched).

**Architecture decision (discussed with the owner, not just picked silently):** these rows are
**session-only, device-local** — same as `ds.inventoryRows` (manual Inventory Summary & Usage)
already is, not written to Supabase. Rationale: the real `qsr_onhand`/`qsr_variance_stat` tables
are written only by the service-role automated pull; opening a client write path to them is a
real RLS/blast-radius decision (Tier C per the sweep framework), not a quick add, and a manually-
parsed row is structurally thinner than a real pull (`active`, `yield_lo/hi`, `raw_item_id` all
null — honest gaps, never fabricated) — mixing an incomplete row into the shared cloud table
carries real risk if done carelessly. **This is explicitly NOT the final state** — the owner
wants cross-device visibility and has asked about automating ingestion (Supabase Storage +
Edge Function is the live follow-on direction, not yet built — see Open Items below).

**⚠️ CORRECTED 2026-12-01 — the RLS/blast-radius rationale above was never actually measured,
and it's false. Do not re-raise "opening a client write path is a Tier-C decision" for these two
tables.** Checked live `pg_policies` on production: `qsr_onhand`/`qsr_variance_stat` already
carry the identical `"... : public write"` / `for all using (true)` policy as `audit_rows` and
`fob_rows` — both of which `saveAuditRows`/`saveFobRows` already write to directly from the
client, successfully, today. The write path was never closed; nobody had checked. **The in-app
Data Manager upload now DOES save On-Hand/Variance Stat to Supabase immediately** —
`saveOnHandManual`/`saveVarianceManual` (`src/lib/supabase.js`), wired into `App.js`'s
`handleFiles` the same way `saveAuditRows`/`saveFobRows` already are (track fresh rows via
before/after diff on `ds.onHandRows`/`ds.varianceRows`, save right after the merge loop).

The thin-row concern is real but solved, not a reason to stay session-only: a new `source`
column (`'auto'` | `'manual'`, `schema.sql`, applied 2026-12-01) lets the real automated pull
(`qsrsoft-onhand-pull.mjs`/`qsrsoft-variance-pull.mjs`, tags every row `source:'auto'`) always
outrank a manual upload for the same `(loc,period,wrin)` — owner-specified priority rule
(2026-12-01): auto always wins when present, but whatever source IS present should populate
what it can. `saveOnHandManual`/`saveVarianceManual`'s shared `_upsertAutoPriority()` helper
enforces this by checking which of a manual batch's keys already have a `source:'auto'` row
before writing, and dropping those from the upsert — a manual row never clobbers a real pull's
row, but freely overwrites another manual row (no cross-manual protection, same freshest-wins
discipline every other manual table in this app already has). The monitored-folder route
(`mapOnHandManual`/`mapVarianceManual`, Open Item 1 below) is ALSO tagged `source:'manual'` —
it's a human export too, not the real API pull, so it gets the same protection against being
overwritten by, or overwriting, the real pull incorrectly.
`src/__tests__/dispatch-onhand-variance-save-on-upload-2026-12-01.test.js` (6 tests) covers the
payload shape and the auto-priority skip logic.

**Merge discipline:** `mergeManualGapFill()` (`src/engine/eom-inventory.js`) — a manual row NEVER
overrides a `(loc,wrin)` the cloud already covers for that period, same "auto always wins"
discipline every other manual-upload stream in this app follows. Wired into the 3 real call
sites: `weekly-count-status-report.js`'s own `loadQsrOnHand` loop, and `eom-dashboard.js`'s
`load()` (which also feeds `MissedCountReportModal` via its `onHand` state, so that view needed
no separate change).

**Deliberately NOT wired** (scope boundary, stated per CLAUDE.md's "spell out what was deferred"
rule): `security-panel.js`, `spot-check-ruler-view.js`, `at-a-glance.js`, and `fob-eom.js`'s own
`loadQsrVarianceStat` calls — secondary/diagnostic consumers, not the primary EOM
progress-tracking surfaces the owner asked about. They keep working off cloud-only data (empty
during the pause) until/unless a future pass extends the same merge to them.

## Bonus fix: Inventory Summary & Usage filename detection

Testing the owner's own real "Inventory Summary and Usage" export live-caught a pre-existing
bug: `detectType()`'s filename check (`fn.includes('inventory summary')&&fn.includes('usage')`)
only matched a SPACE-separated filename. The owner's actual saved file is
`..._Inventory_Summary_and_Usage_...xlsx` (browser/OS rewrites spaces to underscores on save) —
the space-only check never matched it, so it fell through to `type:'unknown'`. Same filename-
drift failure class the "Labor Analysis Summary Report" check elsewhere in this same file already
guards against with its own dual space/underscore match; this one entry had simply never gotten
that treatment. Fixed to match both forms.

## A real cross-module bug caught before merge, not after

`detectOnHandWorkbook`/`detectVarianceWorkbook` originally used `inventory-parse.js`'s own
lazily-readied module-scoped `XLSX` binding. `detectType()` (`parsers/index.js`) calls them from
a context that only guarantees **its own** `XLSX` is ready (`ensureParsersXLSXReady()`) — not
inventory-parse.js's (`ensureInventoryXLSXReady()`). Measured: 12 of 13 existing test files that
call `ensureParsersXLSXReady` never also call `ensureInventoryXLSXReady`, and running the full
suite caught exactly one of them crashing the moment `detectType()` reached the new checks.
Fixed by having both detect functions read cells directly off the already-parsed workbook's own
cell-reference format (`_cellRowsNoUtils()`) instead of going through either module's `XLSX.utils`
— removes the cross-module readiness coupling entirely rather than patching the one test file
that happened to catch it. `parseOnHandData`/`parseVarianceData` themselves are unaffected (production
only ever reaches them after both readiness promises have resolved, via App.js's `handleFiles`).

## Verification

- Both parsers run against the owner's real files: 389 on-hand rows / 243 variance rows, exact
  field values matched by hand against the source spreadsheet.
- 18 new tests (`src/__tests__/dispatch-onhand-variance-manual-upload-2026-11-28.test.js`):
  detection (own-type-true / other-type-false), field mapping, the percent-string parsing
  (`"-0.21%"` → `-0.21`, matching `mapVarianceRows()`'s own convention, not a `/100` fraction),
  the never-fabricate-null gaps, the filename dual-form fix, and `mergeManualGapFill`'s
  never-override behavior.
- Full suite (941 files / 8,598 tests) and `npm run build` both clean; payload budget unaffected
  (no new eager import — everything routes through `inventory-parse.js`'s existing lazy-loaded
  XLSX path).

## Open items (explicit, not silently dropped)

1. **Cross-device / durable storage — ✅ BUILT AND LIVE 2026-11-28 (owner approved the production
   step the same day; see #3 for the deploy detail).**
   Rather than opening client RLS write access to `qsr_onhand`/`qsr_variance_stat` directly, this
   reuses the EXISTING Storage + Edge Function + scheduled-parse pipeline the emailed QSRSoft
   reports already go through (`supabase/functions/ingest-report`'s `qsr-reports` bucket +
   `pending_reports` row → `scripts/qsrsoft-email-parse.mjs`'s scheduled parse-and-upsert, same
   GitHub Action/cron already running at ~1pm/~4pm CT) — see "check whether a helper exists
   before writing one" (CLAUDE.md Dev Rules). Since that script is plain Node, it imports
   `parseOnHandData`/`parseVarianceData` from `inventory-parse.js` DIRECTLY — the exact same
   parsers already verified against the owner's real exports above, zero porting, zero drift.
   `ingest-report`'s `detectReportType()` now recognizes On-Hand/Variance filenames; two new
   mapper functions (`mapOnHandManual`/`mapVarianceManual`, exported for test) re-pad `loc` to 7
   chars and rename `yield`→`yield_val`/`pctOfSales`→`pct_sales` to match the real
   `qsr_onhand`/`qsr_variance_stat` columns (confirmed against `supabase/schema.sql`'s DDL
   including its later `alter table ... add column` lines for the variance yield/pct/raw-item
   fields — not derived from the code under test). `upsertRows()` generalized to take a per-
   handler `onConflict`/`requireKeys` (`'loc,period,wrin'` for these two, vs. the pre-existing
   `'loc,date'` default) since neither new table has a `date` column. 10 new tests
   (`dispatch-onhand-variance-local-watcher-ingest-2026-11-28.test.js`), plus the existing
   `node-parser-consumers-init-xlsx.test.js` ratchet extended to also guard
   `inventory-parse.js`'s own separate lazy-XLSX contract (a second, independent module-level
   `XLSX` binding from `parsers/index.js`'s — missing this call crashed one of the 12 existing
   Node consumers before, per that bug's own section above; same risk class for a 13th consumer).
   Full suite (942 files / 8,609 tests) and `npm run build` both clean.
2. **Deep-link bookmarks — ✅ BUILT 2026-11-28, delivered to the owner.** One-click bookmarks into
   QSRSoft's own On-Hand/Variance Stat report pages, pre-filled with `?location=<nsn>` (URL
   patterns taken from `qsrsoft-onhand-pull.mjs`/`qsrsoft-variance-pull.mjs`'s own link-builders).
   **Owner-corrected live** (critical, not a guess): Variance Stat's class param has no "all
   classes" keyword — the real "All" value is the explicit list `class=C,F,P` (Condiment, Food,
   Paper; Non-Product deliberately excluded). On-Hand's own class-param equivalent was asked
   about but never independently confirmed by the owner — if a future session touches this
   bookmark set, re-ask rather than assume On-Hand follows the same convention Variance does.
3. **Monitored-folder auto-ingestion — ✅ BUILT, DEPLOYED, AND VERIFIED END-TO-END 2026-11-28.** A
   shell script + launchd agent (`~/Meridian EOM Uploads`, no Node/polling — launchd's
   `WatchPaths` fires the script only when something in the folder changes) POSTs new `.xlsx`
   files straight to `ingest-report` with a dedicated `X-Ingest-Secret` — see item 1 above for
   the pipeline it feeds. **Deliberately a SEPARATE secret (`LOCAL_INGEST_SECRET`), not a
   reuse/rotation of the Gmail poller's existing `INGEST_SECRET`** — this agent session cannot
   read back either secret's current value (write-only by design) and has no way to update the
   Gmail Apps Script's config, so reusing/rotating the existing one would have risked silently
   breaking that live pipeline with no way to fix it from here.
   **Owner approved both production steps same-day; both run and confirmed live:**
   `supabase secrets set LOCAL_INGEST_SECRET=...` (confirmed: a second real-world upload attempt
   with the wrong/no secret would now 401) and `supabase functions deploy ingest-report`
   (confirmed: `supabase functions list` shows `ingest-report` at version 13, up from 11 at
   session start). **Smoke-tested against the real pipeline, not just locally:** POSTed the
   owner's own real On-Hand Inventory export (store 0005183) to the live `ingest-report` URL with
   the real anon key + the new secret → `200 {"ok":true,"type":"onhand"}` → confirmed a real
   `pending_reports` row (`report_type:"onhand"`) → ran `node scripts/qsrsoft-email-parse.mjs`
   for real against production → **389 rows landed in `qsr_onhand`**, exact match (field-for-
   field, e.g. `BUN/REG BB 3.1` / 84 cases / $0.1656 / $835.53) to the parser-level verification
   earlier in this file. This is real, legitimate data for a real store/period — not a throwaway
   test row to clean up; the compliance pause meant that period's `qsr_onhand` coverage was
   otherwise gap-filled only client-side until this run. The watcher script's own bundle (handed
   to the owner earlier the same session) already has the real secret + anon key baked in and
   needs no further change — `install.sh` is safe to run now.
   **Unrelated, pre-existing bug surfaced by this same live run, NOT part of this change and not
   fixed here:** the SAME parse run failed one other, older handler —
   `labor_exceptions_detail_daily` upsert rejected a time-of-day value ("12:02") as invalid for a
   `numeric` column. Spawned as a separate suggested task rather than scope-creeping this PR;
   this has presumably been silently failing since that handler shipped (upsert errors are
   caught and logged, never thrown, so a run reports success even with this failing in it).
4. **Automating the QSRSoft pull itself — explicitly ruled out, don't re-raise.** Asked directly
   (2026-11-28) whether a non-API automation (e.g. a browser-automation script driving the
   export click) could sidestep the compliance pause. No: the Security Notice's Section 2.4
   prohibits "automated tools downloading/extracting," which covers browser-driven automation
   exactly as much as a raw API call — the transport mechanism isn't what the letter cares
   about. Nothing changes here; the human-export step stays human.
