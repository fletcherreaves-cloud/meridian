# Time Off Users panel: staged invites on one page (2026-12-19)

Owner: "Molly wants to be able to just get everyone in and see them on one page with their vacation/pto/holiday
allotments. We do want to track office personnel as well ... remove anyone on the user panel without an active
account ... Brad can be removed as Florida is not rolling this out just yet." Then: "make above store users' home
store the office, but keep it editable"; "create it as Office and just link it to whatever makes it work for the
backend"; "when i click on a name in the user list ... no editing abilities".

## Data (run live, Management API; names/emails stay out of the repo)
- Source: the owner's bulk sheet + the management roster (combined staging sheet, 354 rows, scratchpad only).
- Held back: 84 Florida rows (not rolling out yet), 1 named by the owner, closed store 18213.
- Emails: sheet email, else the LifeLenz email on file (matched by name at the home/listed store, else a unique
  active name match). Hire date and job code from the LifeLenz roster.
- 2027 allotments from computeAutoGrantEntitlement with the live time_off_benefit_tiers (role tiers for above-store
  roles, job-code tiers for store managers). Sheet overrides win.
- Written: 212 new pending_invites + 43 existing ones filled (coalesce only, nothing overwritten). After: 272 waiting,
  253 with 2027 allotments, 21 Office, 0 emailed (invited_at null on every row).
