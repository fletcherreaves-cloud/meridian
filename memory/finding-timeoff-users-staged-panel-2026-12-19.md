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

## Open
- PR #2616 (Priya's staging import) overlaps: its DDL adds staged_job_title_code/staged_hire_date and replaces
  handle_new_user() without staged_name. Reconcile before applying it (use staged_job_code, keep staged_name).
- A Send-invite button on staged rows that keeps the staged setup, so the owner never has to open Bulk Import.
