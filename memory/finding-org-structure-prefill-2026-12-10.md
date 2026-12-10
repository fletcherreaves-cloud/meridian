# Org Structure pre-population for the invite wizard (backlog item, 2026-12-10)

## The ask

Long-pending backlog item: "Pre-populate Roles & Assignments from org structure." When an admin
is inviting/editing a user, Meridian often already knows the answer from data it has already
ingested — surface it as a **suggestion**, never a silent auto-apply.

## What was already there (checked before writing anything, per CLAUDE.md's "check whether the
idea already exists" rule)

- `org_email_directory` (`loadOrgEmailDirectory`, `src/lib/supabase.js`) — name + email + a role
  hint (`'operator'|'supervisor'|'gm'|'directory_contact'|'manual_invite'`), fed by
  `parseOrgStructureEmails`/`parseOrgStructureContacts` (`src/parsers/index.js`).
  **Measured directly before assuming its shape: this table carries NO per-store `loc`.**
  `parseOrgStructureEmails`'s own row shape (`{loc, name, email, roleHint}`) has a `loc`, but
  `saveOrgEmailDirectory` (`src/lib/supabase.js`) only ever writes
  `{person_name_norm, person_name, email, role_hint, source, updated_at}` — the loc is dropped on
  save, and `schema-org-email-directory-2026-12-06.sql`'s own table definition has no loc column
  at all. So this source can tell you a person's ROLE HINT but never which STORE they're at.
  This is a real, load-bearing gap, not an oversight to quietly patch around — adding a loc
  column is schema/DDL, out of this feature's scope (flagged below, not built).
- `src/engine/bulk-onboarding.js`'s `positionTagHintFromRoleHint` already maps a directory
  roleHint to a position-TAG suggestion for the CSV bulk-import flow (`src/views/bulk-import.js`)
  — but **deliberately does NOT suggest a ROLE** from the hint, citing exactly the
  privilege-escalation concern CLAUDE.md's RBAC section warns about (an 'operator' hint is
  ambiguous between the top 'owner'/'vp' tiers). That decision is specific to the *bulk* CSV
  flow (many people at once, imported from a spreadsheet cell nobody double-checks row by row)
  and is left untouched by this change.
- `supervisorGroups()`/`doGroups()`/`omGroups()`/`operatorGroups()` (`src/constants.js`) — the
  REAL, hand-maintained org chart, name -> the list of store locs that person covers. This is the
  only source in the app that can answer "which stores" for a patch/district-level person, and
  it's what this feature actually leans on for the store-assignment half of the suggestion.
  CLAUDE.md's own RBAC section says the `owner` role id is literally the tier real
  operators (Ryan Thorley, Gary Mornhinweg — both named in `operatorGroups()`) hold, so a name
  match there suggesting role `'owner'` is this app's own documented mapping, not a guess.
- `src/views/admin.js`'s `InviteUserWizard` (5-step, shipped 2026-12-08, see
  `memory/finding-invite-wizard-2026-12-08.md`) is the real single-user add/invite surface — the
  "Roles & Assignments" admin screen the backlog item refers to. (`AssignmentsTab`, which is
  ALSO literally labeled "Roles & Assignments" in the Admin panel's tab bar, is a different
  feature — the multi-role-per-person `staff_assignments` graph for altitude/scope resolution,
  not the single profile `role`/`accessible_locs` fields a new invite actually sets. The wizard
  is the correct integration point for a per-person role+store suggestion.)

## What shipped

`src/engine/org-structure-match.js` — pure matching/scoring engine (no React, no Supabase),
`buildOrgStructureSuggestion({name, email, directory, groups})`. Wired into `InviteUserWizard`:
loads `org_email_directory` once on mount, computes a suggestion from the typed name/email on
every render, and shows it as a dismissible, never-auto-applied card above the Role picker
(Step 2) and above the Stores picker (Step 3). Applying either only fills that one field (Apply
on Step 2 also fills Position tag, but only if that field is still blank — never overwrites
something the admin already typed).

### Confidence tiers (in order, worst never hidden behind a better-sounding one)

- **`exact`** — an exact email match against `org_email_directory`, OR an exact name match
  (after `normalizePersonName`: lowercase + trim + collapsed whitespace + diacritic-fold) against
  the directory or one of the four org-chart maps. Diacritic-folding is deliberate and tested:
  `constants.js`'s real seed spells one supervisor `"ZüKarr Eaves"`; an admin typing the plain
  ASCII `"Zukarr Eaves"` still reaches `exact`, not `fuzzy` — that's a normalization equivalence,
  not a guess at identity.
