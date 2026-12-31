---
name: finding-manual-inventory-detail-2026-12-17
description: "Card req-1797520000001: the retired QSRSoft login pulls' month-end inventory detail (transfers, waste, raw item) re-fed from the owner's own manual exports into three parallel *_manual tables; per-stream table design, ingest wiring, loader fallback, what the EOM Change Monitor can and cannot show, and how it was verified"
metadata:
  node_type: memory
  type: finding
---

# Manual month-end inventory detail (2026-12-17)

The retired login pulls fed `qsr_transfers`, `qsr_waste` and `qsr_raw_item_detail`; all three froze at 2026-11-14 (see
`archive-qsrsoft-login-pulls-2026-12-17.md`). The owner sent real manual exports of the same QSRSoft screens for one store,
2026-12-01 to 2026-12-17: Transfer Report, Raw Waste & Promo Detail, Completed Waste Detail, Raw Item. No owner values are
recorded here, in the tests (synthetic fixtures only) or in the PR. Source rules: manual uploads, the QSRSoft MCP connector or
LifeLenz only; nothing in `archive/qsrsoft-login-pulls/` was touched.

Owner, on how these export: transfers are store by store; waste is two reports, by store; the raw item variance report is one
item at a time per store. The Raw Item parser exists, but **no bulk workflow was built for it.**

## Table design (one decision per stream, all parallel to the frozen tables)

| Stream | New table | Grain / key | Why not the old table |
|---|---|---|---|
| Transfers | `qsr_transfers_manual` | one row per transfer LINE; PK `(loc, entered_at, dir, counterparty, wrin, line_seq)` | The export has no transfer id and no header total. The loader groups lines sharing `entered_at+dir+counterparty` into one transfer (synthetic id `m:...`) and sums its own lines for `transferTotal`. A synthetic id written into `qsr_transfers` (`transfer_id bigint`) would collide with real ids. |
| Waste (raw + completed) | `qsr_waste_period_manual` | one row per (item, unit cost) per REPORT SPAN; PK `(loc, wtype, period_start, period_end, item_key, unit_cost)` | `qsr_waste` is event-level (a day, a time, a manager, an eID token). The exports are period totals with no per-row date. Writing them there would invent a date and feed every event rule a fake giant event. |
| Raw item | `qsr_raw_item_detail_manual` | `(loc, period, wrin)` with the same `history` jsonb shape | A re-export would have to read-modify-write the live row. A parallel table keeps the frozen history pristine; the loader unions the two with `mergeRawItemHistory`. |

All three: 7-char padded `loc`, `tenant_id` stamped by `set_tenant_id()`, tenant policies plus a RESTRICTIVE per-loc
`<table>_loc_scope` policy (copied from `qsr_raw_item_info`), DDL in `supabase/schema-manual-inventory-detail-2026-12-17.sql`.

- **Re-upload = upsert, newest report wins** (`src/lib/manual-inventory-write.js`). A file replaces the span it covers as a set
  (upsert first, then prune rows the file no longer contains; no prune behind a failed upsert). A report with an EARLIER
  `period_end` than the stored rows never overwrites them (older, narrower file re-uploaded late). Waste: a wider later span
  supersedes narrower stored spans; partially overlapping spans are both kept and `selectWastePeriods` picks non-overlapping
  coverage newest-end first, so a day is never counted twice. Raw item: merged into stored history (incoming wins on a shared event key).
- Waste rows are NEVER summed across different unit costs (cost stays exact; dollar-weighted). Only a literally repeated
  (item, unit cost) pair inside one file is summed.

## Parser facts worth keeping

- Store number and range come from the FILENAME. Waste/transfer rows carry `period_start/period_end`, never a fake day.
- Map by column POSITION from the header row (the export drops empty cells).
- Transfers: `busn_dt` = the 4am business day of `Date Entered` via `businessDate()`; the wall-clock stamp is kept untimezoned.
  A row with no `Date Approved` is `pending` (the Diagnose "not posted" flag).
- Raw Item: the day-header rows ("Thursday, December 17, 2026") ARE the business date (an event at 04:00:33 on the 17th sits under
  the 16th). `Event Created` is wall clock and kept as `createdAt`. Export is newest-first; history is stored ascending.
