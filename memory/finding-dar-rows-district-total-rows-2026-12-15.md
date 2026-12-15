---
name: finding-dar-rows-district-total-rows-2026-12-15
description: dar_rows (the manual DAR Excel upload table) has 29 loc='0' rows (full district sum) and 14 loc='Total' rows (partial-day snapshots) mixed in with real per-store rows, as recently as yesterday — an ongoing bug, not historical-only. parseDARData had no store-loc validation at all; fixed by reusing the existing STORE_NAMES[loc] real-store check other parsers in this file already use. Existing bad rows deliberately left untouched pending owner sign-off (Tier C).
metadata:
  type: finding
---

# District-total rows mixed into per-store dar_rows (2026-12-15)

## What was found, and re-measured

An automated production check flagged rows with `loc='0'` (29 days, value = the full district
sum) and `loc='Total'` (14 days, partial-day snapshots) sitting in `dar_rows` alongside real
per-store rows. Re-measured independently via direct REST (service-role key) before fixing:

```
GET .../rest/v1/dar_rows?select=loc&loc=eq.0      → content-range: 0-0/29
GET .../rest/v1/dar_rows?select=loc&loc=eq.Total  → content-range: 0-0/14
```

Both counts match the dispatch exactly. Newest date for each: **2026-12-14** — the day before
this check ran. **This is a live, ongoing bug, not a closed historical artifact** — a bad row
was written the day before this was caught.

Spot-checked the actual row content for `2026-12-14`:

```json
{"loc":"0",     "date":"2026-12-14","hour":"","sales":140928.23,"gc":15626, ...}
{"loc":"Total", "date":"2026-12-14","hour":"","sales":140928.23,"gc":15626, ...}
```

Same sales/GC figures under both loc labels — a plausible district-wide daily total across 27
stores (~$5,220/store average), confirming these are genuinely subtotal/total rows, not real
per-store data that happens to have an odd loc value.

## Root cause

`parseDARData` (`src/parsers/index.js`, the parser behind the in-app manual "Daily Activity
Report" Excel upload — confirmed via `src/engine/pipeline.js`'s `type==='dar'` branch, which
calls it directly and pushes the result into `ds.darRows`, which `App.js` then saves via
`saveDarRows()` into this exact table) had **no store-loc validation at all**:

```js
for(let i=1;i<r0.length;i++){const r=r0[i];if(!r||r[C0.loc]==null)continue;
  const loc=String(r[C0.loc]).trim(),hour=r[C0.hour]||'', ...
  rows.push({loc,date:dt,hour, ...});}
```

Any non-null `loc` cell — including a district-total row's `"0"` or `"Total"` — passed straight
through. Unlike several sibling parsers in the same file (`parseOrgStructure`,
`parseRegisterAudit`, and others), which already guard against exactly this with
`if (!loc || !STORE_NAMES[loc]) continue;`.

## Fix

Reused the existing pattern rather than inventing a new one, per the dispatch's own instruction:
a `_realLoc()` helper inside `parseDARData` that normalizes the raw cell the same way
`constants.js`'s `unpadLoc` does (`String(parseInt(raw,10)||'')`) and checks it against
`STORE_NAMES`, rejecting the row if it isn't a real store. Applied to both the Service and Sales
sheet loops (so a district-total row on either sheet is rejected, and the sales-sheet join map
never gets keyed by a bad loc either). A zero-padded real store loc (`"0003708"`) still resolves
correctly and normalizes to `dar_rows`' existing unpadded convention (`"3708"`), unchanged.

New tests (`src/__tests__/dispatch-dar-pmix-manual-upload-2026-12-01.test.js`, 4 added):
`loc='Total'` rejected, `loc='0'` rejected, a zero-padded real loc still resolving, and an
unrelated non-numeric legend-row stray (`'Above Store'`) also rejected — so the guard isn't
narrowly keyed to just the two literal strings seen live.

## What is deliberately NOT done here

**The existing 29 `loc='0'` / 14 `loc='Total'` rows already in `dar_rows` are left untouched.**
Per the dispatch's explicit instruction and CLAUDE.md's Tier C rule (schema/DDL and anything
data-deleting needs the owner's own sign-off, never auto-applied), no migration was written or
run to remove them. **Any code that sums `dar_rows` by date without filtering `loc not in
('0','Total')` (or equivalent) will still double-count against this existing historical data**
until the owner approves a cleanup pass. This fix only stops new bad rows from being written on
the next manual DAR Excel upload.
