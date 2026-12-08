// @ts-nocheck
export default {version:'5.999', date:'2026-12-09', changes:[
  'Time Off Users tab: two new filter pills, "Dept. Mgr / Asst. Mgr" and "Shift Mgr (Cert. Swing ' +
  'Mgr)" -- NOT role pills like the existing GM/AS/OM/DO/etc. ones. The real population for these ' +
  'two is almost entirely LifeLenz-only roster rows (active employees who have never logged into ' +
  'Meridian), which carry a null `role` by construction -- a role-based pill can never surface ' +
  'them. These filter on the LifeLenz job-title code instead (rosterTierOf()/JOB_TIER, the same ' +
  'tiering the existing "Group by tier" view already uses), so the real population now shows up. ' +
  'Same "never a dead filter" rule as the existing pills -- only shown when the loaded roster ' +
  'actually has someone in that tier.',
  'Audit Log "What Changed" column: found and closed the one real gap in the plain-English ' +
  'summary (shipped 2026-12-07) -- admin_force_relogin() logs with no before/after payload at ' +
  'all, so "Force fresh sign-in" entries fell through to "(no change data recorded)", accurate ' +
  'but naming nobody. Now reads "Required <name> to sign in fresh on next load." Full raw ' +
  'Target/Before/After/Device detail under "Details" is unchanged.',
  'See memory/finding-timeoff-tier-pills-and-audit-gap-2026-12-08.md.',
]}
