# Time Off only is a persisted intent (v6.257, 2026-12-19)

"Time Off only" used to be derived: `isRestrictedToTimeOffOnly` was true only while every registry panel was denied for the person. A deny set is a snapshot of the registry at the moment it was written, so any panel added later (and several already had been since the first locked account) left the person on the full shell.

Now: one user-scoped `panel_access_overrides` row with `panel_id='__timeoff_only__'`, mode `deny` (`TIMEOFF_ONLY_SENTINEL`, `src/engine/permissions.js`). `canSeePanel` honours it on its own: Time Off only (unless Time Off itself is explicitly denied), every other panel false, after the admin/owner bypass and the global hold. No schema change (panel_id is free text). Per-panel rows are still written (`buildTimeOffOnlyOverrideRows`) for older clients.

Server side (B2): `invite-ensure-user` takes `access_type:'timeoff_only'` and upserts the sentinel with the service role (tenant_id from the caller's profile) on create, on exists, and on the already-registered race, before returning ok. A failed write returns 502 and the browser sends nothing. NOT DEPLOYED: needs the owner's go (`supabase functions deploy invite-ensure-user --no-verify-jwt`). Until deployed the existing browser-side write still applies the rows (including the sentinel, via the builder).

Existing locked accounts: the sentinel is not back-filled by this PR. One row per person (`insert ... panel_id '__timeoff_only__', mode 'deny', scope_type 'user'`) or re-apply from Admin > Users. Writing it is a data write the owner should approve.

Open, needs DDL/owner decision: `panel_access_overrides` writes are developer-only (`schema-panel-access-overrides-developer-write-2026-12-10.sql`), so a non-developer admin's browser-side write is refused; the server-side write above covers invites, not the later Admin > Users re-apply.
Tests: `src/__tests__/timeoff-only-sentinel-2026-12-19.test.js`.