- **Sign convention: no negation.** The export uses QSRSoft's UI convention (negative = short), which equals what the old stored
  history held AFTER `mapRawItemHistory`'s sign flip. Confirmed on the On Hand chain: a count's Variance = counted on hand minus the prior On Hand.
- A count with blank Variance / $ Difference is a zero (QSRSoft blanks an exact match), not a gap. Count events store
  `qtyChange` = the counted on-hand (the old shape's convention); every event also carries `onHand` so the chain can be audited (`checkRawItemChain`).
- `item_class` is not in the export; the writer borrows it from the store's `qsr_onhand` row for that WRIN.

## Ingest wiring (HANDLERS keys = pending_reports.report_type = Data Manager detectType type)

`transfers-manual`, `waste-raw-manual`, `waste-completed-manual`, `raw-item-manual`.
`ingest-report`'s `detectReportType` (filename, underscores read as spaces): `transfer report`; `raw waste` + `promo`; `completed waste`;
`\braw item\b`. They run before the bare `ledger` needle and steal none of the existing types (tested against the live function text).
`scripts/qsrsoft-email-parse.mjs` HANDLERS use a per-handler `write` (replace-as-a-set), plus a new `--types=a,b` flag for a targeted run.
Data Manager: `detectType` (filename-only) routes the four names; `App.js` uploads them to `pending_reports` under the handler key with no client parse.
Latency: the cron (1pm / 4pm CT, and every 30 min inside the EOM count window) does the write, so a drop lands in hours, not instantly.

**The Mac watcher lives only on the owner's machine** (`watch-eom-uploads.sh` + launchd agent, see the FOB Contributors finding), so its
filename filter is NOT in this repo. It has to forward four more name patterns: `transfer report`, `raw waste`, `completed waste`, `raw item`
(case-insensitive, underscores or spaces). Same one-line edit as the "contributors" addition; reinstall = reload the launchd agent after editing.

## Loader fallback and what the EOM Change Monitor can and cannot show

- `loadQsrTransfers` and `loadQsrRawItemDetail` return frozen + manual rows in ONE shape (`src/lib/manual-inventory-read.js`, lazy). Transfers: `summarizeTransfers`,
  `flagUnmatchedTransfers` and the Diagnose `transfers` check read the December rows. Counterparties not in the loaded store set are skipped, so a single-store
  upload raises no false "phantom transfer"; once more stores' transfer files are loaded the mirror check starts to apply.
- Raw item: Diagnose / Change Monitor / count cadence / count-timing read the December events. Only items the owner has exported exist; the rest of the store's items have NO
  history after 2026-11-14.
- **Waste: per-event timing is gone.** `loadQsrWaste` still returns only the frozen event rows. The new `loadQsrWastePeriods` returns period totals, surfaced as one
  info-level Diagnose line (`WASTE_PERIOD_CHECK`, appended in `eom-dashboard.js`, deliberately NOT in `DEFAULT_CHECKS`/`eom-diagnosis.js` to stay out of the eager bundle;
  $0 into the roll-up). Spike, session, per-manager share, static-nightly-value and the District Waste Scan need events and CANNOT run on these. The upside: waste
  is now per ITEM (WRIN / menu item) with unit cost, which the old event table never had.
- Not wired (still read the frozen tables directly): `scripts/eom-diagnose.mjs`, `scripts/eom-snapshot-pull.mjs`, `scripts/security-rules-run.mjs`, `supabase/functions/eom-share`,
  `sage-chat` `query_eom_recount_impact`. Follow-ups; the edge functions need a redeploy.

## Which raw items matter most if only a handful get pulled by hand

Pull one per month-end for the items that drive the Variance Stat dollars: the top few by `|$ variance|` in that month's Variance Stat file (usually the proteins: beef patty,
chicken, fries, and the biggest fountain/dairy item). The Change Monitor's recount verdicts and the "when did the variance occur" answer only exist for an item that has a Raw Item
file, and the old pull's own top-50 rule shows the long tail has little dollar value.

## Verification (live, 2026-12-17)

