# DAR re-upload skipped + quarter-hour/hourly stacking (2026-12-16)

**Symptom:** Dec 15 sales in Meridian stopped after the 9 AM hour. dar_rows held about a sixth of
MyQSRSoft's day total until `qsrsoft-email-parse.yml` was hand-run (run 49821836249), after which
Dec 15 matched exactly (648 rows, 27 stores, every store equal to MyQSRSoft).

**Cause 1 (measured):** App.js `handleFiles` saved only DAR rows whose `loc|date|hour` key was new
to the loaded data. The 8:59 AM partial export (290,947 bytes) had already saved all 24 hourly
keys per store, mostly $0. The full file uploaded 2026-12-16 14:13 UTC (388,824 bytes) had the
same keys, so 0 rows were saved.

**Cause 2 (measured):** both writers upserted per `loc,date,hour`. A quarter-hour export and an
hourly export of one store-day both stayed: Dec 12-14 had 2,592 rows/day instead of 648 and
summed ~1.75x. Those stacked rows are still in dar_rows; cleanup needs the owner's go-ahead.

**Cause 3 (speed tables):** `qsrsoft-mcp-pull.yml`'s GitHub tick landed ~18h late; its 24h
cadence gate (`shouldSkipRun`) then skipped, so Dec 15 was missing until a hand-run (run
49820647435).

**Fix:** the DAR re-upload and stacking half shipped as v6.187 (#2509, Briggs): App.js saves every row
each file parsed, and both DB writers replace each store-day (upsert, then prune). A parallel draft
(#2508) built the same thing; once #2509 merged, #2508 was cut down to the speed pull only (v6.189):
MCP pull runs when the last closed Central business day is missing (`yesterdayMissingPure`), pause
still wins, dates via `centralLastClosedBusinessDateISO` (scripts/lib/count-window.mjs). pg_cron
backstop SQL written, NOT applied: `supabase/schema-external-heartbeat-qsrsoft-mcp-pull-2026-12-16.sql`.

**Still open after #2509:** pipeline.js mergeDS still appends darRows in memory, so in one session a
re-upload can show stacked rows until the next reload from the database (#2508 had a fix, dropped
with the trim). Dec 12-14 stacked rows in dar_rows wait on a re-parse (Mise said he runs it).


