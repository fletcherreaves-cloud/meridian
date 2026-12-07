# Vacation self-service lockdown + Help/Support entry point (2026-12-07)

Owner's original ask, verbatim, live session: "for vacation days, change in how we are going
actually to administer it. The eligible employees are required to commit to their vacations
prior to the year beginning. I want the app to lock down the ability to a user to actually use
this app to request a vacation day, rather notify them of their balance of vacation days only.
when they try to submit a vacation date give the user a notification to contact their supervisor
for changes. it will then be manually added to the app by admin (Molly primarily)... add a place
for her to send product design requests or help for changes and functionality. All users need
access to basic help and troubleshooting, even in locked down Time Off Only environment... For
the original ask, allow the vacation determination to be a setting for future use." When later
asked to scope the Help/Support piece specifically: "Simple request form only, for now" --
explicitly NOT SAGE, NOT a restricted-chat experience.

Two independent features, documented together since they shipped in the same dispatch.

---

## 1. Vacation self-service lockdown

### Schema -- measured live, not assumed

Before writing any code, read `time_off_policies`'s real columns via the Supabase Management
API (`select column_name, data_type, column_default, is_nullable from information_schema.columns
where table_name='time_off_policies'`). Confirmed columns: `id, vacation_days_per_year,
pto_days_per_year, carryover_rule, carryover_cap_days, grant_month, grant_day,
proration_method, updated_at, display_unit, hours_per_day` -- no existing lockdown flag.

Ran, live, via the Supabase Management API (standing authorization for schema/DDL in a live
session with the owner, CLAUDE.md Dev Rules):

```sql
alter table public.time_off_policies
  add column if not exists vacation_self_service_locked boolean not null default false;
```

Verified afterward with two separate queries (not inferred from the DDL succeeding):
- `information_schema.columns` shows the new column: `boolean`, `column_default: false`,
  `is_nullable: NO`.
- `select id, vacation_self_service_locked from public.time_off_policies` on the real singleton
  row (`id=1`) returns `vacation_self_service_locked: false` -- the default applied to the
  existing row, not just future inserts.

### App-side mapping

`src/lib/supabase.js`:
- `loadTimeOffPolicies()` now also returns `vacationSelfServiceLocked: !!data.
  vacation_self_service_locked`.
- `saveTimeOffPolicies(patch)` writes `row.vacation_self_service_locked =
  !!patch.vacationSelfServiceLocked` whenever `patch.vacationSelfServiceLocked != null` -- same
  `!= null` convention every other field in that function already uses (so an explicit `false`
  still gets written, only an omitted key is skipped).

### Where it's edited

