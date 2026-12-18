# Home memory, round 3 -- fresh-device report ingest, 2026-12-17 (Osei)

Same harness as rounds 1-2 (throwaway owner user -- created and DELETED, auth+profile 404 confirmed; production build; Chromium + iPhone 15 descriptor; reads only; 4 in flight; 65 s pass window).
Pass 1 = fresh device (empty localStorage). Pass 2 = second open, reports already synced (pending_reports answered []).
Base = #2571 tip (round 2). Fresh-device base across three measurement sessions: 1,255 / 1,225 / 1,302 MB (median 1,255, max 1,302); second open 704 / 704 / 866.

## Result (peak JS heap, MB)
| | base | this PR |
| fresh device, total | median 1,255 / max 1,302 | median 947 / max 1,063 (3 runs) |
| fresh device, until settle + 3 s | ~570-640 | 561-772 |
| second open, total | median 704 / max 866 | 604 / 605 (3 runs) |
Target (about 700 on a fresh device): NOT met -- under 1 GB at the median, one run at 1,063. The second open did not regress (it improved).

## Where the fresh-device peak was (measured, not guessed)
Allocation profile after settle (40 s): xlsx worksheet parse ~2.5 GB of 6.7 GB, plus mergeDS (analyzeRegisterAudit / bIdx / dedup) rebuilt per merged file ~0.6 GB. Knock-out runs (one each): no manual-sync list 1,063; no email list 1,227; base 1,250 -- the 50-file MANUAL cross-device sync (source=manual, 180 days) was the larger share, the emailed list the smaller.

## What changed
1. engine/email-ingest-plan.js: types the server already parses (13 `SERVER_PARSED` types = scripts/qsrsoft-email-parse.mjs HANDLERS keys, test-checked against that file's source) AND uploaded more than 36 h ago are not fetched/parsed/re-saved by the client. Applied in the QUERY (`.or(report_type.not.in.(...),uploaded_at.gte.<cutoff>)`), because both lists are `order uploaded_at asc limit N` -- filtering afterwards would let skippable old rows starve newer ones. Applied to BOTH the emailed/watched list (limit 100) and the manual list (limit 50): the server script has no source filter and downloads manual files from the `reports` bucket (bucketFor).
   Why 36 h: the server re-parses its whole rolling window (--days default 4) on every run, at least twice a day (1 PM / 4 PM CT crons) plus the 30-minute heartbeat in the EOM count window.
   Skipped types and why each is safe (destination table = HANDLERS table; the client reads it at startup or on demand): sales-ledger -> sales_ledger_daily (T1 loadSalesLedger); daily-glimpse -> daily_glimpse_daily (T1 loadGlimpse); cash-sheet -> cash_sheet_daily (T1 loadCash); labor -> labor_analysis_daily (loadLaborAnalysisDaily merged into laborRows); labor-exceptions -> labor_exceptions_daily (loadLaborExceptionsDaily); ops_report -> ops_rows (T3 loadOpsRows); fob-contributors -> qsr_fob (T2 loadQsrFob); purchase-ledger -> fob_rows (T3 loadFobRows); onhand / variance -> qsr_onhand / qsr_variance_stat (on demand: ds.onHandRows / varianceRows are only a session gap-fill in the EOM + weekly-count panels, "session-only" per their own comments; qsr_onhand locs refreshed <= 4 d: 27 of 28); dar-manual -> qsr_dar_manual, pmix-manual -> qsr_pmix_manual, register-audit -> audit_rows (lazy fills).
   Live coverage check (service role, today): daily_glimpse / sales_ledger / cash_sheet / labor_analysis / ops_rows each hold 29 of the last 30 days.
   Still ingested exactly as before: every type the server does not parse (smg-voice 20 files, voice-performance, conversion/oil efficiency, graded visits, registers, projections, peaks, records, shiftmgr, ...) and every server-parsed report newer than 36 h.
   Test: skip list == HANDLERS keys and tables; each skipped type has a named client loader that exists in supabase.js (and the 8 startup ones are called in App.js); rule table (recent kept, old skipped, non-server types always kept, unreadable age kept); the query shape in App.js.
2. handleFiles yields to the main thread between files when called as a background ingest.
## Not done
- (a) per-file parse-and-drop inside handleFiles: workbooks were already per-iteration locals, and the profile shows the cost is parse CPU/garbage plus mergeDS re-analysis per file, not retained workbooks; a real fix is to batch the merge once per call -- a bigger change in a 300-line loop, not attempted here.
- Remaining fresh-device ingest is mostly the 20 smg-voice PDFs (pdfjs) and the recent (<36 h) server-parsed files.
- Not proven: that the server parsed EVERY old file (coverage looks complete by day; a per-file check was not run).
