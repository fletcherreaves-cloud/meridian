# Verify against export (Data Manager), 2026-12-16

Owner ask: "let's do that for sure" (periodic bulk upload to catch errors). Built the verify half.
Code: `src/engine/export-verify.js` (pure diff), `src/views/export-verify.js` (Data Manager panel, lazy),
tests `dispatch-export-verify-2026-12-16.test.js`, `dispatch-export-verify-wiring-2026-12-16.test.js`. Changelog 6.180.

## What it does
Upload an Operations Report exported BY DAY. It parses with the upload path's own parsers
(`parseCtrlData`/`parseOpsData`/`parseOpsSalesData`), reads stored rows with the upload path's own loaders,
and lists every store-day/field that differs. Nothing is written until Apply; a before-values JSON per table
downloads first. Last-year (`*LY`) fields are never compared (see below).

## Measured on the owner's Jan 1 to Dec 15 export (read-only, service-role loaders)
- ops_rows: 6,193 of 6,193 stored store-days match. 2,825 export store-days are not stored (the known Jul-Oct gap).
- ctrl_rows: 5,349 of 6,463 match. 1,094 differ on laborPct only (plus a few dozen on actVsNeed/avgRate/tpph/spph/actHrs/crewHrs). 2,937 not stored.
- ops_sales_daily: stored LY was the export's LY shifted by exactly one day (same-calendar-date vs 364-day basis), so LY is excluded.

## OPEN PRODUCT DECISION (not applied): which labor % is `ctrl_rows.laborPct`
The Controls sheet carries Crew Labor %, Actual Labor % and Punched Labor %. They agree for a store with no
salaried hours (3708 Jan 1: all 0.2688) and differ where salaried hours exist (6178 Jan 1: Crew/Punched 0.2451,
Actual 0.2760; actHrs 169.37 vs crewHrs 159.37). Stored value = Actual. Current `parseCtrlData` reads
`punchLabor` first, then `actLabor` (`parsePct(r[C.punchLabor]) || parsePct(r[C.actLabor])`), so a fresh parse of
the same file gives Punched. Applying the export would move ~1,094 store-days by 2-3 points. Not applied: the owner
decides which definition the app should hold. 5985 Dec 15 also differs (stored 0.2333, export 0.2156).

## Correction to CLAUDE.md's claim
CLAUDE.md says the `ops_report` email-parse HANDLER "auto-feeds" ctrl_rows daily since 2026-11-30. Measured
2026-12-16 against `pending_reports`: all 10 `ops_report` rows since Dec 1 have `source='manual'` (the owner's own
cumulative uploads, each "Dec 1 to Dec N"). The handler parses them server-side, but nothing emails the Operations
Report. The other emailed streams (cash-sheet, daily-glimpse, labor, sales-ledger) do arrive as `source='email'`.

## Why no "self-settling re-ingest"
`qsrsoft-email-parse.mjs` already re-processes a rolling `DAYS=4` window of `pending_reports` on every run, with
idempotent upserts. Each emailed file is a frozen snapshot, so re-reading it cannot change a value; a store-day only
corrects when a LATER file covers it. For the Operations Report that means a later cumulative upload. Real
self-settling needs a source the app can re-request (an API or scheduled email of the Operations Report); neither
exists today, and the Native MCP server exposes only two report types.
