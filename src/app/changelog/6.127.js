// @ts-nocheck
export default {version:'6.127', date:'2026-12-15', changes:[
  'Owner report, same evening as the T-Red "paused" fix: "We are NOT deprived of that data via '
  + 'manual uploads, which i have been doing... get it wired to go through the manual data '
  + 'route." Confirmed live: dar_rows (manual DAR upload) and ctrl_rows (Operations Report, '
  + 'auto-fed by the ops_report email HANDLER) are both current through today, while '
  + 'qsr_daily_activity/qsr_cash_sheet sit frozen at Nov 17 -- so a blank tile past that date was '
  + 'always a WIRING gap, not a real data gap. Two real gaps found and fixed by tracing read '
  + 'paths instead of re-diagnosing the pause.',
  'src/lib/supabase.js\'s loadQsrActSummary -- the loader behind ds.qsrActSummaryRows (the FIRST '
  + 'tier metric-source.js\'s own gc/sales chains check: Net Sales, Guest Count, Store '
  + 'Leaderboard, District Pulse Sales-vs-LY) -- was the one qsr_daily_activity reader in the '
  + 'file never wired through withDarAutoFallback\'s 3-tier chain, unlike every sibling reader. '
  + 'Wired in the same established way, plus fixed a second bug it exposed: the aggregation read '
  + 'only `transactions` for guest count, but the fallback tiers never set that field, only '
  + '`trans_scrubbed` -- now reads `(r.transactions ?? r.trans_scrubbed)`. 4 new tests '
  + '(dispatch-qsr-act-summary-dar-manual-fallback-2026-12-14.test.js) prove real numbers come '
  + 'through from dar_rows when both auto tiers are empty, not just that the code compiles.',
  'at-a-glance.js\'s ctrlAuto now also backfills T-Red (tRedAPct/tRedBPct/tRedACnt/tRedBCnt) '
  + 'from ctrlRows -- careful to only fill INTO a day another auto source already covers, never '
  + 'creating a bare new entry (which would make the final mergeFresh step discard ctrlRows\' '
  + 'whole row for a manual-only day -- the exact trap dispatch-223-autofirst-merge.test.js '
  + 'guards, caught on the first attempt by running that test).',
  'qsr_daily_activity (hourly table) corrected for 2026-11-17 across all 27 real stores, '
  + 'mirroring the rollup-table fix from earlier this session (owner-approved). Each store\'s '
  + 'real captured hours (before the pull stopped that morning) left untouched; the missing '
  + 'hours filled proportional to that store\'s own shape on the nearest usable reference day '
  + '(Nov 10, same Tuesday; Nov 16 for store 44689, a brand-new ramp-up store with zero sales '
  + 'Nov 6-15). Every store\'s hourly sum re-verified live to match its corrected rollup total '
  + 'exactly. 469 rows patched.',
  'Date-selector dropdown fix (owner: "the dropdown getting swallowed") -- shell.js\'s DatePicker '
  + 'was the one top-bar dropdown never converted to the portal fix NotificationBell/ProfileMenu/'
  + 'the load-status toast already got: position:absolute nested inside the scrollable '
  + 'right-actions row, clipped by the same CSS Overflow cross-axis coercion this repo has fixed '
  + 'three times before. Portaled to document.body, position:fixed, same established pattern. 3 '
  + 'new tests in the existing dispatch-topbar-portrait-overflow-2026-11-10.test.js.',
  'New CLAUDE.md standing rule: the QSRSoft DAR/Ops-Report pause is a permanent fact, not an '
  + 'open question to re-find -- any future blank/zero tile on a post-pause date gets checked '
  + 'against whether its reader is wired through withDarAutoFallback (or an equivalent '
  + 'field-level backfill) BEFORE being written up as a new finding.',
  'Task #232 (Cash Sheet/Sales Ledger silent streams) closed out -- PR #2413 merged: confirmed '
  + 'the dense-cron-collision fix\'s first full on-schedule cycle landed exactly on time, '
  + 're-measured cash O/S/refund reconciliation against the live API source (91-99% match, up '
  + 'from 44-79% in the original Aug audit -- most of the old gap was itself a symptom of the '
  + 'broken pipeline). Streams stay muted pending a multi-day re-check >= 2026-12-17; a genuine '
  + 'residual (loc 33222-class cash_os discrepancy) flagged for the owner, needs the raw QSRSoft '
  + 'report or a drawer count to settle.',
  'npm run build clean, eager payload 812.06 KB gzip (budget 850 KB). Full suite passing.',
]}