- DDL ran through the Management API; policies listed from `pg_policies` (4 tenant + 1 restrictive `_loc_scope` per table).
- Samples went through the real path: file to `qsr-reports`, `pending_reports` row (source `local-watcher`, report_type from the real `detectReportType` text),
  then `scripts/qsrsoft-email-parse.mjs --types=...`. Re-run: identical counts (idempotent). Service-role readback: transfers 29, waste 150 (36 raw + 114 completed), raw item 1 (one item, 68 events).
- Internal reconciliation (there is NO overlap with the old tables, which stop at Nov 14, so a side-by-side comparison is impossible and none was invented):
  transfer line sums equal the file's own Total row; each waste file's rows sum to its Grand Totals row (the raw file within a $0.0002 rounding difference, the completed file exactly);
  the raw item On Hand chain held on every one of the 67 checked steps; transfers In vs Out are reported, not expected to match (a single store's side only).
- Waste vs the Contributors report: the latest Contributors file that covers this store ends Dec 14, three days before these waste exports end, and Contributors holds the FOB
  waste components, not item detail. Both waste figures here are higher than the Dec 1-14 Contributors figures, as three extra days should make them. An exact tie-out needs a
  Contributors file through Dec 17.
- RLS through real RLS: anon key alone gets 401 / 42501 on all three. A throwaway GM user (anon key + its own JWT, profile scoped to the store) reads 29 / 150 / 1; an in-scope canary insert
  is allowed and an insert for another store is blocked (42501); re-scoped to another store or an empty scope: 0 rows and 0 rows updated. Throwaway auth user and profile deleted afterwards.
- Eager gzip budget: 847.09 KB before, 848.60 KB after (budget 850). New parse/write/read code is lazy; the remaining eager cost is the loader stubs, `detectType`, the App.js branch and one extra shared chunk.

## Cadence for the owner

- Transfer Report: per store, once a week, and at month-end (the whole month).
- Raw / Completed Waste: per store (two files), weekly while the month runs and once at month-end for the full-month total. A later, wider range replaces the earlier one.
- Raw Item: only for items under investigation, one item per file, any time; later exports merge into the stored history.

## 2026-12-30: the Food-Cost Diagnosis now reads the by-time Waste export

`buildDiagResult` took `wasteByLoc` from the frozen `qsr_waste` alone, so the three waste checks (patterns, inflation, session)
showed "awaiting data" for every December store although `qsr_waste_entries_manual` held all 27 (measured, service role). Only the
Waste scan used `mergeWasteForScan`. `wasteByLoc` is now built from that same merge, so popup, recap drafts and scan agree.
On live December rows the three checks return 58 findings across 27 stores.

`diagnosisSources` + `DiagSourceNote`: the popup names the Variance Stat file (end date from its filename in `pending_reports`) and
the Waste file behind it. The FOB strip and the item list come from different exports; the owner holds a store's Variance Stat until
its count is complete, so an older item list is normal and the note is worded as a next step, not an error.

Still "awaiting data" by design: the five Raw Item checks (that export is one item at a time) and Purchases.
Still reads the frozen waste/transfer tables: `scripts/eom-diagnose.mjs`.

## Store Share link reads the uploaded files (2026-12-31, v6.347)
- `eom-share`'s `refresh` answer now carries the uploaded waste entries, transfer lines, raw item history, the Operations Report FOB rows and daily product sales for the one linked store (`supabase/functions/eom-share/live-rows.js`, pure, tested). `src/engine/eom-share-live.js` (`buildSharedReport`) rebuilds the report on the page with the same readers the dashboard uses, loaded on demand so it stays out of the entry chunk.
- Also fixed there: the FOB percent (no `qsr_fob` row since 2026-11-29 has product sales), this month's targets missing from the report text, the frozen `qsr_transfers` mapping reading columns that do not exist, and `period-31` being refused by Postgres in shorter months.
- Employee ids are dropped (`dropEmployeeIds`) from rows and from the saved copy. No store has two people with the same exported name, so grouping by person is unaffected (measured 2026-12-31).
- The full report prints "Transfers to check" only for transfers not posted or with no matching side (2 in December); large posted ones stay in the popup's list.
- Measured with service role on December data: link text equals the in-app text for 27 of 27 stores.
