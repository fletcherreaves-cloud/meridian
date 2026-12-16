---
name: project-timeoff-onboarding-guide
description: Step-by-step reference for onboarding a new employee into Time Off -- stage vs invite, why a profile can't exist before first login, and exactly when Apply Auto Grants takes effect.
metadata:
  node_type: project
  type: project
---

# Onboarding someone into Time Off -- the simplified, correct process

Written in response to the owner's own question (2026-12-08): "until someone is setup as a user
(not necessarily invited yet) then the auto balances cannot be applied, correct?" -- **confirmed
true, and sharper than that.** It isn't just "set up as a user" -- a real account can only come
into existence the moment someone actually clicks their sign-in link and authenticates. Nothing
short of that creates the row Apply Auto Grants needs. This doc exists so that fact doesn't have
to be re-derived from the code every time.

## The one rule everything else follows

**`profiles.id` is a foreign key to `auth.users.id`.** A profile — and therefore a `personId` —
cannot exist until Supabase's `auth.users` table has a real row for that person, which only
happens the instant they click their magic-link email and sign in for the first time.
`handle_new_user()`'s database trigger then fires automatically and creates their `profiles` row
in the same transaction, pulling in whatever role/store/position-tag was staged for them in
`pending_invites`.

So there are really **three distinct states** a person can be in, not two:

| State | What exists | Shows as | Apply Auto Grants? |
|---|---|---|---|
| **Staged** | `pending_invites` row only. No email sent yet. | Not on the Users list yet (or, if added via roster match, still "NO LOGIN YET") | No -- skipped, no `personId` |
| **Invited** | Same as above, PLUS a sign-in email has gone out | "NO LOGIN YET" | No -- still skipped, no `personId` yet |
| **Logged in** | Real `profiles` row exists (`auth.users` row created the moment they first signed in) | Shows their actual status (Active, etc.) | **Yes** |

The "NO LOGIN YET" pill you see on the Users screen is literally telling you this: the invite
may already be sent, but nothing in `time_off_balances` can be written against them until they
complete that first sign-in.

## Step-by-step: onboarding one person

1. **Add them.** Either:
   - **Invite from Employee Roster** -- picks them up from LifeLenz automatically (name, store,
     suggested role). Sends the sign-in email immediately.
   - **+ Add User Manually** -- for someone not on any roster, or to set role/store/position tag
     by hand. Also sends the sign-in email immediately.
   - Either path also supports **Time Off only** access and granting **Time Off Admin** /
     **Super Admin** at the same moment, if needed -- no separate step required.
   - Note: **neither of these two "stage" without inviting.** Both call Supabase's
     `signInWithOtp` in the same action that locks in their role/store, so clicking either button
     sends the email right then. If you want to prepare several people without any emails going
     out yet, use Bulk Import instead (below).
2. **Wait for them to actually sign in.** Nothing else to do here -- no polling, no manual step.
   The moment they click the link, their account and role/store/position-tag are all applied
   atomically. Their row on the Users screen will stop showing "NO LOGIN YET."
3. **Apply Auto Grants.** Now, and only now, will this person actually receive a grant. Run it
   from either:
   - **Users tab → Apply Auto Grants** (bulk, runs over whoever is currently visible under your
     filters -- narrow the filter first if you only want to catch a few new people), or
   - **Eligibility Worksheet** (same engine, worksheet view with per-store/patch breakdown), or
   - the per-row **Adjust** action for just that one person.
   It computes vacation + PTO from their job title + hire/promotion date against the Manager
   Benefit Guide table (or your own custom benefit tiers in Settings, if set), and writes it as
   `grant_source: 'auto'`.
4. **Done.** Their balance now shows under Vacation/PTO on the Users row and in their own My Time
   Off tab.

## Step-by-step: onboarding a batch of people, staged first

This is the process for "stage everyone now, send invites later/in waves" -- the only tool in the
app built for that:

1. **Admin → Users → Bulk Import** (or Time Off → Users → Bulk Import -- same tool).
2. **Upload a CSV** (or download the template first and fill it in). Columns: Name, Email, and
   optionally Role / Position Tag / Store(s) / Account Access.
3. **Review the table.** Each row is checked against both existing profiles and existing
   un-consumed pending invites -- a real match shows the field-level diff and must be explicitly
   acknowledged before Stage All will touch it. Nothing is silently overwritten.
4. **Stage All.** This writes to `pending_invites` (or updates an existing profile directly, for a
   real match) -- **zero emails sent.** Everyone staged this way sits exactly in the "Staged"
   state in the table above: no account, no `personId`, Apply Auto Grants will skip them if run
   now.
5. **Send in waves, whenever you're ready.** A separate list shows everyone staged-but-unsent;
   select however many you want and send. This is the step that actually emails the sign-in link.
6. From here, it's identical to the single-person flow above: wait for each person to actually
   sign in, then Apply Auto Grants picks them up (bulk run, or Eligibility Worksheet, or
   individually) the moment their account exists.

## If a grant comes out wrong

- **Apply Auto Grants never overwrites a value an admin has set by hand** (`grant_source:
  'manual'`) -- it's always safe to re-run.
- To correct a specific person's number, edit their balance directly (Adjust, on their row, or via
  Grant & Carryover). That edit both fixes the number immediately and marks it `manual`, so it's
  permanently protected from being changed by a future bulk run.
- Every auto-grant is logged in the Time Off audit log (`balance.auto_grant`) with who/what/when,
  even though there's no single "undo all" button.

## Work-domain emails (a separate, optional nicety)

If someone's work email (an `mcdok.com`/`emeraldarches.com` work-domain address) is in the Organization
Structure workbook's Operator/Supervisor/GM columns or its broader contact-list sheet, it's
matched by **normalized full name** against the roster and shown as their preferred email for
invites. This has no bearing on whether Apply Auto Grants can run for them -- it only affects
which address an invite gets sent to. Match quality depends entirely on the name spelling being
identical (case/spacing aside) between the workbook and whatever name Meridian already has for
that person.
