# Time Off blackout dates preloaded for 2027 (owner ask, 2026-12-30)

- **Loaded into `time_off_blackout_dates` (22 rows, live):** Thanksgiving Nov 24-26 2027 and Christmas Eve Dec 24 2027 for all stores; one "RGR visit" row for each of the 20 Oklahoma stores, from 7 days before the visit through the visit day (owner: "7 days before and day of rgr").
- **Ordinary rows.** Time Off admins edit, remove and add them in Settings, Blackout Dates. The table holds dated rows, not yearly rules, so 2028 needs its own load once the visit dates are known.
- **Override:** saved as "No override allowed", the form's default and what the owner's own December row uses.
- **Companywide rows (`loc` null)** now show to everyone with a store: `supabase/schema-timeoff-blackout-orgwide-read-2026-12-30.sql`, applied. Checked in SQL as signed-in roles: store-scoped people see the companywide rows and their own stores' rows and cannot change any; a Time Off admin sees, edits and adds.
- **Team Calendar** names the store on each blackout day and lists every window in the month (it used to show only the first, with no store).
