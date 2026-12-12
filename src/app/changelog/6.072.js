// @ts-nocheck
export default {version:'6.072', date:'2026-12-12', changes:[
  'Daily Review (task #155 follow-up): the Tickets/Calendar section now also renders for '
  + 'Supervisor/OM Patch scope -- previously only the Store (GM) view ever showed it. '
  + 'Promotions/events are deduped across the patch (a district-wide campaign shows ONE row '
  + 'naming every store it touches, not one row per store); Payroll Released stays a single '
  + 'company-wide line (same schedule for every store); Truck Orders (Martin Brower) are '
  + 'grouped by which stores actually share a delivery-day pattern, since a patch doesn\'t '
  + 'always order on the same days store to store. Maintenance/Technology Tickets stays an '
  + 'honest "not available" line, same as the store-grain version -- still no data source.',
  'New engine function buildPatchTicketsCalendar() (src/engine/daily-review.js) + '
  + 'PatchTicketsCalendarCard (src/views/daily-review.js); 5 new engine tests + 1 real-component '
  + 'render test on the actual PatchDailyReview call site.',
  'Also corrected a live data-quality issue found while reviewing this area: 5 staff_assignments '
  + 'rows (3 area_supervisor store-target rows + 2 DO/OM oversight-target rows) for ZüKarr Eaves '
  + 'were spelled "Zukarr Eaves" (plain ASCII, no ü) -- a text-match mismatch against her real '
  + 'profile name that would have broken reporting-chain/oversight resolution for her specifically. '
  + 'Same drift class as the earlier app-wide Zukarr->Zükarr rename; corrected directly in Supabase.',
]};
