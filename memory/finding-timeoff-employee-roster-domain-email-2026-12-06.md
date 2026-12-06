# Time Off: "Invite from Employee Roster" rename + work-domain email preference (2026-12-06)

Owner ask, same night as the deny-reason/Denied-Requests dispatch:

> "Bitton that reads Invite from Lifelenz roster, lets change to invite from employee roster.
> can add info icon to explain where data loaded from and freshness of data. for all employees
> who have a mcdok or emerald arches domain email, use that as preferred email. list both in
> user profile. these emails come from org structure file. others have them as well and we can
> add them as we get them. we should prompt new users for them when in the invite process and
> tie their loging to them once supplied. ill let you figure out how to facilitate that"

## The rename

"Invite from LifeLenz Roster" -> "Invite from Employee Roster" (button text, modal title, in
both `AdminUsersTab` and `RosterInviteModal`). Not cosmetic: `buildEligibleRoster()` already
unions THREE sources (LifeLenz roster + `staff_assignments` +, as of this dispatch, the
org-structure email directory) -- "LifeLenz Roster" undersold what the picker actually draws
from. An info icon (`InfoDot`, reused -- it already existed in this file for the roster-row
provenance badge) next to both the button and the modal title explains the real sourcing and
freshness in plain text (LifeLenz refreshes daily via the automated pull; the org structure file
and assignments update whenever the owner re-uploads/edits them) -- no fabricated date, since no
single per-row freshness timestamp was available at this call site to show honestly.

## Where the domain emails actually come from

`data/org-structure/Organization_Structure.xlsx`'s `Locations` sheet already has exactly this
data (confirmed live, 2026-12-06): `OperatorEmail`/`OperatorEmail2`/`SupEmail`/`GMEmail` columns,
one row per store, e.g. store 3708 -> Ryan Thorley (`Ryan@mcdok.com`), Robert Spencer
(`Robert@mcdok.com`, supervisor), Cinthya Armedariz (`Cinthya@mcdok.com`, GM). This is the "org
structure file" the owner's message refers to -- not a new upload, the SAME workbook
`parseOrgStructure`/`parseOrgStructureCountDays`/`parseOrgStructureTaxRates` already read for
other things (dispatch #146, 2026-08-26 workshop-week marks; 2026-09-01 count-day fallback;
2026-12-03 tax rates).

## What was built

1. **`parseOrgStructureEmails(wb)`** (`src/parsers/index.js`) -- new extraction, same
   `Locations`-sheet/column-lookup-by-name convention as its three siblings above. One row per
   (store, role) pair: `{loc, name, email, roleHint}`, `roleHint` one of `'operator'`/
   `'supervisor'`/`'gm'`. `OperatorEmail2` (a co-owner sharing the "Owner/Operator" name field,
   e.g. "Rick/Kathy Thorley") emits a second row under the same name rather than being dropped.
   Dedup across the many stores one supervisor/GM covers is the CALLER's job, not the parser's
   (same split the sibling parsers already use) -- `saveOrgEmailDirectory` dedupes on upsert.
2. **`org_email_directory` table** (`schema-org-email-directory-2026-12-06.sql`, run live via the
   Supabase Management API this session -- confirmed with a direct `apikey`-only REST read,
   `content-range: */0`, real table, zero rows before the first import). **Name-keyed, not
   person_id-keyed** -- the source workbook carries only names, no LifeLenz geid or Supabase
   profile id, so there is no stable id to join on at import time. `person_name_norm` (lowercase/
   trimmed/single-spaced) is the unique key; broad read/write RLS, same posture as
   `store_tax_rates` and `lifelenz_employee_contact` (a work email isn't sensitive the way ssn/
   dob/address are).
3. **`saveOrgEmailDirectory(rows)` / `saveOrgEmailDirectoryEntry({name,email,roleHint})` /
   `loadOrgEmailDirectory()`** (`src/lib/supabase.js`) -- bulk upsert from the workbook import,
   a single manual-entry upsert (the invite-prompt path, below), and a plain read.
4. **Wired into the existing `'org-structure'` upload handler** (`App.js`, alongside the
   count-day/tax-rate saves already there) -- re-uploading the SAME workbook now also refreshes
   the email directory. "We can add them as we get them" is this: re-upload the file whenever the
   owner adds more Operator/Supervisor/GM emails to it.
