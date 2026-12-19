---
name: finding-waste-scan-entries-2026-12-18
description: "The District Waste Scan and its drill-in now read qsr_waste_entries_manual (manual Waste export by time) with the frozen qsr_waste only as a per-store-day fallback; how the merge avoids double counting, how each scan rule behaves on the new shape, and what was deliberately left alone"
metadata:
  node_type: memory
  type: finding
---

# Waste scan on the waste-entries table (2026-12-18)

Owner: "point the waste scan at the new data". `scanWaste` (`src/engine/eom-waste-scan.js`) and the Waste Analysis modal's drill-in (`wasteEventsFor`) read `qsr_waste`, a login-pull table frozen at 2026-11-14, so
every date after it scanned empty. They now read `qsr_waste_entries_manual` (`finding-waste-entries-manual-2026-12-18.md`). No owner names or values in this file or the tests.

## The merge (`mergeWasteForScan`, `src/engine/manual-inventory-detail.js`)
- Entry mapping to the engine shape: `busn_dt -> dt`, time of day of `entered_at -> tm`, `wtype -> type` (raw / completed), `submitted_by -> manager` (the export's "Name - eid"), `edited` false (the export has no edited flag).
- **Raw Promo is left out**: it is promotional product, not tossed food, and the old event table never carried it as waste.
- **The new table wins.** A frozen `qsr_waste` row is kept only when no export covers that store-day. "Covered" = the store has an export whose own `[period_start, period_end]` contains the business day, so a day the export spans with no entries (a zero-waste day) is still covered and the frozen table cannot add rows on top of it. Loc is unpadded on both sides (`parseInt`), so `0003708` and `3708` match.
- `loadQsrWasteEntries` now returns `periodStart/periodEnd` for that coverage test.
- The dashboard feeds the scan and drill-in from a memo over `(wasteEntries, waste)`. The Diagnose waste checks still read `waste` (frozen) as before; only the scan and its SAGE hand-off changed.

## Do the rules still make sense on this data
- **Session (manager x day)**: keyed on `dt`, now the business day, so an entry at 01:30 joins the previous shift's session (tested: a $150 + $150 session split across midnight is one $300 session). Manager strings are consistent per person ("Name - eid").
- **Concentration** (one manager owns >= 40% of a store's waste and >= $100): works on the by-time data; it reads high wherever one person does most of the logging, so treat it as "who to talk to", not an accusation.
- **Spike** (a day >= 2.5x the store's median, only counted inside the EOM count window): unchanged; flagged nothing on Nov or Dec.
- **Uniform / static value** is **OFF for export rows** (owner: "Turn it off"). The export's amounts are units x item cost, so a repeated one-unit waste of the same item matches to the cent and the rule's guessed-amount premise does not hold. `mergeWasteForScan` marks export rows `origin:'export'`; `scanWaste` skips them in that rule only (no inference from other fields). Frozen `qsr_waste` rows keep it. Session, concentration and spike are unchanged.

## Live run (service role, 2026-12-18; counts only here, names and dollars are in the PR thread)
November: entries and the few frozen rows merged, flags across session and concentration (uniform is off for export rows). December: the frozen table has no rows, so every flag comes from the new table; the old scan returned zero for December.

## Fix recorded (same PR)
The first cut destructured ten results from an eight-entry `Promise.all` in the dashboard's load effect, so neither `loadQsrWasteEntries` nor `loadQsrWastePeriods` was ever called (and the period-total waste line on main was never fed either). Fixed; a test reads the effect itself (destructure length = entries, positions, caught to []), because a loader-only test passes with the wiring reverted. 25 panel tests mock `supabase.js` with a fixed loader list and needed the two new loaders added.
