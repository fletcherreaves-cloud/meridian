// @ts-nocheck
export default {version:'5.944', date:'2026-12-06', changes:[
  'RBAC lockdown Stage 1 (task #88, memory/master-rbac-release-recommendation-2026-12-05.md -- ' +
  'cheap/mechanical fixes only, Stage 2\'s per-role minimum-set preset work is untouched). Four ' +
  'named access-control findings fixed, plus registry drift cleanup.',
  '`reviews` table RLS: added SELECT policies for vp/do/om/gm/sm_am_dm (accessible_locs-scoped, ' +
  'null-is-unrestricted -- the codebase-wide idiom, not "manager read own locs"\'s stricter no-null ' +
  'form) and a full "reviews: owner all" policy (owner\'s "admin all" hardcoded role=\'admin\' only, ' +
  'with no bypass function covering owner -- confirmed by reading its actual qual, not assumed). ' +
  'Live-measured before writing the fix: `reviews` also carries a later, table-wide `tenant_select` ' +
  'PERMISSIVE policy (schema-multitenant-phase2-rls.sql) that already grants every authenticated ' +
  'role read access to every row sharing its tenant_id -- today there is exactly one tenant_id ' +
  'across all 3 live profiles, so this fix is a no-op on today\'s observable behavior (zero profiles ' +
  'exist at the 6 affected role ids) but closes a real forward-looking gap before a second tenant or ' +
  'a tighter tenant_select policy would otherwise silently zero out these roles\' access. Migration ' +
  'run live via the Supabase Management API (schema-reviews-role-select-fix-2026-12-06.sql) and ' +
  'verified three ways: pg_policies before/after (7 new policies present, named correctly), a ' +
  'deliberately-wrong column in a policy body errors loudly (42703, not silently ignored), and an ' +
  'anon-key PostgREST read confirms RLS stays enforced (content-range */0 with no JWT).',
  '`data.upload` split: Data Manager / Stream Health (org-wide GitHub Actions sync triggers) now ' +
  'gate on a new `data.opsVisibility` permission key instead of `data.upload` (which stays, ' +
  'unchanged, as the "upload your own store\'s file" gate shell.js\'s Load Files item already used ' +
  'it for). True for om/do/vp/admin/owner, false for area_supervisor/gm/manager/sm_am_dm -- District ' +
  'altitude and up, matching the audit\'s own recommendation for where these two panels\' content ' +
  'actually belongs. Both panel-registry.js entries and both App.js dispatch-site checks updated ' +
  'together.',
  'StoreKBEditor (Restaurant Profiles) now derives its store picker from the `stores` prop instead ' +
  'of enumerating every company store via Object.keys(STORE_NAMES) -- same View-As-Role scoping fix ' +
  'already proven on DARDaypartPanel and a dozen siblings, closing both the real-restricted-login ' +
  'leak (any role could browse every other store\'s candid per-GM notes) and the admin preview-' +
  'sandbox gap in one change. App.js now passes stores:scopedStores at the call site. UI-layer ' +
  'mitigation only -- STORE_KB itself still ships client-side; moving it server-side with real RLS ' +
  'is a separate, larger, explicitly-deferred lift.',
  '`priority-brief` dispatch-site perm corrected from the universal `analytics.brief` to ' +
  '`analytics.district`, matching DistrictPriorityBrief\'s own header comment, which already ' +
  'documented its intended role set (area_supervisor/om/do/vp/owner/admin) as analytics.district. ' +
  'Kept the registry-side (panel-registry.js) and OPTIONAL_PANELS-side (constants.js) perm fields ' +
  'in sync with the dispatch-site change too, so the nav/toggle entry doesn\'t show to a role for ' +
  'whom clicking it would now silently no-op.',
  'Registry drift cleanup: count-cycle\'s registry perm corrected to match its real (stricter) ' +
  'redirect-handler check, analytics.district -- doc-only, no live behavior change. `scheduling`\'s ' +
  'apparent duplicate-of-sched-hub entry was investigated and deliberately KEPT, not deleted: ' +
  'measured (not assumed) that deleting it breaks panel-registry.test.js\'s dispatch-handler ' +
  'ratchet, because App.js\'s own comment confirms `modal===\'scheduling\'` is a real, permanent ' +
  'legacy-redirect branch (same pattern as count-cycle\'s own preserved redirect), not dead code. ' +
  '`targets`/`unified-targets` were investigated and left alone: the master doc\'s "literal ' +
  'duplicate, same component" claim doesn\'t hold up under direct measurement -- `targets` opens ' +
  'MonthlyTargetManager (a legacy standalone panel) while `unified-targets` opens UnifiedTargetsPanel ' +
  '(the current Planning Hub tab), two genuinely different components. `lfz-gap`/`lifelenz-bridge` ' +
  'untouched per explicit instruction (owner deciding that consolidation separately).',
  'panel-registry.test.js\'s dispatchIds() fixed-width scan window bumped 20000 -> 22000 chars -- ' +
  'the same recurring trap its own history already documents (16000->20000): new explanatory ' +
  'comments on existing dispatch lines pushed \'forms-library\' past the old window, a false ' +
  '"unopenable" failure. Re-measured properly this time, bounded by the next (unrelated) ' +
  'onOpenModal occurrence rather than scanning to EOF.',
]};