5. **`buildEligibleRoster({..., orgEmails})`** (`src/engine/time-off.js`) -- new `domainEmail`
   (the org-structure-file email, or `null`) and `preferredEmail` (`domainEmail || email`) fields
   on every roster row, alongside the existing `email` (LifeLenz contact / profile email),
   **never dropped** -- "list both in user profile." Matched by normalized full name, the SAME
   mechanism `rosterByName` already uses for LifeLenz-roster-by-name matching -- no new
   normalization convention introduced.
6. **UI**: `RosterInviteModal` and `AdminUsersTab`'s per-row Invite button both now show/send the
   preferred (work-domain) email, with the other email shown as a second, muted line when it
   differs. `PersonDrilldownModal` shows both lines explicitly ("Email: ... (work · preferred)" /
   "Other email on file: ...").

## "Prompt new users for them... and tie their login to them once supplied"

A candidate with NO email at all (`preferredEmail` null) gets an inline "Add email…" prompt in
`RosterInviteModal` instead of a doomed-to-fail "Invite" click. Typing one in and clicking "Save &
Invite": (1) persists it via `saveOrgEmailDirectoryEntry` (role_hint `'manual_invite'`) so it's
remembered and shown as this person's preferred email from then on, without asking again; (2)
sends the real magic-link invite to exactly that address. **"Tying the login" needed no extra
plumbing**: Supabase's own `auth.users` keys a login to whatever email the sign-in link was sent
to -- sending to the right address already IS the tie. `sendRosterInvite(row, manualEmail)` is the
one function both UI call sites (the per-row button and the modal) go through.

## Verification

- New `src/__tests__/dispatch-timeoff-domain-email-2026-12-06.test.js` (11 tests):
  `parseOrgStructureEmails` extraction/dedup/STORE_NAMES-gate/malformed-email-shape behavior,
  `buildEligibleRoster`'s domain-email-wins-but-both-kept resolution, name-match
  case/whitespace-insensitivity, graceful no-directory-yet fallback.
- Updated `dispatch-time-off-admin-ia-reports-2026-12-06.test.js`'s 3 stale "Invite from LifeLenz
  Roster" / doomed-invite-click assertions to the new rename + Add-email-prompt behavior.
- Full suite (1018 files / 9538 tests) + build clean, within payload budget, before this file's
  own additions; re-verified file-by-file after.

## Companion dispatch, same night: Reports scope-structure card

Separate owner ask, same session: *"on reports utilization, can we list out the structure once
one is selected... if operator is chosen, show their locations and reports, if supervisor is
selected, show their locations and direct reports and note they have approval authority on
those below their reports as well."*

Added `ScopeStructureCard` (`src/views/time-off.js`, right below the Scope card in
`AdminReportsTab`) -- renders once a specific tier instance is picked (hidden for Organization
"All (combined)" and for the Individual tier, where there's a single person, not a structure, to
show). Deliberately NOT a reports-to graph walk (`whoOversees`/`buildDirectReports`) -- an
Operator/DO/OM/Patch "instance" here is a flat name->locs grouping
(`operatorGroups()`/`doGroups()`/`omGroups()`/`supervisorGroups()`), not itself always a roster
row with a graph position. Instead: who's actually on the roster at the stores in scope,
tier-grouped with `groupRosterByTier` -- the SAME grouping Users & Balances' own "Group by tier"
view already uses, reused rather than reimplemented. Shows the location names (pill list) and
the tier-grouped people, and for DO/OM/Patch specifically (where the selected scope IS an
oversight role, per the owner's "supervisor... approval authority on those below their reports
as well") appends a one-line note that approval authority reaches everyone at those locations,
not just whoever's listed as a direct report. Operator is excluded from that note -- owners/
operators aren't in the Time Off approval chain at all (see `RosterInviteModal`'s own header on
why "Owner/Operator" is a separate concept from the operational role ladder).

Tested via 3 new cases in `dispatch-timeoff-capsule-reports-employee-admin-2026-12-06.test.js`:
Location-tier structure renders the right store + in-scope people only; DO gets the cascading
note, Location doesn't; Individual hides the card entirely.

## Still open (not built this pass -- flagged, not silently dropped)

- No dedicated admin UI to manually add/edit/remove a directory entry outside the invite-prompt
  flow or a workbook re-upload. Both existing paths cover "add them as we get them" as asked;
  a standalone CRUD screen is a reasonable, separately-scoped follow-on if wanted later.
- `decideBalanceChangeRequest`'s own `decisionNote` has an identical "param exists, no UI passes
  it" gap to the one the deny-reason dispatch just closed for time-off requests -- out of scope
  here, noted in that dispatch's own memory file too.
