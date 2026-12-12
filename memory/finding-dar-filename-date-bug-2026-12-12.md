# Finding: DAR manual-upload filename-date bug — root cause + protection (2026-12-12)

## What was wrong

`src/engine/pipeline.js`'s two `'dar'` branches (`buildDS` and `mergeDS` — same logic, duplicated)
extracted the upload date with `(filename||'').match(/(\d{8})/)` — an unbroken 8-digit run. The
real QSRSoft export name is `Daily_Activity_Report_YYYY-MM-DD_<n>.xlsx` (hyphenated, trailing
sequence number — the owner's actual file was literally
`Daily_Activity_Report_2026-12-12_1.xlsx`). The regex never matched, so every such upload
silently fell back to `new Date()` — today's date, not the report's real date. Caught only
because the owner was re-uploading ~10 different days in one sitting to fill the Dec 3–12
`qsr_dar_manual` gap (the DAR-pause fallback table); every one of those would have landed on
today instead of its own date.

## Why it happened (git-archaeology, not guessed)

- The buggy code was introduced in `5b563023` ("v5.812: Targets vs Actual TPPH/OEPE/KVS/R2P use
  Σ/Σ rollup", 2026-11-16) — the same sweep commit that first added the `'dar'` upload type to
  `pipeline.js` at all.
- `lastDateFromFilename()` — the shared helper that actually handles the hyphenated form
  correctly — **did not exist yet**. It was added two weeks later, in `aaa48edf` ("Product Mix
  save-on-upload + dar_rows/qsr_dar_manual reconciliation", v5.887, 2026-12-01), for the
  server-side `qsrsoft-email-parse.mjs` ingest pipeline — a different pipeline entirely.
- So this isn't the usual "didn't check whether a helper exists" trap — the helper genuinely
  didn't exist when the buggy code was written. The gap is the other direction: once the shared
  helper *did* exist, nobody revisited the two already-written `pipeline.js` call sites to pick
  it up. Classic "a correct helper arriving later doesn't retroactively fix existing duplicates."
- Worth noting: `pipeline.js`'s own sibling `'ops_report'`/`'combined'` branch (added earlier, a
  few lines down) already had a far more robust filename-date cascade (8-digit → hyphenated →
  MM/DD/YYYY → month-name → sheet-name fallback) at the time the `'dar'` branch was written. The
  `'dar'` branch could have matched that existing pattern in the same file and didn't — a plain
  "copy the neighbor's robustness" miss, independent of the shared-helper timing question above.

## Fix + protection against reverting

Commit `b02bf665` (then carried through the branch's later commits): both `'dar'` branches now
try `lastDateFromFilename()` first, fall back to the legacy 8-digit form, then to today — same
shared helper `qsrsoft-email-parse.mjs` already uses, so there's now one real implementation
behind both pipelines' date-from-filename logic for this format, not two.

Protection is `src/__tests__/dispatch-72-c2-pipeline-builds-filename.test.js`'s "dar filename-date
extraction handles the real hyphenated QSRSoft export name" block: asserts `buildDS` AND `mergeDS`
both resolve the correct date from the real hyphenated filename shape, and that the legacy
unhyphenated form still works. A revert back to the 8-digit-only regex fails these tests
immediately — this is a regression test by construction, not just a feature test.

**Not done, deliberately**: did not rebuild the `'dar'` branches to match `'ops_report'`'s full
multi-format cascade (MM/DD/YYYY, month-name, sheet-name fallback). DAR filenames are a single
vendor-generated format, not the free-form human-named drops `'ops_report'` has to tolerate — the
two-tier `lastDateFromFilename` → legacy-8-digit → today fallback is proportionate to that, and
matching the full cascade would be over-engineering for a format this constrained. Revisit only if
QSRSoft's own export naming changes again.
