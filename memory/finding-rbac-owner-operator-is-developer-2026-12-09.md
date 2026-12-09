# RBAC: Owner/Operator relabel + `is_developer` gate + per-user Profile & Permissions Report (2026-12-09)

## Background

Owner, same-day PM session, verbatim:

> "We also need to come up with a way to differentiate owner. Owner in regards to the app is me
> and tied with developer. (May can just drop owner part here) owner in the sense of Ryan, Gary
> and the other owners are the business owner/operators. Prior to sending invite, I want that
> separated. The business owners should have access app wide, but not development access. More
> like an admin would have over an app. They should be able to assign access to people and panels
> that are available to them. I should retain the right to mark panels unavailable for any or all
> users."

Followed by: "Go have a green light in permissions report and a yes to Owner/Operator renaming."

Earlier in the SAME session, a near-miss was caught and reverted: adding a NEW `profiles.role`
enum value (`'developer'`) was about to silently break production access, because **24+ live
Supabase RLS policies hardcode literal `role in ('admin','owner')` (or similar arrays) directly**
— not through any central function. Any new role VALUE needs every one of those policies updated
individually. That near-miss is why this dispatch is additive, not a new role.

## What shipped — Part A: Owner/Operator relabel + `is_developer`

**The relabel.** `src/engine/permissions.js`'s `DEFAULT_ROLES` — `{ id:'owner', label:'Owner /
Developer', ... }` → `label:'Owner / Operator'`. The `id` (`'owner'`), `level` (`1`), and
`permissions` (`OWNER_PERMS`) are **byte-identical to before** — this is a label-only change. Zero
RLS/schema impact: every RLS policy and every `hasPermission()` call keys off the `id`, never the
label.

Fixed every other hardcoded `"Owner / Developer"` string in real source (not test fixtures, not
`src/app/changelog/`, which is historical and never retroactively rewritten):
- `src/engine/permissions.js:376` (the actual label)
- `src/engine/forecast.js` (~1181) — in-app Help Guide/KB "roles and permissions" text
- `src/views/time-off.js`'s `MANUAL_ROLE_OPTIONS` — this was a 2026-12-06 one-dropdown-only
  override (`DEFAULT_ROLES.map(r => r.id==='owner' ? {...r, label:'Owner / Operator'} : r)`) built
  specifically *because* the global label still read "Owner / Developer" everywhere else at the
  time. That reasoning is now obsolete — folded away to just `MANUAL_ROLE_OPTIONS = DEFAULT_ROLES`.

Checked and found clean (no literal `"Owner / Developer"` string, so nothing to change):
`src/views/sage.js` (its `PromptLibraryModal` comment discusses "'developer' is not a real
profiles.role value" but never renders or hardcodes the label string itself),
`src/views/management.js`, `src/views/admin.js`.

**The `is_developer` column.** Already live in Supabase before this dispatch started (run by the
owner himself, in the same live session, under the repo's standing live-session DDL
authorization):
```sql
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_developer boolean NOT NULL DEFAULT false;
```
Fletcher's own profile (`id='c71d28f2-a210-42b3-8dfd-c872045010d5'`) has `is_developer=true` set;
every other profile defaults `false`. No further schema/DDL was needed or run for this dispatch.

**Wired through the app:**
- `src/app/App.js`'s profile-fetch `select` now includes `is_developer`; a new `isDeveloper`
  state (default `false`, fail-closed — same posture as `userRole`/`accessibleLocs`) is set from
  it alongside `setUserRole`/`setAccessibleLocs`.

**Exactly three gates moved from role/level-based to `isDeveloper`-based — and nothing else:**

| Gate | File | Was | Now |
|---|---|---|---|
| Panel Manager systemwide "disable for everyone" kill switch | `src/app/App.js`'s `PanelManagerPanel` | `isAdmin` prop = `effectiveRole`'s `level<=1` | `isDeveloper` prop (renamed throughout the component: `isAdmin`→`isDeveloper`, copy "Admin/Owner only" → "Developer access only") |
| Settings "🛠 Dev" tab | `src/views/management.js`'s `Settings` | `userRole==='admin'\|\|userRole==='owner'` | `isDeveloper` (new prop, threaded from `App.js`'s `h(Settings,...)` call site) |
| Feature Request `dev_notes` edit field | `src/views/task-queue.js`'s `TaskQueuePanel` (`isDev`) | `userRole==='admin'\|\|userRole==='owner'` | `!!isDeveloper` (new prop, threaded from `App.js`'s `h(TaskQueuePanel,...)` call site) |