- **`fuzzy`** — best name match scores `>= FUZZY_THRESHOLD (0.82)` but `< 1` (Levenshtein-ratio
  similarity). Always rendered with the two compared strings shown, and the UI badge explicitly
  says "fuzzy match — verify spelling", never "exact".
- **`ambiguous`** — more than one distinct person reaches the best tier found. Every candidate is
  returned and rendered with its own "Use this" action; none is pre-selected or highlighted as
  the likely one.
- **`none`** — nothing reaches even the fuzzy threshold, or nothing is actionable for the field
  being rendered (e.g. a `directory_contact` match has no role to suggest and no store either —
  no card renders at all; an empty/low-confidence box would be worse than no box).

### Role-suggestion precedence (deliberately conservative)

An org-chart-map match always outranks a directory roleHint for ROLE — the maps are the live,
current org chart; the directory is a coarser name+email hint. Within the directory, **only
`'gm'` and `'supervisor'` ever suggest a role at all** (`DIRECTORY_ROLE_HINT_TO_ROLE_ID = {gm:
'gm', supervisor: 'area_supervisor'}`) — `'operator'` and `'directory_contact'`/`'manual_invite'`
suggest no role (same reasoning `positionTagHintFromRoleHint`'s own comment already uses), only
confirm identity and feed the position-tag hint. An exact NAME match against `operatorGroups()`
is the one case this file suggests the top-tier `'owner'` role for, since that's the literal
documented org chart, not a coarse hint — and it is still only ever a suggestion requiring an
explicit admin click, surfaced inside a wizard whose own Step 5 Review screen already flags
level-1 roles before anything is sent.

### What this feature deliberately does NOT do

- **No store suggestion for a GM-hinted directory match with no org-chart-map hit.** Because the
  per-store `loc` is dropped before `org_email_directory` is ever saved (see above), a `gm`
  roleHint match from the directory alone suggests the role `'gm'` but **no store** — the card
  simply has nothing to show for the Stores step. This is a real, named limitation, not a bug:
  fixing it for real would mean persisting the loc (a new column — schema/DDL, Tier C per
  CLAUDE.md, flagged below, not built unprompted).
- **No new Supabase table, no new column, no new pull.** Everything here reads data Meridian
  already has in memory/already-loaded form (`loadOrgEmailDirectory` + the four constants.js
  group functions). Zero schema changes.
- **Nothing is ever applied without an explicit click.** The suggestion is computed on every
  render but never written into `role`/`locValue`/`positionTag` state until `Apply` (or, for an
  ambiguous match, that specific candidate's `Use this`) is clicked.

## Flagged for a separate, larger ask (not built here, per this feature's own scope guardrail)

Adding a `loc` column to `org_email_directory` (and updating `saveOrgEmailDirectory` to keep it)
would close the GM/store gap above — a GM's own store IS present in the Org Structure workbook at
parse time (`parseOrgStructureEmails`'s row already carries it), it's only discarded on save.
That's schema/DDL (Tier C, CLAUDE.md's self-maintenance framework) and is a real, worthwhile
follow-on, but out of scope for this change — flagged in the PR for the owner to decide on, not
built unprompted.

## Tests

`src/__tests__/dispatch-org-structure-prefill-2026-12-10.test.js` — 25 tests:
`normalizePersonName`/`nameSimilarity` boundary cases (diacritic fold, blank input, typo above/
below threshold), `buildOrgStructureSuggestion` (no input, no match, exact email, exact name,
directory-row merge-by-identity, group-map precedence over directory roleHint, `operatorGroups`
-> `'owner'`, bare `'operator'` roleHint -> no role, fuzzy match, two distinct genuinely-tied
ambiguous candidates, one-candidate-clearly-better-than-a-weaker-second-one), and five tests that
mount the REAL `InviteUserWizard` (exported from `src/views/admin.js` for direct testing, same
reasoning as `LocationsEditorModal`'s own export) with a mocked `loadOrgEmailDirectory`, driving
it through actual DOM events — exact-email role suggestion applied through to the Review step, no
suggestion card at all on a true non-match, fuzzy labeling, ambiguous candidate list with two
independent "Use this" actions, and a store suggestion sourced purely from `supervisorGroups()`
(no directory row at all) applied through to the Review step's store-access summary.
