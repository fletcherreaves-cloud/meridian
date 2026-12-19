# Time Off Teams: prewired approval chains (2026-12-19)

Owner: "I thought we could map by the imported sheet and logically build the rest based on gm>supervisor" and
"noone of them do, that's why i am suggesting we prewire it" (none of the approvers have accounts yet).

## Design
- `time_off_approval_routing` gains `approver_email` and `person_email`; `approver_person_id` becomes nullable
  with a check that one of approver_person_id / approver_email is set
  (`supabase/schema-timeoff-routing-prewire-2026-12-19.sql`, rollback beside it).
- Trigger `activate_prewired_time_off_routing` (AFTER INSERT on profiles, SECURITY DEFINER) fills
  approver_person_id / person_id by matching the new account's auth email. handle_new_user() is untouched.
- `isWaitingRoutingRow` / `activeRoutingRows` (src/engine/time-off.js) drop waiting rows before any chain
  resolves, so a waiting store rule never shadows the org-wide default and a waiting person rule (no loc, no
  person_id, no patch) can never be read as an org-wide row. `is_active_time_off_approver()` needs no change: a
  waiting row has null ids and matches nobody.
- `resolveApprovalChain` drops any step naming the requester (no self-approval). This fixed two documented
  findings: a GM on their own store chain, and the VP at the top of the org default. Their tests now assert the fix.
- Teams screen shows waiting rules with "Starts at first sign-in" and a count banner; Coverage Gaps and
  suggestions read live rows only. TEAMS_SETTINGS_ENABLED is true again.

## Data plan (built from the owner's staging sheet in the session scratchpad; not committed)
- Oklahoma stores only (Florida is not in the program yet).
- One chain per store = the most common First/Second/Third approver chain among that store's people; most
  stores are GM > area supervisor > DO. People whose own sheet chain differs get person-level rules.
- Where the sheet left a store's first approver blank or named someone leaving, the owner named the GM to use.
  Nobody is their own approver: a person's own address is dropped from their chain.
- Step 3 rules are informational (is_active_time_off_approver grants decide rights for steps 1-2 only).

## Live state
- The DDL was not applied yet when this was written: the session permission check held it for the owner's
  approval. The rule insert waits on it.
- Org-wide catch-all rule names the Time Off super admin (repointed from a test login 2026-12-19).

## Same session: staging corrections and two small features (owner, 2026-12-19)
- GM staging now matches the owner's count of GMs: an unnamed GM invite was named and given its tier allotments,
  a placeholder-email duplicate was removed, incoming GMs were set to role gm (allotments left as staged until the
  owner adjusts them), and people leaving were removed from staging and from every chain that named them.
- Job title is editable on a staged invite's card (staged_job_code; roleForStagedJobCode maps GM codes to gm and
  other store codes to sm_am_dm, leaving office/above-store roles alone). Accounts show the LifeLenz title read-only
  because the nightly pull rewrites profiles.job_title_code.
- inviteEmailProblem(): LifeLenz `@noop.lifelenz.net` placeholders and store-numbered inboxes are flagged "Needs a
  real email", get no Send button and are left out of invite waves.