**Deliberately left untouched** (everything else that was admin/owner role-gated before this
dispatch, per the owner's own "business owners should have access app wide" ask): payroll views
(`payroll.view`), Security panel, SAGE's `PromptLibraryModal` share-lock (`canShare`), Time Off
admin, equipment catalog, `management.js`'s "🗄 Data" / "🔄 Data Pulls" tabs (still
`userRole==='admin'||userRole==='owner'`, right next to the now-`is_developer`-gated "🛠 Dev" tab
— these are ordinary admin capability, not engineering-only), and every other admin/owner check in
the codebase. A business owner/operator (`role:'owner'`, `is_developer:false`) gets everything
they had before, minus exactly these three.

**`isDeveloper` is independent of "View as role".** The three gates read the REAL signed-in
user's `isDeveloper` state, not `effectiveRole`/`viewAsRole` — a developer previewing the app as a
GM still has (and should have) their own real developer capability; it isn't a role-template
property that a preview should swap out.

## What shipped — Part B: per-user Profile & Permissions Report

Owner ask, same message bundle: "Somewhere in app we need to be able to generate a report that
shows by user what their profile is... personal info on hand as well as app permissions granted."

**Placement decision:** a new `src/views/admin.js`'s `UsersTab` row action, "📋 Report", right next
to the existing "🧩 Panel Access" button (`UserPanelAccessModal`) — opens the new, exported
`UserProfileReportModal`. **Chosen over a Time Off tab** (the `AdminReportsTab`/`AdminEligibilityTab`
family) because Time Off's own roster (`buildEligibleRoster`'s `ELIGIBLE_ROLES`) deliberately
**excludes** `admin`/`owner` — exactly the two roles an audit of this new RBAC work is most likely
to be run against. `admin.js`'s `UsersTab` already lists every real profile regardless of role, and
already has the identical "row action button → per-person modal" IA pattern established by
`UserPanelAccessModal`/`LocationsEditorModal`, so this follows precedent rather than inventing a
new one.

**Visibility.** No new gate — the report rides the SAME `fullAccess` (`users.manage.all`) check
that already gates the entire Users tab in `AdminPanel`. Per CLAUDE.md's PII section ("Employee
NAME visibility follows existing role/scope gates, not a separate stricter rule"), this does not
invent a stricter or separate visibility standard. `viewerCanSeePayroll` (`hasPermission(userRole,
'payroll.view', orgRoles)`) is threaded through and reserved, but **no wage field is rendered at
all** in this first pass — see below.

