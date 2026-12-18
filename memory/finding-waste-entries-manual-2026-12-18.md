---
name: finding-waste-entries-manual-2026-12-18
description: "The QSRSoft Waste export grouped By Time (one row per entry: when, who, type, source, $) as a third manual waste stream, qsr_waste_entries_manual: why it is the better waste export, parsing and reconciliation facts, detection rules, the EOM Waste Analysis card, and the watcher line"
metadata:
  node_type: memory
  type: finding
---

# Waste entries by time (2026-12-18)

Owner asked which of two waste exports is better; the by-time one "probably gives us more information, such as dates and who entered", and approved it. It is the
event-level stream the retired pull fed into `qsr_waste`; the two period-total exports (`finding-manual-inventory-detail-2026-12-17.md`) stay for item-level cost. No owner values are recorded here or in tests.

## What the export is
Header `Time | Submitted By | Type | Source | $ Amount`, filename `<loc>_Waste_<start>_to_<end>`. Each day opens with a date-only row carrying that day's totals
("Raw Waste: $x | Completed Waste: $y | Raw Promo: $z"), then its entries, then a `Total` row. Types: Raw Waste, Completed Waste, Raw Promo. Source: BOS / Web / MobileApp.

## Table and writes
`qsr_waste_entries_manual` (DDL `supabase/schema-waste-entries-manual-2026-12-18.sql`, tenant policies + restrictive per-loc policy, same as `qsr_transfers_manual`).
PK `(loc, entered_at, wtype, submitted_by, source, line_seq)`; `busn_dt` = the business day; `submitted_by` kept exactly as exported (name plus employee id).
Writer = the transfers rule: replace the window `[period_start, period_end]` of business days the file covers (upsert, then prune what the file no longer has), and never overwrite or prune rows from a report with a LATER period_end.

## Parsing facts
- **Business day = the day header the entry sits under**, and it equals `businessDate()` of the timestamp on every entry measured (18 of 108 sample entries were before 4am and all sit under the previous day), so this is consistent with the transfer parser, which uses `businessDate()` directly. `parseWasteEntries` exposes any disagreement as `rows.busnMismatches`.
- The day-summary and Total rows are not entries; they are the per-day and whole-file self-check (`checkWasteEntries`): 0 breaks on the sample.
- Raw Promo is its own type (`promo`), not folded into raw.

## Reconciliation (live sample, store 03708, 2026-11-16 to 2026-12-18)
108 entries, 31 business days with entries, 8 people. Entry sums equal the file's own Total row for all three types. Raw Waste $643.0959 vs the Raw Waste & Promo Detail grand total
$643.0957 (a $0.0002 four-decimal rounding difference, the same to the cent); Raw Promo $14.8615 vs the detail report's promo $14.8614. (Values are from the owner's report and stated here only as the reconciliation evidence the owner asked for.)

## Detection (must not steal or be stolen)
Server (`ingest-report`) and client (`detectType`): `^\d{3,7} waste \d{4}-\d{2}-\d{2}` on the lowercased, underscores-as-spaces name, placed after the Raw Waste & Promo Detail and Completed Waste Detail rules.
`src/__tests__/dispatch-waste-entries-manual-2026-12-18.test.js` runs 22 known export filenames through the real function text; each lands on exactly one type, `Waste_Report_Summary` and `Wastewater_` are not claimed.
Needs an `ingest-report` redeploy for watcher drops (Data Manager detection is client-side).

## Where it shows
EOM dashboard, the Waste Analysis modal (the existing waste surface): `src/views/waste-entries-card.js`, lazy with the dashboard. For the stores in scope and the selected month: $ by business day split raw / completed / promo,
entries and $ by who submitted, entries by source. Names follow the EOM panel's existing role/scope gates (CLAUDE.md name-visibility rule). It renders nothing when no entries are exported for the scope and month.
Still event rules not wired: the Diagnose spike/session/per-manager checks and the District Waste Scan still read the frozen `qsr_waste` only; pointing them at these entries is the natural next step (they need `{dt, tm, type, amount, manager}`, which this table can supply; `emp_token` vaulting for names is not done here).

## Watcher
Line 54 of the owner's Mac watcher filter gets one more pattern: `*_waste_20[0-9][0-9]-*` (tested with bash `case` on the lowercased names: matches `03708_waste_2026-11-16_to_2026-12-18.xlsx`, not the raw-waste/completed-waste detail names, `wastewater`, or `notes_waste_2025`).
