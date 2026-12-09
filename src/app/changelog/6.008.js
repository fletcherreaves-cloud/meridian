// @ts-nocheck
export default {version:'6.008', date:'2026-12-09', changes:[
  'Time Off: the Settings "Display units" control is now per time off type -- Vacation, PTO, ' +
  'and Holiday each get their own independent Days/Hours toggle (and Hours-per-day input when ' +
  'Hours is picked), instead of one flat setting shared by all three. An org that has not ' +
  'touched this yet sees no change -- every bucket keeps showing exactly what the old flat ' +
  'setting showed until an admin explicitly overrides one. ' +
  '⚠️ Needs a one-time Supabase migration (adds `time_off_policies.units_by_bucket`, a JSONB ' +
  'column) that has NOT been run yet -- see supabase/schema-time-off-units-by-bucket-2026-12-09.sql.',
]}
