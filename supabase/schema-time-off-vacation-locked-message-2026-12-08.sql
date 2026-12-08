-- ── time_off_policies.vacation_locked_message (owner ask, live, 2026-12-08) ─────────────────────
-- "love this by the way!, let's make the message custom editable in that same settings panel
-- please" -- referring to the contact-your-supervisor message RequestTab (src/views/time-off.js)
-- shows in place of the vacation submit UI when vacation_self_service_locked is on (that toggle
-- shipped 2026-12-07, see this same table's own schema-time-off.sql header). The message text was
-- hardcoded in the component; this makes it an org-wide policy field, same "one singleton row,
-- admin-edited via the Grant & Carryover settings tab" convention as every other column on this
-- table. Null/blank falls back to the existing default copy client-side (loadTimeOffPolicies/
-- AdminGrantCarryoverTab in src/lib/supabase.js and src/views/time-off.js) -- never a DB-side
-- default string, so the fallback copy can be improved later without a migration.
--
-- vacation_self_service_locked itself (and display_unit/hours_per_day) were added to this table
-- via a live ALTER previously, never captured in a committed migration file -- that gap is not
-- fixed here (out of scope for this change), but this file itself follows the convention properly
-- going forward: a real, committed, re-runnable migration for a real-table ALTER.
alter table public.time_off_policies add column if not exists vacation_locked_message text;
comment on column public.time_off_policies.vacation_locked_message is
  'Owner ask 2026-12-08: custom-editable text shown to employees in place of the vacation submit UI when vacation_self_service_locked is on. Null/blank falls back to the app default copy.';