**Personal info on hand**, resolved per the task's exact field list:
- Name, work/sign-in email (`profiles.email` — this literally IS the Supabase auth email).
- LifeLenz-sourced email + phone: matched by `profiles.person` (geid) against
  `loadLifelenzEmployeeContact()` (a simple trim/lowercase key match — display-only; NOT a second
  identity-resolution engine. `engine/time-off.js`'s `buildEligibleRoster` remains the canonical
  matcher for anything that WRITES data based on the match). Shown distinctly from the work email,
  with a "(same as sign-in)" note when they happen to coincide. No `person` mapping → "No LifeLenz
  identity link set", not a silent blank or a false match. Also applies the just-shipped
  `isSyntheticLifelenzEmail()` (rebased in from PR #2275, landed on `main` mid-session) so a
  LifeLenz-auto-generated `@noop.lifelenz.net` placeholder is reported as "No real LifeLenz email
  on file," never presented as if it were a real address.
- Hire date + job title code: `loadProfileRosterDates()` — `profiles.hire_date` /
  `job_title_code`, the **non-wage-gated** denormalized twin CLAUDE.md's own schema comment
  describes (`supabase/schema-profiles-roster-dates-2026-12-07.sql`). Deliberately NOT
  `loadLifelenzHireDates()` (wage-table-adjacent, RLS Owner/Admin/DO only) and NOT
  `loadEmployeeTenure()` (its own `select` always includes `hourly_pay_rate` — reading it at all
  would mean trusting RLS alone to keep wage data out of a report that explicitly promises not to
  show it; safer to never query a table that carries the field).
- Position: `profiles.position_tag` (free text, already collected at invite time).
- Store/location scope: `accessible_locs` resolved to real store names via `STORE_NAMES`, with a
  patch-name prefix when the set exactly matches a live `supervisorGroups()` patch.

**Never shown, anywhere in this report:** `ssn`, `dateOfBirth`/`birthday`,
`address`/`streetAddress`/`aptNumber`/`city`/`state`/`zipCode`, `emergencyContact*`,
`hourlyPayRate`/any wage figure — per CLAUDE.md's standing PII rule. Covered by a test that
asserts none of these labels/values ever appear in the rendered output.

**App permissions granted:**
- Role: resolved to its real `DEFAULT_ROLES` label (`getRoleById`) — e.g. "Owner / Operator", not
  the raw `'owner'` id — plus its level.
- Store/location scope: same resolved label as above.
- Panel access overrides: `loadPanelAccessOverrides(supabase, {userId, roleIds:[user.role]})`
  (both this person's own user-scope rows AND their role's role-scope rows) resolved through
  `permissions.js`'s existing `resolvePanelOverride`/`canSeePanel` — reused, not re-derived — into
  a readable per-panel ALLOW/DENY list, tagged "this person" vs. "role: `<label>`". A summary line
  gives the count of active overrides and how many panels currently resolve to denied end-to-end.
  Zero raw override JSON is ever rendered.

**Explicitly deferred (out of scope, per the owner's own instruction):** multi-role assignment
("I want to be able to multi assign roles too if ever wanted"). This report renders today's real
single-role model (`profiles.role`) as-is — no new schema, no UI implying a profile could hold more
than one role. Deferred for the same reason the `is_developer` design above is additive: a
multi-role profile would touch the same 24+ hardcoded `role in (...)` RLS policies, and deciding
how is its own RBAC-scoping pass, not a side effect of a reporting feature.

## Tests

- `src/__tests__/dispatch-is-developer-gate-2026-12-09.test.js` — the (role × is_developer) matrix
  the dispatch asked for, across all three real gates (PanelManagerPanel, Settings' "🛠 Dev" tab,
  TaskQueuePanel's dev_notes field): (a) `role:'owner', is_developer:false` → none of the three
  render; (b) `role:'admin', is_developer:true` → all three render; (c) `role:'owner',
  is_developer:true` → all three still render, proving the gate isn't secretly keyed off
  `role:'owner'` specifically. Also proves "🗄 Data"/"🔄 Data Pulls" stay role-gated, unaffected.
- `src/__tests__/task-queue-role-fix.test.js` — updated (the old assertions that `userRole:'admin'`
  alone made `dev_notes` editable are now FALSE; rewritten around the real `isDeveloper` prop, plus
  a new case proving `admin` with `is_developer` omitted/false is read-only).
- `src/__tests__/dispatch-panel-manager-core-section-2026-09-18.test.js` — `isAdmin:` props renamed
  to `isDeveloper:` throughout the two "systemwide kill switch" describe blocks; comments updated.
- `src/__tests__/dispatch-time-off-admin-ia-reports-2026-12-06.test.js` — comment above the
  surviving "Owner / Operator" assertion updated to describe the folded-away override, not the
  override mechanics themselves (the assertion's own behavior is unchanged and still passes).
- `src/__tests__/dispatch-role-panel-toggles-2026-11-02.test.js` — re-verified, not changed
  (its `not.toContain('Owner / Developer')` assertion was already about absence, trivially still
  true).
- `src/__tests__/dispatch-view-as-role-sandbox-2026-11-05.test.js` /
  `dispatch-view-as-scope-2026-11-08.test.js` — re-verified their `{id:'owner', label:'Owner /
  Developer'}` fixtures are synthetic local test data, never imported from the real
  `permissions.js`, so they assert nothing about the real label — left as-is.
- `src/__tests__/dispatch-user-profile-report-2026-12-09.test.js` — new: mounts the real exported
  `UserProfileReportModal` directly (same pattern `dispatch-admin-locations-picker-2026-11-09.test.js`
  already uses for `LocationsEditorModal`, since `UsersTab` itself short-circuits to "Connect
  Supabase" when the module-level `supabase` client is null in this test environment). Covers:
  personal info rendering, the PII never-shown list, real role-label resolution, a user-scope DENY
  override rendered readably, a role-scope ALLOW override tagged by role, the "not linked" case,
  the `@noop.lifelenz.net` synthetic-placeholder case, and store-scope name resolution.

## Proposed CLAUDE.md update (not applied — described for the owner to review and apply himself)

In the **RBAC Roles** table:
1. The `owner` row's **Label** column: `Owner / Developer` → `Owner / Operator`.
2. A new line directly under the table (or under the "Roles are enforced two ways" paragraph)
   documenting `is_developer`:

> **A third, independent mechanism exists alongside the two above: `profiles.is_developer`
> (boolean, additive, default `false`), owner go-ahead 2026-12-09.** NOT a new `profiles.role`
> value — the `role` CHECK constraint and the 9 role ids above are unchanged. Gates exactly three
> genuinely engineering-only capabilities, independent of role: the Panel Manager's systemwide
> "disable for everyone" kill switch (`App.js`'s `PanelManagerPanel`, `isDeveloper` prop),
> Settings' "🛠 Dev" tab (`management.js`), and Feature Requests' `dev_notes` edit field
> (`task-queue.js`'s `isDev`). A business owner/operator (`role:'owner'` or `'admin'`,
> `is_developer:false`) keeps every other admin/owner-tier capability (payroll views, Security,
> SAGE's prompt library, Time Off admin, etc.) — losing ONLY these three. See
> `memory/finding-rbac-owner-operator-is-developer-2026-12-09.md` for the full boundary and why
> this is additive rather than a new role (24+ hardcoded `role in (...)` RLS policies would
> otherwise all need individual updates — the same near-miss that blocked a `'developer'` role
> value earlier the same session).
