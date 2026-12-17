// @ts-nocheck
export default {version:'6.192', date:'2026-12-17', headline:'New Bonus Scoreboard in Test Kitchen: Open-to-11pm OEPE against each store\'s bonus target.', changes:[
  'New Bonus Scoreboard panel (Test Kitchen, Operations): OEPE w/o Parked from each store\'s drive-thru opening through the 10-11pm hour, year to date, by store and patch, against the store\'s own yearly bonus OEPE target (145 s fallback for 2026 dates or a missing target, labelled as a fallback).',
  'Source is the manual quarter-hour Daily Activity Report (dar_rows), weighted by guest count; patch and district figures add up guest counts instead of averaging store figures. A 24-hour day counts from 5:00 AM, so the first counted slot is the one labeled 05:15.',
  'A part day, an hourly file, a day still open, or a day with no rows is left out of the figure and named under its store by date. OEPE recorded before a store\'s listed opening is shown, not counted.',
  'Store hours live in a new editable list (store_dt_hours, admin/owner write, seeded from the Open Late Close Early report), edited in the panel; changing a row changes that store\'s window with no code change. DDL is supabase/schema-store-dt-hours-2026-12-17.sql, written but not applied.',
  'The Daily Activity Report upload now holds back an hourly export (24 rows on the hour) and any store-day with more than 96 rows: it is not saved, not kept in the session, and is named in the upload summary. A partial quarter-hour day, such as a same-morning export, still loads.',
]};
