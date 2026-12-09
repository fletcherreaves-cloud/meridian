# LifeLenz-first email precedence + ChangeEmailBtn extraction (2026-12-09)

## What triggered this

Owner, verbatim, after the 2027 planning meeting (GMs + Supervisors) where invites-by-LifeLenz-email
was announced to the room: "here's what I need you to do: setup a table or append to existing that
lists email addresses known for employees. Primary should become LifeLenz email on file (unless it
is a LifeLenz email due to it defaulting to meet their setup requirements), secondary should be their
MCDOK or emraldarches email... In each person's settings, once onboarded, allow them to update their
preferred email in their personal settings. Figure out what that means for authentication or
reauthentication."

## Measured: the LifeLenz placeholder-email pattern is real and findable

Live SQL query, `lifelenz_employee_contact.email` grouped by domain:

| domain | rows |
|---|---|
| `gmail.com` | 1354 |
| `icloud.com` | 138 |
| `yahoo.com` | 88 |
| `noop.lifelenz.net` | **15** |
| `outlook.com` | 15 |
| `hotmail.com` | 14 |
| `mcdok.com` | 10 |
| `emeraldarches.com` | 1 |

`noop.lifelenz.net` is LifeLenz's own synthetic placeholder domain, issued when an employee has no
real email on file at setup time — this is exactly "a LifeLenz email due to it defaulting to meet
their setup requirements" from the owner's message. 15 real rows carry it.

## The fix

`src/engine/time-off.js`:
- New exported `isSyntheticLifelenzEmail(email)` — true iff the domain is `noop.lifelenz.net`
  (case-insensitive).
- `buildEligibleRoster()`'s `preferredEmail` computation flipped from `domainEmail || row.email ||
  null` to `realLifelenzEmail || domainEmail || null`, where `realLifelenzEmail` is `row.email`
  unless it's a synthetic placeholder. Net effect: a real LifeLenz email now wins over a work
  (MCDOK/Emerald Arches) email — the opposite of the 2026-12-06 dispatch's precedence — **except**
  when the LifeLenz email is the synthetic placeholder, in which case the work email is used exactly
  as before.

Two UI spots in `src/views/time-off.js` carried a "(work)"/"work · preferred" badge keyed off
`domainEmail` existing at all, not off it actually winning — live bug the moment precedence flipped
(a domain email could exist but lose to a real LifeLenz email). Both fixed to check
`preferredEmail === domainEmail` directly: the person-detail popup and the `RosterInviteModal`
candidate rows.

## "Update preferred email in personal settings" — extracted, not rebuilt

`TimeOffProfileScreen` already had a complete, working email-change flow (calls the real
`supabase.auth.updateUser({email})`, same call `AuthGate.js`'s password screens use) — but its own
header comment's claim that it was "reached from the global top-nav avatar menu" was false (zero
render call sites outside its own file, confirmed by grep before touching anything). So the fix was
extraction, not a rewrite: pulled the whole flow into a new shared `ChangeEmailBtn` component in
`src/components/AuthGate.js` (same self-contained button + fixed-position modal idiom as the
existing `ChangePasswordBtn`/`SignOutBtn`), and wired it into BOTH `TimeOffProfileScreen`'s Account
card and `shell.js`'s app-wide `ProfileMenu` — one real implementation, not two copies of the same
`updateUser({email})` + confirmation-link flow.

**Reauthentication needs nothing custom.** Supabase's `auth.updateUser({email})` triggers Supabase's
own confirmation email to the new address; `auth.users.email` (the sign-in email) does not change
until that link is clicked. There is no separate "preferred email" column distinct from
`auth.users.email`/`profiles.email` — that field IS "the actively used email," already starting at
whatever `buildEligibleRoster`'s precedence computed as the default, and only changing once a person
acts in `ChangeEmailBtn` — exactly the owner's "by default, then by user selection."

## Real regression caught by the test suite during extraction (not a test bug)

The old inline `TimeOffProfileScreen` implementation called its submit function from a plain
`onClick` on a `type:'button'` button — **no `<form>` element at all**. The new `ChangeEmailBtn`
wraps the same `type="email"` input in a real `<form onSubmit>` with a `type="submit"` button.

That change introduced a real behavior difference: browsers (and jsdom, which implements the same
HTML5 Constraint Validation API) run native format validation on a `type="email"` input **only at
actual form submission** — never on a plain button click with no form. So typing `"not-an-email"`
and clicking the old button always reached the component's own regex check and showed its own
friendlier error message; doing the same against the new form-wrapped version got silently
intercepted by the browser's own native "please include an '@'" validation, which blocked the
`submit` event before our handler ever ran — so our custom error message stopped being reachable for
true format violations, in a real browser, not just in the test.

Caught by `src/__tests__/dispatch-timeoff-capsule-reports-employee-admin-2026-12-06.test.js`'s
pre-existing "rejects an invalid email client-side" test (unchanged logic, only its button-text
selectors needed updating for the extraction) — the test was right, the refactor was wrong. Fixed
with `noValidate` on the `<form>`, so our own validation message stays in control.

**Lesson for future `onClick`-handler → `<form onSubmit>` conversions**: adding a real `<form>`
around an already-typed input (`type="email"`, `type="url"`, `type="number"`, etc.) is not a neutral
wrapper — it turns on native browser constraint validation that wasn't running before. Add
`noValidate` whenever the component's own validation message is meant to be the one the user sees.

## Status

- `isSyntheticLifelenzEmail` + precedence flip: `src/engine/time-off.js`.
- `ChangeEmailBtn`: `src/components/AuthGate.js`, wired into `src/views/time-off.js` and
  `src/app/shell.js`.
- Badge-logic fix: `src/views/time-off.js` (person-detail popup + `RosterInviteModal`).
- `noValidate` fix: `src/components/AuthGate.js`.
- Full suite: 1087/1087 files, 10301/10301 tests passing. Build: clean, within eager-payload budget.

## Not done in this pass (owner asked for all of this in the same message — tracked separately)

- **Per-user profile + permissions report** ("personal info on hand... app permissions granted") —
  not started.
- **Multi-role assignment** ("I want to be able to multi assign roles too if ever wanted") — not
  started, deliberately deferred. A same-session RBAC experiment (adding a `developer` role tier)
  found that `profiles.role` is NOT a clean abstraction: 24+ live Supabase RLS policies hardcode
  literal `role in ('admin','owner')` arrays rather than going through a central function, so any new
  role value (and, by the same logic, any mechanism that lets one person carry more than one role)
  needs its own careful audit against every one of those policies, not a quick schema add. See the
  RBAC-naming discussion in this same session's PM thread for the proposed safer design (a boolean
  `is_developer`-style flag instead of a new role enum value) — not yet implemented, awaiting
  explicit owner go-ahead.
