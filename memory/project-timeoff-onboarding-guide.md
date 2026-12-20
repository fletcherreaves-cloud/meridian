---
name: project-timeoff-onboarding-guide
description: Reference for onboarding people into Time Off as of the go-live (rewritten 2026-12-20) -- sign-in, staged/invited/signed in, the Users tools, and the approver side. Source for the in-app KB articles timeoff_onboarding_guide and timeoff_approving_guide.
metadata:
  node_type: project
  type: project
---

# Onboarding people into Time Off (go-live version, 2026-12-20)

First written 2026-12-08. Rewritten 2026-12-20 for the go-live (test invite Dec 23, live Jan 1),
because the Dec 8 version described a flow that no longer exists: accounts were created by the
invitee's own first click, Apply Auto Grants was the only way to get balances, and sign-in was a
magic link with no password. None of that is true now.

The in-app versions are `KB_ARTICLES.timeoff_onboarding_guide` (admins) and
`KB_ARTICLES.timeoff_approving_guide` (approvers) in `src/engine/knowledge-base.js`. Each guide opens only where its readers already are, so nobody else sees it (owner,
2026-12-20: "lets add the approval guide to the approval screen which wil force gate it to approvers
only, and other users will not see it at all and teh admin guide should be the same way"). The admin
one opens from the **Admin guide** button in Time Off's header row (Time Off admins only,
`effectiveAdmin`, so hidden in Employee view and View As) and from the `?` next to Apply Auto Grants
(Users → More). The approver one opens from the Approvals tab: the `?` next to "Pending approvals"
and the "Open the approver guide" link under the count (`data-approver-guide-link`). The Approvals
tab shows only for Time Off admins and for someone with a pending request from another person to act
on (`visibleTimeOffTabs`' `iOversee`), so an approver with nothing pending does not see the tab or
the guide until a request arrives. Neither guide is listed in Time Off Help
(`TIME_OFF_HELP_SECTIONS`); a "Step-by-step guides" section was there briefly on 2026-12-20 and was
removed the same day. Every KB article card has Print and Export (PDF) buttons
(`src/utils/kb-article-export.js`). Tests:
`src/__tests__/dispatch-kb-timeoff-onboarding-guide-2026-12-08.test.js` and
`src/__tests__/kb-timeoff-approving-guide-2026-12-20.test.js` read the code each claim rests on;
`src/__tests__/timeoff-help-batch-2026-12-20.test.js` covers placement, the Help request stamp and
Print/Export.

## Sign-in (verified in code)

- **Email**: `supabase/functions/auth-send-email` sends a button AND a 6-digit code
  (`CODE_BLOCK`); `LINK_EXPIRY_NOTE`: both good for 7 days, each works once. Time-Off-only people
  get the Time Off wording.
- **Password is required after the first emailed sign-in** (`mustSetPasswordAfterSignIn` in
  `src/components/AuthGate.js`, owner ask 2026-12-19, v6.269): a session from a link or code with no
  password set goes to the set-password screen, no skip, at least 8 characters. After that the
  login screen is email + password. "Forgot password?" emails a new 6-digit code
  (`ForgotEmailScreen`/`ForgotOTPScreen`), then a new password. "Sign in with an email code"
  (v6.283 + v6.284, owner decision 2026-12-20: keep passwords, add a code as a second way in) has
  "Email me a code" (sends one) and "I already have a code" (uses the invite email's code, sends
  nothing); either signs in WITHOUT changing the password. First-timers still must set one.
  Measured 2026-12-20: a magiclink `email_otp` verifies with `verifyOtp({type:'email'})`.
  ⚠️ The go-live brief (2026-12-20) said "no password"; the code on `main` says otherwise. The
  articles follow the code. If the owner wants no passwords, `mustSetPasswordAfterSignIn` and its
  call site are what to change, and both KB tests will flag the articles.
- **Time-Off-only accounts sign in fresh each visit** (`resolveSessionSecurityGate`: a restored
  session without this tab's fresh-login proof is signed out).
- Full-access users opening Time Off also hit the per-tab Time Off PIN (`TimeOffPinGate`). Left out of
  the admin guide on purpose (owner, 2026-12-20: "remove for now").

## Accounts are made server-side, at invite time

- `supabase/functions/invite-ensure-user` creates the auth user only for an email with an
  un-consumed staged invite (or an existing account), and writes the Time Off only sentinel
  override before returning, so the lock exists before any email does.
- `handle_new_user()` (latest: `supabase/schema-rls-hardening-d-2026-12-16.sql`) fires on that
  insert and applies the staged role, stores, position tag, home store and staged allotments
  (`staged_*` → `time_off_balances`, `grant_source:'auto'`), then marks the invite consumed.
- So **allotments land when the invite is sent**, not at the first sign-in. Some code comments
  (`buildStagedInviteRows`, the Users "More" comment) still say "at first sign-in"; they predate
  server-side accounts.
- Open sign-up OFF is a Supabase Auth setting (`disable_signup`), not in the repo. The owner session
  reported it off; not re-measured here.

## Three states

| State | What exists | Users shows |
|---|---|---|
| Staged | `pending_invites` row with staged allotments, no email | Staged pill, allotments in the columns |
| Invited | account + balances (created at send), never signed in | Active, "Last login: Never" |
| Signed in | same, with a sign-in | Last login date and time (viewer's time zone, `fmtLastLogin`) |

Reports → Invite Status and the Eligibility Worksheet's invite-status filter split these too.

## Scope rules

- First Time Off year: `TIME_OFF_FIRST_YEAR = 2027` (`src/engine/time-off.js`); `timeOffCurrentYear`
  never returns earlier.
- Oklahoma only until Settings → Grant & Carryover → "Florida stores in Time Off"
  (`time_off_policies.enabled_states`).
- Owners exempt (`TIME_OFF_EXEMPT_ROLES = ['owner']`, `time-off-grants.js`); admins keep grants.
- Time off starts the calendar year after hire/promotion.
- Days or hours per type: `unitsByBucket` in Grant & Carryover.

## Users tab (AdminUsersTab)

- Send invites (wave over the current filter, staged + not yet emailed + real email), Send invite /
  Resend invite per row, "Needs a real email" blocks a row from waves.
- Invite from Employee Roster (computes allotments from job title + hire date), + Add User Manually
  (no allotments; use Adjust), Bulk Import (Stage All, no emails; sets role/stores only).
- Adjust → green "Saved <year>" flash (`flashSaved`); a refused save alerts the reason.
- Tap a staged name: name, home store, job title, invite email, allotments.
- Deactivate → Deactivated section (collapsed), Reactivate; Remove invite for staged rows
  (`deletePendingInvites`).
- Apply Auto Grants and Merge Duplicate Profiles live under More. Hand-set values
  (`grant_source:'manual'`) are never overwritten.
- Reports year selector (first year through next year). The app version still shows next to Help, but
  the guide no longer asks anyone to report it (owner, 2026-12-20): every Contact Us request in Time Off
  Help records it on its own, with the device and the time sent (`helpRequestStamp`, appended to the
  feature request's `description`).

## Approver side (timeoff_approving_guide)

- Routing: `resolveApprovalChain` -- temp coverage, then a person rule, store, patch, org-wide;
  waiting rules (approver not signed in) are skipped (`isWaitingRoutingRow`); the requester is
  never their own approver. No rules at all → Time Off admins, and since v6.286 (PR #2638)
  `RequestTab.submit` bells every Time Off admin except the requester when `chain[0]` has no approver.
- Primary gets the bell on submit; the hourly escalation job (`scripts/time-off-escalate.mjs`)
  moves an overdue request to the Secondary and bells them. Both Primary and Secondary may decide at
  any time (`is_active_time_off_approver`, step_order 1 or 2).
- Database rules (`supabase/schema-timeoff-write-authority-2026-12-19.sql`): no self-approval for
  non-admins; first decision wins (losing racer gets PT409); requester may cancel own pending or
  approved; decider may cancel too.
- Balances (`enforce_time_off_balance`): approving books the days and refuses an overdraw;
  cancelling an approved request returns them. The app only has a Cancel button for the
  requester's own PENDING request; nobody has an in-app cancel for an approved one yet.
- Deny reason (`DenyReasonModal`, REQUIRED since 2026-12-20, also enforced in `decideTimeOffRequest`) goes to the audit log and the requester's bell notice;
  it is not shown on the request row.
- Email for Time Off still goes to one address only (`send-push` recipient gate not deployed), so
  both articles point people at the bell.

## Open items found while writing this

- FIXED in v6.282 (PR #2634): a GM whose `accessible_locs` covers a store could act on a request routed
  elsewhere; the UPDATE policy refused it but `decideTimeOffRequest` reported success and sent the
  bell. Measured live through real RLS (GM test login, canary rows): HTTP 200, 0 rows, no error. It
  now checks the touched row; `cancelTimeOffRequest` got the same guard.
- FIXED in this PR: the request form's no-approver warning said the request could not be sent; it can,
  and Time Off admins review it. Text now says so. FIXED in v6.286 (PR #2638): every Time Off admin
  now gets the bell for a no-approver request.
- FIXED in v6.283 (PR #2635): the invite email said "enter this code on the sign-in screen" but the
  sign-in screen had no code box.
- Moot since v6.286 (PR #2638): a non-admin approver's Approvals list only shows requests routed to them.
- Still open (owner decision): the Approvals tab, and so the approver guide link on it, only shows for a
  non-admin when a request is pending for them (`iOversee`).
