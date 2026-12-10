// @ts-nocheck
export default {version:'6.046', date:'2026-12-10', changes:[
  'Panel access overrides: resolved the one open precedence question (decision ' +
  'dec-panel-override-admin-bypass-2026-12-05, resolved on The Pass) — should a per-user DENY ' +
  'override win even over admin/owner\'s unconditional role bypass, or should admin/owner stay ' +
  'unconditionally un-restrictable? Owner, verbatim, given both options: "I think 2 is the ' +
  'better choice" -- admin/owner are never restrictable, period. Re-measured the live code ' +
  'first: the real `panel_access_overrides` table (schema/RLS), the canSeePanel wiring into the ' +
  'real render path, and the full Admin > Users "Panel Access" editor were all ALREADY shipped ' +
  '(#2161/#2189/#2191) -- the only real gap was this precedence flip, not a from-scratch build.',
  '`canSeePanel` (src/engine/permissions.js) now runs the admin/owner level-1 bypass BEFORE the ' +
  'override lookup, not after -- a DENY row for an admin/owner account (or role-scoped at ' +
  '\'admin\'/\'owner\') is now silently ignored rather than restricting them. Consequence: a ' +
  '"Time Off only" lockdown (buildTimeOffOnlyOverrideRows) still survives any role change EXCEPT ' +
  'a promotion to admin/owner specifically -- that promotion deliberately unlocks everything, by ' +
  'design, not a gap. DENY/ALLOW still apply exactly as before for every role below that tier.',
  'Admin > Users > "🧩 Panel Access": shows an amber notice and disables "Apply Time Off only ' +
  'lockdown" when the target person already holds admin/owner (writing a DENY for them would be ' +
  'stored but silently inert -- the UI now says so instead of claiming success). The read-only ' +
  '"📋 Report" modal\'s footer note corrected to match the new precedence. No schema change -- ' +
  'the table/RLS already matched this decision either way; it was purely an application-layer ' +
  'precedence question inside canSeePanel.',
  'Tests: flipped the one assertion in dispatch-panel-access-overrides-2026-12-05.test.js that ' +
  'pinned the old (now-wrong) precedence, added a role-scoped-DENY-at-admin/owner case; split ' +
  'dispatch-timeoff-only-hard-lockdown-2026-12-06.test.js\'s "still locked after any role change" ' +
  'loop so admin/owner get their own block proving the lockdown deliberately unlocks for them, ' +
  'while every other role keeps the old guarantee.',
  'Mid-dispatch owner scope refinement (received after the above shipped): "For now, only me as ' +
  'developer have ability to restrict... I want to make sure once invited all they see are ' +
  'vetted and solid panels" -- a SEPARATE axis from who can be DENIED (unchanged, never admin/' +
  'owner). WHO CAN WRITE an override at all is now gated to `profiles.is_developer` (the same ' +
  'boolean already gating the Panel Manager kill switch / Dev tab / Feature-Request dev_notes), ' +
  'not to fullAccess/role -- today that is exactly one profile. Admin > Users\' "🧩 Panel Access" ' +
  'write button is now isDeveloper-gated (threaded from App.js, same prop the other three gates ' +
  'use); the read-only "📋 Report" stays open to any fullAccess admin. New DDL run live via the ' +
  'Supabase Management API this session (schema-panel-access-overrides-developer-write-2026-12-10.sql): ' +
  'a new is_my_developer() SECURITY DEFINER helper, and panel_access_overrides\' write policy ' +
  'replaced (role-list check -> is_developer check) in BOTH USING and WITH CHECK -- the old ' +
  'policy\'s WITH CHECK had no role check at all, so this also closes a real pre-existing gap ' +
  '(any signed-in tenant member could INSERT a row regardless of role). Verified live with an ' +
  'actual RLS enforcement test (SET LOCAL ROLE + JWT-claim impersonation, no auth user created, ' +
  'transaction rolled back): a non-developer profile\'s INSERT was rejected (42501); the one real ' +
  'is_developer:true profile\'s identical INSERT succeeded; zero rows left behind. Also flagged ' +
  '(not silently patched): time-off.js\'s "Molly > Admin, locked to Time Off" planned combination ' +
  '(owner, 2026-12-07) no longer actually locks down, since admin/owner are now unconditionally ' +
  'un-restrictable -- the three "Time Off only" pickers now warn explicitly when admin/owner is ' +
  'selected alongside it, rather than silently doing nothing.',
  '⚠️ A SECOND, more serious consequence of the write-gate narrowing, flagged not fixed: time-off.js\'s ' +
  '"Time Off only" auto-apply-at-invite flow (AddUserManuallyModal + the roster/sync-invite flows) ' +
  'writes panel_access_overrides from the INVITING PERSON\'s own browser session (no edge function, ' +
  'confirmed by reading savePanelAccessOverridesBatch) -- so a Time Off Admin (a grant independent ' +
  'of profiles.role/is_developer) inviting someone as "Time Off only" will now have that lockdown ' +
  'silently fail to apply (a save error, not a crash) instead of actually restricting the new ' +
  'person. Corrected the 3 error messages so they stop pointing at "🧩 Panel Access" (now hidden ' +
  'from whoever is reading them too) -- did NOT loosen the RLS policy to work around it, since ' +
  'narrowing it to is_developer was explicit direction and loosening it myself would be deciding a ' +
  'real product question rather than asking it. Open question for the owner, named in the memory ' +
  'file: should this one write path get a carve-out, or is manual-apply-by-the-developer the ' +
  'accepted state for now? Full writeup: memory/finding-panel-override-admin-bypass-decision-2026-12-10.md.',
]};
