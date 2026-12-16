// @ts-nocheck
export default {version:'6.173', date:'2026-12-16', headline:'Performance Trends Email Summary Labor and FOB now follow the Operations Report first, and the closed store row is no longer dropped.', changes:[
  'Owner: "We DO have the data. Just not from that stream." Measured against the owner\'s table, the Operations Report tables carry most of what Labor and FOB '
  + 'were missing; the Email Summary was reading the older QSRSoft API snapshot and the wrong snapshot date.',
  'Labor %: where the Controls sheet (ctrl_rows, refreshed whenever the Operations Report is uploaded) has a real Punched Labor % for a store-day, that day is '
  + 'now the Controls figure times the report sales; the QSRSoft labor-summary dollars only fill days Controls lacks (September and October, the closed store). '
  + 'Reason: the API pull stopped 2026-11-17 and, on 23 of 416 store-days Nov 1-16, sits below the Controls figure (late punch corrections it never re-fetched). '
  + 'December Combined and Oklahoma now read exactly the owner\'s numbers.',
  'FOB %: the newest Operations Report FOB upload is dated the day it was run, usually two days after the last closed day. The Email Summary threw it away; it now '
  + 'accepts a snapshot up to two days after the as-of day, inside the same month only. December FOB now matches the owner\'s table in all three scopes. '
  + 'A store that closed mid-month contributes only a snapshot dated on or after the month end, because its mid-month snapshot (-7%) is not its final count.',
  'Parser fix: the Controls and FOB parsers mishandled the closed store\'s decorated Loc cell ("18213 (Closed) (18213)"): Controls dropped it and FOB turned it into '
  + 'a made-up store number. Both now read it as the store. The stored December 1 export carries 30 daily Controls rows and one FOB row for that store.',
  'What still differs from the owner\'s table: November FOB Combined by 0.01 (the closed store\'s final count; its November end count is not in our database yet; a November re-export or a one-store FOB backfill loads it) and five Labor cells by 0.01 point each. See memory/finding-trends-labor-fob-sources-2026-12-16.md for the source inventory and the exact '
  + 'refresh that would close them.',
]};
