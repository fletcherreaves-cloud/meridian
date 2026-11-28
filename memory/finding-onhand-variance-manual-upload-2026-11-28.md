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

1. **Cross-device / durable storage.** Current scope is session-only by design (see above). The
   owner wants this to survive a reload and be visible from another device/login "at some point,
   not critical today." Discussed direction: Supabase Storage bucket + an Edge Function
   (service-role, same trusted path the automated pulls already use) rather than opening client
   RLS write access to `qsr_onhand`/`qsr_variance_stat` directly — not yet built.
2. **Deep-link bookmarks.** Owner asked for one-click bookmarks straight into QSRSoft's own
   pre-filtered On-Hand/Variance Stat report pages (reusing the exact URL patterns
   `qsrsoft-onhand-pull.mjs`'s own `onHandLink()` and `qsrsoft-variance-pull.mjs`'s equivalent
   already build) — a pure navigation shortcut, the export click stays a human action, zero
   compliance exposure. Being built as a follow-on in the same session.
3. **Monitored-folder auto-ingestion.** Owner asked for a watched folder that auto-uploads
   exported files without a manual drag-and-drop into the app. Real design point still open:
   this needs either a small script running on the owner's own machine (watches a local folder,
   pushes to a Supabase Storage bucket or Edge Function) or scopes into the same Storage +
   Edge Function piece as item 1 — explicitly NOT something a cloud chat session can run
   unattended in the background (Remote Control's computer-folder connection needs a live,
   approved session each time, not a silent always-on watcher). Not yet built; needs one more
   design decision before starting.
4. **Automating the QSRSoft pull itself — explicitly ruled out, don't re-raise.** Asked directly
   (2026-11-28) whether a non-API automation (e.g. a browser-automation script driving the
   export click) could sidestep the compliance pause. No: the Security Notice's Section 2.4
   prohibits "automated tools downloading/extracting," which covers browser-driven automation
   exactly as much as a raw API call — the transport mechanism isn't what the letter cares
   about. Nothing changes here; the human-export step stays human.
