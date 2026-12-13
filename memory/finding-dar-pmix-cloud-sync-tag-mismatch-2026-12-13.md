# Finding: DAR/Product Mix manual uploads silently never reached Supabase (2026-12-13)

## Trigger

Owner said "updated all the dar files for each day this month." Per the standing "measure it,
don't reason about it" rule, this was checked against live data rather than taken at face
value — and it was false in a way that mattered: `qsr_dar_manual`'s most recent write was
Dec 6, despite the owner genuinely having uploaded files through Dec 13.

## Root cause

Two bugs, one now-fixed-but-secondary, one load-bearing:

1. **(Secondary, already fixed 2026-12-12, see `finding-dar-filename-date-bug-2026-12-12.md`)**
   `pipeline.js`'s naive 8-digit filename-date regex never matched QSRSoft's real hyphenated
   export name. Real, but not why uploads stopped landing in Supabase — that path only affects
   client-side `ds` construction, not the cloud-sync upload itself.

2. **(Primary, fixed this dispatch) — a `report_type` vocabulary mismatch between the uploader
   and the only consumer that processes `pending_reports` into `qsr_dar_manual`/`qsr_pmix_manual`:**
   - `src/parsers/index.js`'s `detectType()` tags a DAR file `type:'dar'` and a Product Mix file
     `type:'pmix'`.
   - `src/app/App.js`'s upload handler called `uploadReportFile(file, type.type)` — i.e. uploaded
     with `report_type:'dar'` / `'pmix'` verbatim.
   - `scripts/qsrsoft-email-parse.mjs`'s `HANDLERS` object only recognizes the keys `'dar-manual'`
     and `'pmix-manual'`.
   - The processor's query is `.in('report_type', Object.keys(HANDLERS))` — a row tagged `'dar'`
     is never selected. Not attempted, not errored — invisible, forever, with no log line
     anywhere naming the mismatch.
   - Every OTHER manual upload type (ops/ctrl/labor/fob/register-audit) has its own direct
     client-side save function and never goes through this path — DAR and Product Mix are the
     ONLY two manual types entirely dependent on it, which is why this went unnoticed: nothing
     else was broken.

## Measured, live

Queried `pending_reports` directly: 23 real DAR files uploaded by the owner Dec 1–13 (as recent
as 01:45 UTC the morning this was found), correctly parsed and stored as rows, tagged
`report_type:'dar'` (wrong), `source:'manual'`, `processed:false`. Also found 17 older rows
correctly tagged `'dar-manual'`/`source:'local-watcher'` (a separate Mac-based upload path) from
Dec 2, also `processed:false` — these had simply fallen outside the processor's default 4-day
lookback window (`DAYS` in `qsrsoft-email-parse.mjs`, overridable via the workflow's
`workflow_dispatch` `days` input). `qsr_dar_manual` itself: 11016 total rows, most recent write
Dec 6 — i.e. whatever last successfully wrote to that table predates this bug's effective window;
nothing has landed since via the browser-upload path.

## Fix

**Code** (`src/app/App.js`): new exported pure function, same pattern as the file's other small
testable top-of-file helpers:

```js
export function cloudSyncReportTypeFor(detectedType) {
  if (detectedType === 'dar') return 'dar-manual';
  if (detectedType === 'pmix') return 'pmix-manual';
  return detectedType;
}
```

Call site changed from `uploadReportFile(file, type.type)` to
`uploadReportFile(file, cloudSyncReportTypeFor(type.type))`. 2 tests in
`src/__tests__/dispatch-dar-pmix-cloud-sync-tag-2026-12-13.test.js` (maps both types correctly;
every other detected type passes through unchanged).

**Live data correction**: ran `update public.pending_reports set report_type='dar-manual' where
report_type='dar' and source='manual' and processed=false` via the Supabase Management API —
retagged all 23 stuck rows (confirmed via the `RETURNING` clause).

**Triggered processing**: dispatched `qsrsoft-email-parse.yml` via `workflow_dispatch` with
`days=20` (wide enough to also catch the older Dec 2 local-watcher rows that had fallen outside
the normal window) and `debug=1`. Run id `49053340162`.

## What this does NOT fix

Any DAR/Product Mix file uploaded through the browser **before** this fix shipped and still
sitting as `report_type:'dar'`/`'pmix'` anywhere else (there shouldn't be any beyond the 23
already retagged, but this was a live data patch, not a migration — re-check
`pending_reports` for any stragglers if a future gap looks similar).

## Why nobody caught this sooner

No error, no log line, no stale-data banner — the row silently existed, correctly parsed, and
was just never queried by the one consumer that mattered. This is the same shape as #171 (a
stream going silent with nothing to alarm on it) but one layer deeper: #171's fix covers streams
that are *known* to `stream-freshness.js`; this was a write path that never reached the table
`stream-freshness.js` watches at all, so there was nothing to go stale — it just never started.