- Gaps left for the page: 13 rows with no email (7 GMs whose names don't match LifeLenz), 8 with no LifeLenz hire
  date, 3 with no matching benefit tier (manager, store_support, one office account), 17 with no home store.

## Schema (live 2026-12-19)
- pending_invites.staged_name, pending_invites.staged_job_code (filled for 238 waiting invites).
- handle_new_user(): profile name = sign-in metadata name, else staged_name, else email prefix.
- "time_off_balances: super admin all" / "time_off_requests: super admin all": is_time_off_super_admin() manages
  every row, needed because Office (99999) is in nobody's store list. Verified: super admin 9/9 balances, a GM's
  read unchanged.

## Office
Code 99999 (OFFICE_LOC, src/constants.js). Numeric so unpadLoc (parseInt) and SQL ltrim(loc,'0') keep it; no real
store is that high. sName/sNameC label it "Office". Deliberately NOT in STORE_NAMES, so it never appears in store
lists or sales panels.

## App
- buildStagedInviteRows / usersPanelRows (src/engine/time-off.js): Users list = accounts + waiting invites not
  matching an account email. The full LifeLenz roster still feeds Sync Exceptions, duplicates, identity linking.
- Staged rows: Staged pill, staged allotments in the columns, Adjust edits home store + allotments
  (updatePendingInviteStaging), sort uses staged values, no per-row Invite (it would overwrite the staged
  role/stores; invites go out from Bulk Import's send-in-waves).
- PersonCardEditor in the name card (admins): staged = name/home store/allotments; account = this year's balances.

## Sending from the Users panel (owner: "as simple as humanly possible", waves by group/patch/store)
- src/lib/staged-invite-send.js (sendStagedInvite / sendStagedInvites): one send path for Bulk Import and the Users
  panel. invite-ensure-user creates the account from the staged invite (and the Time Off only sentinel server-side),
  then invited_at is marked and the panel-hiding rows are written. Never touches the staged role/stores.
- Staged rows: Send invite / Resend invite. Wave bar: stagedInviteWave(filtered) = staged rows in the current view
  (role pill, Office / Above Store, store/patch/group, search) with no invited_at; confirm step, sent one at a time
  with progress. Already-emailed rows are only re-sent from their own row.
- Not verified live yet: whether a Time Off super admin (non-admin role) can write the panel-hiding rows in
  panel_access_overrides. The server-side sentinel is what enforces the lock either way.

## Cleanup
- Deleted the waiting staged invite for Zükarr's company email (owner: keep his active login). His account is the
  other email. No other same-name account/invite pairs found.

## Time Off invites are Time Off only (owner: "In Time Off, only allow Time Off Access as options everywhere. I can
manage additional access on full app side")
- Invite from Employee Roster, Add User Manually and the Sync Exceptions invite offer only "Time Off only"
  (TIME_OFF_INVITE_ACCESS_OPTIONS) and default to it; the Users tab's legacy per-row invite passes timeOffOnly: true.
  Role & Stores never had an access choice. Full app access stays in the main Admin app's invite.
- Tests that assumed a Full Meridian access default were rewritten; two "defaults to Full" tests had been passing
  only because they ended before the 1.5s post-send wait.

## Test balances cleared
- Owner asked to clear the PTO Summary: deleted all 9 time_off_balances rows (FY2026, the owner's account plus the
  three test logins; no requests referenced them). time_off_balances is empty; the nightly backup holds the copy.

## Password required after an emailed-link sign-in (owner: "yes, require password setup on first invite sign-in")
- Invite and magic links sign the person in with no password, so they could not use the email + password login
  afterwards. AuthGate's mustSetPasswordAfterSignIn(session) reads the access token's amr claim: a link or code
  sign-in (otp/magiclink/invite/recovery) on an account without user_metadata.password_set goes to the
  set-password screen with no skip, on SIGNED_IN and on a restored INITIAL_SESSION. A password sign-in is never
  stopped. Every password set in the app (that screen and the Settings change-password modal) writes
  password_set: true through updateUser's data.
- Measured live 2026-12-19 (Management API, auth.mfa_amr_claims): the only recorded methods are otp (86) and
  password (9), so link sign-ins are tagged otp.
- Existing accounts without the marker who sign in with a link (the super admin's account, so far) are asked once.

## Holidays for IT/Tech, Maintenance and office staff (owner: "it/tech, maint and office staff get the 3 holidays also")
- Live data change 2026-12-19 (service role, Management API): IT/Tech Department and Maintenance Department tiers set
  to 3 holidays/yr; the 7 staged it_tech/maintenance invites' 2027 holiday 0 -> 3; the 3 staged office_staff invites
  given 2027 holiday 3 and home store Office (99999). They had none, so sign-up would have applied nothing. Their
  vacation and PTO stay blank (sign-up skips blank buckets) until the owner gives office staff numbers. office_staff
  has no benefit tier. People and Training was not named and still has 0 holidays.

## Users toolbar: More menu (owner: "yes" to hiding Apply Auto Grants and Merge Duplicate Profiles)
- Both sit inside a <details data-users-more> "More" menu on AdminUsersTab, same handlers. The duplicate-accounts
  banner still appears on its own when a pair is detected. Apply Auto Grants is kept for accounts with no staged
  numbers, mid-year tier changes and next year's grants.

## Teams hidden (owner: "Hide teams from settings until we can figure out it works or will be needed")
- TEAMS_SETTINGS_ENABLED = false in src/views/time-off.js: the Teams sub-section, its render, the prefill jump and
  the Users "Suggested approver / Review in Routing" shortcut are off. AdminRoutingTab and the routing engine are
  untouched; flip the flag to bring them back.
- Measured live 2026-12-19: time_off_approval_routing held exactly one row, an org-wide fallback (no loc, person or
  patch, step 1) whose approver was a test login (profile id starting 55046290). resolveApprovalChain's org-wide
  tier made it the shown approver and bell-notification target for every request from a store with no rule (all of
  them). It granted no decide rights: is_active_time_off_approver() only matches a row with person, loc or patch.
  Row to restore if ever wanted: id ec833ef1..., step_order 1, escalate_after_hours null.
- With no rules, requests resolve to an empty chain: no approval steps are saved and no approver bell fires.
  Time Off admins (RLS is_time_off_admin / super admin) see and decide every request. The request screen now says
  "Your request goes to your Time Off admins for approval." Gap for go-live: nobody gets a bell for a new request
  when the chain is empty, so admins must check the queue.
- People and Training tier also set to 3 holidays/yr live; its 2 staged invites' 2027 holiday 0 -> 3.

## Test logins disabled (owner: "remove david osei and any other test people")
- 2026-12-19: the 4 test logins (the GM, OM, area-supervisor and admin-preview test personas; 3 of the 7 profiles
  were real people) set profiles.disabled_at = now(). Disabled profiles drop out of the Users roster and the
  sign-in gate refuses them (resolveSessionSecurityGate 'merged' branch). Nothing else referenced them except 10
  time_off_audit_log rows, 19 app_access_log rows, their user_settings and the one org-wide Teams rule.
- A hard delete of the auth users was refused by the session's permission check because it would also delete
  their audit-log rows (both log tables reference them with no ON DELETE action). Audit history is kept.
- activeRoutingRows() (engine) drops routing rules whose approver is disabled or merged, applied where both
  Time Off screens load routing, so the remaining test-login Teams rule no longer shows or notifies anyone.
- RLS verification (CLAUDE.md "Data-access hardening is measured through real RLS") used these test logins; new test
  accounts are needed before the next RLS measurement.

## Open
- PR #2616 (Priya's staging import) overlaps: its DDL adds staged_job_title_code/staged_hire_date and replaces
  handle_new_user() without staged_name. Reconcile before applying it (use staged_job_code, keep staged_name).