`src/views/time-off.js`'s `AdminGrantCarryoverTab` (Admin > Settings > Grant & Carryover -- the
existing screen that already edits every other org-wide policy default). Did NOT build a second
policies editor -- found this one by reading where `loadTimeOffPolicies()`'s result already gets
edited, per the task's own instruction. New card: "Vacation requests are admin-managed", a
`ToggleSwitch` (the same component `TimeOffProfileScreen`'s notification prefs already use) bound
to `form.vacationSelfServiceLocked`, saved through the SAME `save()` -> `saveTimeOffPolicies(form)`
round trip as carryover rule / proration / display units -- not its own immediate-save control,
since it's one more org-wide policy default, not a separate concern.

### Where it's enforced

`src/views/time-off.js`'s `RequestTab` (the employee-facing "+ Request Time Off" flow):

```js
const vacationLocked = bucket === 'vacation' && !!policies?.vacationSelfServiceLocked;
```

Scoped to the `vacation` bucket only -- switching the bucket pill to `pto` always restores the
normal date-picker/submit UI, regardless of the setting, because the check includes
`bucket === 'vacation'`.

When `vacationLocked` is true, the request form's body (everything after the bucket pills)
renders a balance card ("Your vacation balance", using the SAME `fmtDaysAmount`/`availableDays`
the normal preview already uses -- never hidden, per the owner's own "notify them of their
balance... rather" wording) plus a warn-tone `Banner` directing them to contact their supervisor.
No date inputs, no note field, no submit button exist in that branch at all.

Defense in depth: `submit()` itself also checks `vacationLocked` first and refuses (setting a
message) before doing anything else -- belt-and-suspenders against a stale draft-resume setting
`bucket` back to `'vacation'` while locked, or any other path that could still call `submit()`.
The UI never renders a button to trigger this in the locked state; the guard is there so the
*function* can't be made to submit a locked vacation request either.

When the setting is off (the default), nothing about `RequestTab` changed -- the `vacationLocked`
branch is simply never taken, and the rest of the file is byte-identical to before this pass
except for being pulled into an `else` array (spread into the same `div(...)` call that used to
list those children directly).

---

## 2. Help & Support entry point

### Why `feature_requests`, not a new table (the actual "check before building" call)

Measured both tables live before deciding, not assumed:

```sql
select table_name, column_name, data_type, column_default, is_nullable
from information_schema.columns
where table_name in ('time_off_policies','feature_requests');
```

`feature_requests` columns: `id (uuid, default gen_random_uuid()), title (not null), description,
category (default 'General'), status (default 'idea'), priority (default 'medium'),
submitted_by, dev_notes, completed_version, votes (default 0), is_seed (default false),
created_at, updated_at, tenant_id`.

RLS (`pg_policies`): `feature_requests: public write` is `ALL` for `{public}` with `qual: true`
(plus a `tenant_insert`/`tenant_select`/etc. set scoping by `tenant_id`) -- so ANY signed-in user,
including a plain employee with zero admin grants, can already insert into this table. A
`set_tenant_id_trg` `BEFORE INSERT` trigger fills `tenant_id` automatically, so no caller-side
tenant handling is needed -- confirmed via `pg_trigger`, not assumed from the column's own
(`null`) default.

This table is already the live target of `saveFeatureRequest()` (`src/lib/supabase.js`), already
called by the main Feature Requests panel (`task-queue.js`) AND by SAGE's own "🐞 Log" action
(`sage.js`) -- i.e. it's already Meridian's one general-purpose "someone submitted an idea/issue"
sink, not something built for this dispatch.

**The call:** reuse it, don't build a second one. `feature_requests`' shape IS genuinely
roadmap/voting-oriented (`votes`, `status`, `completed_version`, `is_seed`) -- a mismatch for a
one-off help ticket in the abstract sense the task asked me to weigh. But every one of those
columns is nullable or defaulted, none of them render anything false or misleading for a row
nobody votes on or ships a version against (a `votes:0` row that never gets voted on is
indistinguishable from any other un-voted idea already in that table), and a brand-new dedicated
table would duplicate the exact same four columns (title/description/category/submitted_by) this
one already has, for no real behavioral gain -- plus it would need its own RLS write policy and
its own admin-facing list UI that doesn't exist yet (nobody asked for a second inbox to check).
Tagging is solved for free: prefixing `category` with `Time Off · <label>` makes a Time-Off
submission its own distinct filter chip in the Feature Requests/Task Queue panel's existing
dynamic category-pill bar (`task-queue.js`'s `presentCats`, derived from whatever category values
are actually on file -- no code change needed there at all), which is exactly the
"distinguishable from a main-app submission" requirement, with zero schema change.

If this ever needs its own admin inbox, SLA tracking, or a status workflow distinct from
Feature Requests' idea/planned/completed ladder, that's the point to split it into a dedicated
table -- not before there's a real need for behavior `feature_requests` doesn't have.

### The component

`src/views/time-off.js`'s `TimeOffHelpModal({ me, onClose })` (exported): a `ModalShell` with a
4-option `SegmentedPills` (Bug / Question / Feature idea / Access issue, local ids
`bug/question/feature/access`) and a single textarea. On submit, calls:

```js
saveFeatureRequest({
  title: `[Time Off] ${label}: ${text.slice(0, 60)}...`,
  description: text,
  category: `Time Off · ${label}`,
  submitted_by: me?.name || me?.email || 'Time Off user',
});
```

`title` is derived automatically (never a second field for the user to fill) so the form stays
exactly as simple as the owner asked -- one category choice, one description box, Send.

### Why it lives inside `TimeOffPanel`'s own shell, not a route

The real "Time Off only" lockdown (`buildTimeOffOnlyOverrideRows`, `src/engine/permissions.js`)
writes an explicit DENY override for every OTHER registered panel and a single ALLOW for
`time-off` -- so a user under that lockdown can open exactly one panel, ever. A route-based Help
page, or a Help panel of its own in the registry, would get denied by the exact same mechanism
that's supposed to make this feature reachable for that user. So `TimeOffHelpModal` is rendered
once at `TimeOffPanel`'s own top-level return (`helpOpen && h(TimeOffHelpModal, ...)`), triggered
by a plain, ungated "? Help" button in the header row next to the (admin-only) Demo Data toggle --
the one control in that row with no role check at all, since it's needed by a locked-out plain
employee exactly as much as by an admin.

### Verification done this dispatch

- `buildTimeOffOnlyOverrideRows('user-123')` (the REAL function, REAL `PANELS` registry, no
  stand-in list) produces exactly one `allow` row (`panel_id:'time-off'`) and one `deny` row per
  every other registered panel.
- Running `canSeePanel` (the real visibility gate) over every real panel with those exact rows,
  for a plain `manager` role, resolves visible panels to `['time-off']` -- confirming there is
  genuinely only one panel such a user can ever open.
- Mounting the real `TimeOffPanel` for that same plain, non-admin, zero-grant profile shows the
  "? Help" button is present and opens `TimeOffHelpModal` -- i.e. the one panel this user can
  reach does carry the entry point, closing the loop between "what's allowed" and "what's in it".

See `src/__tests__/dispatch-vacation-lockdown-help-2026-12-07.test.js` for all of the above, plus
the lockdown-toggle persistence/UI tests and the PTO-unaffected test.

## Files touched

- `src/lib/supabase.js` -- `loadTimeOffPolicies`/`saveTimeOffPolicies` mapping for the new column.
- `src/views/time-off.js` -- `AdminGrantCarryoverTab` (new toggle card), `RequestTab` (lockdown
  branch + `submit()` guard), new `TimeOffHelpModal` + `HELP_CATEGORIES`, `TimeOffPanel` (new
  `helpOpen` state, header button, modal render).
- `src/__tests__/dispatch-vacation-lockdown-help-2026-12-07.test.js` -- new.
- `src/app/changelog/5.982.js` + regenerated `src/app/changelog-latest.js` (v5.981 was taken by
  a sibling dispatch, "Time Off Teams: Coverage Gaps section", that landed on the base branch
  while this one was in flight -- rebased onto it, renumbered to 5.982).
- Supabase: `time_off_policies.vacation_self_service_locked` column (live DDL, verified above).
