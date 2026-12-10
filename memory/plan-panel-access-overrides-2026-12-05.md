# Plan: reconciled panel-access overrides (per-user + per-role-beyond-ladder)

**Status: ✅ LIVE — designed, schema run, and wired into the real render path (2026-12-06);
§6's precedence question was RESOLVED 2026-12-10, and the answer is the OPPOSITE of what this
file's own status line used to claim.** The schema (§2) and the general go-ahead to run it live
were real and are unchanged. But this status line previously also said *"the owner approved...
§3's precedence (including the DENY-wins-over-level-1 call)"* — **that overclaimed §6's own open
question as settled when it was not.** §6 itself (below, never edited) still correctly recorded
this as a flagged recommendation awaiting a real yes/no, not a decision already made — the status
banner and §6 had drifted apart, and the banner was the wrong one. Walked through properly via a
decision card on The Pass (`dec-panel-override-admin-bypass-2026-12-05`), given both options
spelled out, the owner picked the OPPOSITE of §3.2's recommendation, verbatim: *"I think 2 is the
better choice, if i am missing something, please walk me through it further as to consequences"*
— i.e. **admin/owner stay unconditionally un-restrictable; DENY (and ALLOW) only ever apply below
that tier.** `canSeePanel` (`src/engine/permissions.js`) was corrected to match 2026-12-10 — see
`memory/finding-panel-override-admin-bypass-decision-2026-12-10.md` for exactly what changed and
why no schema change was needed. §3 below is now HISTORICAL — it documents what shipped between
2026-12-06 and 2026-12-10, not the current behavior; do not implement against it without reading
the correction above first.

The wiring dispatch (2026-12-06, same day as the schema) is what the rest of this status line
describes: §5 below is done, not just planned — `src/lib/supabase.js`'s three new functions,
`App.js`'s `seesPanel`, `panel-registry.js`'s `panelsForSection`/`testKitchenPanels` threading, and
`admin.js`'s live per-user editor are all merged. See the bottom of §5 for exactly what shipped,
what was deliberately left for later, and the one thing worth a second look (a GM who can open
AdminPanel via `users.manage.lower` but isn't on the RLS write-policy's role list).

**Written by:** Priya (Entremétier), first dispatch on this project, 2026-12-05. Wiring landed by
a follow-up dispatch, 2026-12-06.

---

## 1. The two backlog items, and why they're one design

From `memory/backlog-compiled-2026-12-04.json` (compiled 2026-12-04, flagged there as overlapping):

1. **"Let an admin restrict individual users from specific panels, not just whole roles."**
   Owner: he'll want to restrict any panel for any specific person he chooses, ahead of handing
   out logins to outside operators. Confirmed by re-reading `src/engine/permissions.js` end to
   end (this dispatch): access control is 100% role-based. `hasPermission(roleId, permKey)` and
   `isPanelEnabledForRole(panelId, roleId)` both key ONLY on `roleId` — there is no `userId`
   parameter anywhere in the file, no per-user column on `profiles` for this (schema.sql's
   `profiles` table has `role`, `accessible_locs`, `org`, `person`, notification-consent fields —
   nothing panel-shaped), and no per-user table anywhere in `supabase/schema*.sql`. Every person
   sharing a role sees an identical panel set. Ask #1 confirmed real and still unbuilt.

2. **"Let a role delegate panel access to the roles below it."** From the same brain-dump:
   role-based panel active/inactive toggles, PLUS letting a role grant ADDITIONAL panel access to
   roles it manages (a master/admin setup), beyond the fixed `DEFAULT_ROLES` ladder.
   **Re-measured against the live code — this is MOSTLY already shipped, not mostly open:**
   - "Role-based panel active/inactive toggles" = `disabledPanels` (dispatch 2026-11-02,
     `isPanelEnabledForRole` in `permissions.js`, UI in `admin.js`'s `RolesTab`). **Live.**
   - "Letting a role... grant access to roles it manages" = `RolesTab`'s existing
     `canManageRole`-scoped visibility: a `users.manage.lower` holder (not full
     `users.manage.all`) sees only roles they strictly outrank and CAN toggle both permission
     keys and `disabledPanels` for those roles (not gated behind `fullAccess` — only
     add/rename/delete-role are). Confirmed live via
     `src/__tests__/dispatch-role-panel-toggles-2026-11-02.test.js`'s own "a scoped caller CAN
     toggle panel access for a role they outrank" test, which already passes on `main`.
   - **The one real, unbuilt gap:** `disabledPanels` is opt-**OUT** only. At every call site that
     actually gates rendering (`App.js`'s `panelEnabled`/`perm`, used in `shell.js` nav/search and
     `App.js`'s modal-open checks), the formula is
     `(!panel.perm || perm(panel.perm)) && panelOk(panel.id)` — an **AND**. `disabledPanels` can
     only narrow what a role's perm keys already allow; it can never widen it. So "grant
     ADDITIONAL panel access... beyond the fixed ladder" — e.g. letting a DO-managed OM see one
     specific panel that's gated behind a perm key OM's template doesn't carry — **cannot be done
     today by any mechanism**, role toggle or otherwise. That's the real remaining half of ask #2.

**Why one mechanism, not two:** ask #1 wants a scoped override keyed by **user**; ask #2's real
gap wants a scoped override keyed by **role**, that can ALLOW (not just deny) beyond the
template. Same shape, different scope. Building ask #1 as a new per-user table and ask #2's gap
as a second new array-on-role-object mechanism would be exactly the "built twice" the backlog
compilation flagged against. One override primitive, two scope types, serves both.

---

## 2. Proposed schema (NOT created — owner sign-off needed)

```sql
create table if not exists public.panel_access_overrides (
  id          uuid        default gen_random_uuid() primary key,
  scope_type  text        not null check (scope_type in ('user','role')),
  -- scope_type='user'  -> scope_id is profiles.id (uuid, stored as text for one shared column)
  -- scope_type='role'  -> scope_id is a role id string (DEFAULT_ROLES id or a custom org_roles id)
  scope_id    text        not null,
  panel_id    text        not null,           -- a panel-registry.js PANELS[].id
  mode        text        not null check (mode in ('allow','deny')),
  note        text,                            -- admin-entered reason, shown in the editor
  created_by  uuid        references public.profiles(id),
  created_at  timestamptz not null default now(),
  tenant_id   uuid
);
-- One row per (scope_type, scope_id, panel_id) -- a second row for the same triple is a data bug,
-- not a valid "both allow and deny" state. Enforce it, don't just hope the UI never writes one.
create unique index if not exists panel_access_overrides_scope_panel_uniq
  on public.panel_access_overrides (scope_type, scope_id, panel_id);

alter table public.panel_access_overrides enable row level security;

drop trigger if exists set_tenant_id_trg on public.panel_access_overrides;
create trigger set_tenant_id_trg before insert on public.panel_access_overrides
  for each row execute function public.set_tenant_id();

-- Every signed-in user needs to READ the overrides that apply to them (client-side gate, same
-- "UI-layer gate, RLS is the real boundary" relationship every permissions.js key already has) --
-- but only users.manage.all/users.manage.lower holders may WRITE one, same split RolesTab's
-- existing fullAccess/canManageRole logic already enforces for disabledPanels. A deny-override on
-- a SPECIFIC user is explicitly allowed to target someone who holds users.manage.all themselves
-- (ask #1's whole point) -- so the write policy checks the ACTOR's permission, not the target's.
drop policy if exists "panel_access_overrides: tenant select" on public.panel_access_overrides;
drop policy if exists "panel_access_overrides: managers write" on public.panel_access_overrides;
create policy "panel_access_overrides: tenant select" on public.panel_access_overrides
  for select using (tenant_id = public.current_tenant_id());
create policy "panel_access_overrides: managers write" on public.panel_access_overrides
  for all using (
    tenant_id = public.current_tenant_id()
    and public.get_my_role() in ('admin','owner','vp','do','om','area_supervisor')
    -- NOTE: this is a coarse "has users.manage.lower-equivalent role" check, not the finer
    -- canManageRole(actor, target-role) ladder-distance check permissions.js does client-side.
    -- RLS can't easily express "actor outranks the TARGET of a role-scoped row" without a SQL
    -- port of canManageRole (schema.sql already ports a couple of permissions.js functions this
    -- way, e.g. review_role_to_ladder() -- same pattern, real but real work). Open question for
    -- whoever runs this migration: port the ladder check into SQL in the same pass, or ship the
    -- coarser role-list check first and tighten later. Flagged in §6, not decided here.
  )
  with check (tenant_id = public.current_tenant_id());
```

**Why a new table, not a `profiles.panel_overrides jsonb` column:** a role-scoped row has no
`profiles.id` to live on — `org_roles` (the existing JSON blob in `org_config`) is the natural
home for role-scoped data (which is exactly where `disabledPanels` already lives), but a per-user
override needs its own row keyed by `profiles.id`, and a single table serving both scope types
(rather than a `profiles` column for one and an `org_roles` array for the other) is what actually
makes this ONE mechanism instead of two parallel ones that both need the same resolver logic
duplicated against two different storage shapes. The `panel_owner_grants` table
(`supabase/schema-panel-ownership-2026-11-07.sql`, shipped 2026-11-07 for Projections-ownership
delegation) is the closest existing precedent in this repo for exactly this shape — scoped grant
rows, soft precedent for RLS split by actor-role, tenant-scoped — and this design deliberately
mirrors it rather than inventing a new pattern.

---

## 3. Check-order / precedence (the part that's a real product decision, not just code)

**⚠️ HISTORICAL — point 2 below was overridden 2026-12-10, see this file's status banner at the
top.** The owner picked the opposite of this section's recommendation. Kept as-written for the
record of what shipped 2026-12-06 through 2026-12-10, not as current behavior.

Implemented today in `src/engine/permissions.js`'s new `canSeePanel(panel, {roleId, userId,
roles, overrides, globalList})` (§4) exactly in this order:

1. **Systemwide kill switch** (`isPanelGloballyEnabled`) — always wins, no bypass. Unchanged from
   today; a panel killed for literally everyone (including admin/owner) stays killed.
2. **An explicit DENY override wins even over a level-1 role's unconditional bypass.**
   **This is the one real judgment call in this whole design**, flagged explicitly for the
   owner: today, `hasPermission`/`isPanelEnabledForRole` both give admin/owner an unconditional
   bypass (`role.level <= 1`). Ask #1's own framing — "restrict any panel for any specific
   person he chooses" — only means something if it can reach someone who'd otherwise bypass
   every other check, which in practice means an outside operator who was (for whatever reason)
   provisioned at a high role level, or simply the owner wanting a belt-and-suspenders way to
   lock one specific login out of one specific panel regardless of what role changes later.
   Recorded here rather than assumed silently.
3. **An explicit ALLOW override grants the panel even if the role's perm key or `disabledPanels`
   would otherwise hide it.** This is what makes ask #2's real gap (role-level grant BEYOND the
   template) possible at all — `disabledPanels` can't do this today (see §1).
4. **No matching override** → falls through to exactly today's logic
   (`(!panel.perm || hasPermission(...)) && isPanelEnabledForRole(...)`), unchanged.

**Specificity:** a user-scoped row always outranks a role-scoped row for the same panel
(`resolvePanelOverride`, §4) — ask #1 has to be able to override whatever ask #2's role-level
grant/deny says for that same person, never average or merge the two.

---

## 4. What's actually built in this PR (safe, no schema, zero behavior change today)

`src/engine/permissions.js` — new, additive, nothing existing touched or renamed:

- `PANEL_OVERRIDE_MODES` — `['allow','deny']`.
- `resolvePanelOverride(overrides, {panelId, roleId, userId})` — pure function, picks the single
  most-specific applicable override row (or `null`). Takes a plain array shaped exactly like the
  proposed table's rows (§2), so wiring real Supabase rows in later is a *load*, not a rewrite.
- `canSeePanel(panel, {roleId, userId, roles, overrides, globalList})` — the composed seam (§3).
  **Verified to reproduce today's live formula exactly when `overrides` is omitted/empty** — see
  the "parity" tests in `src/__tests__/dispatch-panel-access-overrides-2026-12-05.test.js`, which
  run it against every real panel in `PANEL_BY_ID` for both a role with a real `disabledPanels`
  list (`gm`) and a level-1 role (`owner`) and assert byte-for-byte agreement with
  `App.js`'s real inline formula. This is what makes it safe to merge: it changes nothing live,
  because **nothing calls it yet**.

**Deliberately NOT done in this PR:** `canSeePanel` is NOT wired into `shell.js`'s nav/search
rendering or `App.js`'s modal-gating call sites (the five places that currently inline
`(!p.perm || perm(p.perm)) && panelOk(p.id)`). Rewiring those is a **live, visible-behavior
change** — exactly the kind of change that should ship as its own flagged PR once (a) the schema
in §2 is approved and migrated, and (b) `App.js` is loading real `panel_access_overrides` rows to
feed it. Wiring the seam in today, before either of those exists, would be pure risk for zero
value (there's nothing for it to resolve).

`src/views/admin.js` — a flag-gated, Supabase-free **preview**, not a shipped feature:

- `PANEL_OVERRIDES_UI_ENABLED = false` (module constant). Every new UI path below is gated behind
  it; with it `false` (today's state), the Users tab is byte-for-byte what it was before this PR.
- `UserPanelAccessPreviewModal` — per-user panel list (same grouping `RolesTab`'s existing panel
  toggles use, now hoisted to module scope as `TOGGLABLE_PANELS`/`panelGroupIdOf`/
  `panelGroupLabelOf` so `RolesTab` and this preview share one definition instead of two). Click a
  panel to cycle Inherit → Deny → Allow → Inherit. **Local component state only — no Supabase
  read or write, anywhere.** The Save button is permanently `disabled`, with a tooltip and a
  footer line naming this file as the reason. This exists purely so the owner can review the
  planned admin-UI shape before approving the schema in §2 — flipping the flag to `true` today
  would ship a UI that can never actually persist anything, which is exactly what this dispatch's
  own instructions said not to do.
- A `🧩 Panel Access` button per user row in `UsersTab`, opening the preview — also dead behind
  the same flag, so it renders nothing extra while the flag is `false`.

---

## 5. The wiring — DONE (2026-12-06), what shipped vs. what's deliberately deferred

1. ✅ **SQL run.** `supabase/schema-panel-access-overrides-2026-12-06.sql`, owner-approved and run
   live 2026-12-06; the file itself landed in the repo via PR #2189 (run-then-commit, see the
   status line above).
2. ✅ **`src/lib/supabase.js`** gained `loadPanelAccessOverrides(sb, {userId, roleIds})` /
   `savePanelAccessOverride(sb, row)` / `deletePanelAccessOverride(sb, id)`. Same error-handling/
   return shape as `loadPanelOwnerGrants`/`grantPanelOwnership`/`revokePanelOwnership` (never
   throws; a load failure returns `[]` with a `console.warn`, a write failure returns
   `{error: message}`) — one deliberate addition beyond that shape: `savePanelAccessOverride`
   upserts (on the table's own `(scope_type,scope_id,panel_id)` unique index) and returns the
   saved row (`{error, row}`), because the real per-user editor (step 4) needs a just-saved row's
   id on hand for a later delete, without a second round trip. These take `sb` as an explicit
   first parameter (unlike their three siblings, which close over this module's own `supabase`
   singleton) — a style choice matching `engine/permissions.js`'s own sb-first sibling functions
   (`syncOrgRolesFromSupabase`/`syncGloballyDisabledPanelsFromSupabase`), not a different
   dependency; both call sites already import `supabase` from this module and pass it straight
   through.
3. ✅ **The real wiring.** `App.js` loads the active override set once (same `supabase.auth.getUser()`
   callback that already resolves `userId` and the signed-in user's role, right after that role is
   known — not the mount-time Supabase-sync effect, which doesn't have `userId` yet) into new state
   `panelAccessOverrides`, and composes `seesPanel(panel) = canSeePanel(panel, {roleId:
   effectiveRole, userId, roles: orgRoles, overrides: panelAccessOverrides, globalList:
   globalDisabledPanels})` — the one function every panel-visibility call site now routes through.
   `roleIds` is fetched as *every* role id (`getOrgRoles().map(r=>r.id)`), not just the signed-in
   user's own role, so "View as role" preview also previews that role's overrides without a second
   fetch on every switch.

   **The part that needed real care, done:** `panel-registry.js`'s `panelsForSection`/
   `testKitchenPanels` (and `canOpen`, unused by any real call site but updated for consistency)
   used to take a bare perm-KEY predicate (`can(p.perm)`) and pre-filter on it BEFORE a panel ever
   reached `shell.js`'s render loop — `disabledPanels` and the global kill switch were deliberately
   left to a SEPARATE trailing `panelOk()` check at every call site. That shape is exactly what
   would have silently defeated an ALLOW override for anything reached through the sidebar/search
   index: the panel would already be missing from `panelsForSection`'s own returned array before
   any later check got a chance to resurrect it. All three functions now take the FULL
   override-aware predicate (`sees(panel)`, not `can(permKey)`) and there is no longer a separate
   trailing `panelOk`/`can(p.perm)` check anywhere downstream of them — every one of shell.js's 7
   real call sites (`navP`, `navPBeta`, `renderSection`→`panelsForSection`,
   `renderTestKitchen`→`testKitchenPanels`, the nav-search index's 3 internal loops, and both
   `OPTIONAL_PANELS` filters) was found by reading every usage of `panelOk`/`panelEnabled`/
   `panelsForSection`/`testKitchenPanels` in `App.js`+`shell.js` before writing anything, mapped as
   **3 composed-inline sites** (the two `OPTIONAL_PANELS.filter(...)` occurrences at shell.js's
   Deep-Dive block, plus the nav-search index's own `OPTIONAL_PANELS` loop, which recomputed the
   same composition by hand) and **4 pre-filtered-plus-trailing-check sites** (`navP`, `navPBeta`,
   and the nav-search index's two `panelsForSection`/`testKitchenPanels` loops) — all 7 converted.
   `sees` falls back to exactly the pre-existing `(!p.perm||can(p.perm))&&panelOk(p.id)` formula
   when `seesPanel` is omitted, so `AppSidebar` stays safe to render/test without the new prop
   (confirmed: `shell-nav-snapshot.test.js`, which never passes it, is unchanged and still green).
4. ✅ **`admin.js`**: `PANEL_OVERRIDES_UI_ENABLED` flipped to `true`. The per-user modal (renamed
   `UserPanelAccessModal`, dropping "Preview") now loads a user's real override rows on open
   (`loadPanelAccessOverrides`) against a real `baseline`, tracks only the deltas in `pending`, and
   Save applies just those deltas via `savePanelAccessOverride`/`deletePanelAccessOverride`, then
   re-loads the real post-save state rather than reconstructing it locally. Same Inherit → Deny →
   Allow → Inherit cycling UI and panel grouping (`TOGGLABLE_PANELS`/`panelGroupIdOf`/
   `panelGroupLabelOf`) as the 2026-12-05 preview — only the load/save plumbing changed.
   **Deliberately NOT done, left for a later pass (trivial to add on top of what's here, not
   attempted this dispatch to keep blast radius bounded):** the role-scoped editor inside
   `RolesTab` (an "allow beyond template" list next to the existing `disabledPanels` list) that
   §5 step 4 originally also called for. Nothing new is needed to build it — `resolvePanelOverride`/
   `canSeePanel`/`loadPanelAccessOverrides`/`savePanelAccessOverride` already handle
   `scope_type:'role'` rows identically to `'user'` ones; it's UI wiring only, the same shape as
   `UserPanelAccessModal` but keyed by role id instead of user id.
   **Worth a second look, not a bug:** the RLS write policy (§2) allows
   `admin,owner,vp,do,om,area_supervisor` to write a `panel_access_overrides` row, but `gm` also
   holds `users.manage.lower` (the permission that unlocks opening `AdminPanel`/`UsersTab` at all)
   — so a GM who opens Admin sees the 🧩 Panel Access button and can click through the cycling UI,
   but any Save attempt fails via RLS (surfaced as the modal's `saveError` text, not a crash). This
   matches the existing "UI-layer gate, RLS is the real boundary" relationship every other
   permission key in this file already has (see `payroll.view`'s own comment in `permissions.js`)
   — not a new gap this dispatch introduced — but it was not additionally gated client-side, so a
   GM gets a failed-save message instead of never seeing the button. Flagged rather than silently
   left unmentioned.
5. ✅ **Proof, not just reproduction of the 2026-12-05 parity tests** — those only exercise
   `canSeePanel` in isolation and would stay green even if this wiring were reverted. New file
   `src/__tests__/dispatch-panel-access-overrides-wiring-2026-12-06.test.js` (11 tests) calls
   `panelsForSection`/`testKitchenPanels` directly and renders the real `AppSidebar` (react-dom/
   server, same technique `shell-nav-snapshot.test.js` uses) with a real `seesPanel` prop, and
   checks the rendered text — confirmed these tests actually catch a reverted wiring (temporarily
   reverting `renderSection`'s call site back to the old bare `can` predicate failed 2 of the 11
   before the revert was undone).

---

## 6. The specific decision this is asking the owner for

**✅ RESOLVED 2026-12-10 — see this file's status banner at the top and
`memory/finding-panel-override-admin-bypass-decision-2026-12-10.md`.** Point 1 below was answered
NO (the owner picked the opposite of this dispatch's recommendation); point 2 remains genuinely
open (not addressed by this dispatch, since it's about the RLS write policy's own precision, not
the app-layer precedence question).

**Not** "what do you think of this" — a concrete yes/no plus one open sub-question:

1. **Approve (or reject/amend) the `panel_access_overrides` schema in §2**, including the
   precedence in §3 — specifically: *should an explicit per-user DENY override be able to lock out
   even an admin/owner-level login (point 3.2)?* This dispatch's recommendation is yes, since
   that's the only reading of "restrict any panel for any specific person he chooses" that
   actually does what was asked — but it's a real behavior choice, not an implementation detail,
   and is called out rather than assumed.
2. **Sub-question for whoever runs the migration** (§2's RLS note): should the write policy port
   `canManageRole`'s ladder-distance check into SQL now (more correct, more work), or ship the
   coarser "actor holds one of these role ids" check first and tighten later (faster, temporarily
   looser than the client-side `RolesTab` check it's supposed to mirror)? Flagged, not decided.

Once (1) is approved, the follow-up build in §5 is mechanical — every primitive it needs
(`resolvePanelOverride`, `canSeePanel`, the admin-UI shape) already exists and is already tested
in this PR.

---

## 7. Second consumer: the minimal single-purpose shell (v5.933, 2026-12-06)

`seesPanel`/`canSeePanel` now have a second real consumer beyond the sidebar/search nav §5
describes — a brand-new top-level render decision, not another panel-visibility checkbox.

**The gap this closes:** before this, EVERY signed-in user — however restricted via
`panel_access_overrides` — rendered inside the full `AppSidebar`+`AppTopbar` shell, just with
most of it hidden/disabled by `seesPanel` itself. For someone restricted all the way down to one
panel (the Time Off system's own "Time Off only" invite option, a parallel same-night dispatch —
`memory/project-time-off-system.md`'s §B "Add User Manually" — ships the UI for picking this, but
the restriction itself ships here, in this override mechanism, once real DENY rows exist for a
user), that shell is confusing: location pills, date range, SAGE, search, Pre-Brief, an almost
entirely empty sidebar — all surrounding a single reachable panel.

**What was built:** `panel-registry.js`'s new `isRestrictedToTimeOffOnly(sees)` — a pure predicate
over the SAME full-panel `sees` shape `panelsForSection`/`testKitchenPanels`/`canOpen` already
take (§5's `canSeePanel`-composed `seesPanel`, not a bare perm-key check) — true only when every
single panel in `PANELS` (every `kind`, not just the nav-rendered subset) is hidden except
`time-off`. `App.js` computes `timeOffOnlyRestricted = isRestrictedToTimeOffOnly(seesPanel)` right
next to `seesPanel` itself, and a new early-return branch (checked after every hook, same
hook-safety shape as the existing `?quickupload=1` branch) renders a new, small top-level
component — `src/app/shell-minimal.js`'s `MinimalTimeOffShell` — wrapping `TimeOffPanel` directly,
instead of the real `AppSidebar`/`AppTopbar`. No `RoutePanelShell` wrapper either: there is nothing
to go "back" to for a single-purpose user, so Time Off's own internal tabs (My Time Off / Team
Calendar / Approvals / Admin) are the whole navigation surface, same as the real shell's sidebar
would otherwise be.

**Why checking EVERY panel (not just `kind:'nav'`) is the actual design point, not over-caution:**
several registry panels carry `perm:null` (`about`, `workflow`, `troubleshoot`, `sage`, `kb`,
`task-queue`, `quick-capture`, `email-digests`, `report`, `forms-library`, `forms-print`,
`role-explainer`) and are never gated by a role template alone — a plain role-level narrowing
(no override rows at all) never isolates anyone down to exactly one panel, which is exactly why
`isRestrictedToTimeOffOnly` is false for every one of `DEFAULT_ROLES`' real templates today
(zero live override rows, confirmed by test against the real `canSeePanel`/`PANELS`, not a
synthetic stand-in for either) and only flips true once a real, deliberately narrow override row
set denies every one of those too.

**Mockup fidelity, owner-confirmed mid-dispatch:** the icon tile is a small rounded-square
(~11px radius) with a white calendar glyph (same SVG path as the mockup's own `project/
Main.dc.html`) and the wordmark is bold ALL CAPS "TIME OFF" — both confirmed directly by the
owner ("let's go with this icon too, i like it" / "even the all caps"). The tile's fill/glyph
colors are real theme tokens (`var(--text)`/`var(--bg)`) rather than the mockup's literal
`#0a0a0a`/`#fff` pair — deliberately so the tile inverts correctly in dark mode (near-white tile,
dark glyph) instead of a hardcoded black square vanishing against a dark page.

**Avatar → Profile screen hook, not yet a real destination:** a second, parallel, still-in-flight
dispatch (same night) is building a dedicated Profile/Settings screen inside
`src/views/time-off.js` (routing-chain card, notification toggles, account/email, sign-out),
meant to open from this exact avatar circle. That screen isn't on `main` yet, so
`MinimalAvatarMenu` takes an `onOpenProfile` callback instead of hardcoding a destination —
`App.js` passes none today, and the component falls back to a small local Sign-Out-only dropdown
(reusing the real `SignOutBtn`, `src/components/AuthGate.js`) in the meantime. **Wiring the real
screen in, once both PRs are merged, is a one-prop change at the `App.js` call site** — pass a
callback that opens that screen in place of the omitted prop; nothing else in `shell-minimal.js`
needs to change.

**Reused, not reinvented:** `NotificationBell` (`src/app/shell.js`) is passed straight through
with the real `perm` function — its own existing `perm('analytics.store')` gate decides for
itself whether it has anything to show this user (today, nothing — hides itself, same as it
would for any role without that permission). `SignOutBtn` (`src/components/AuthGate.js`) backs
the fallback menu's Sign Out action. Neither notification logic nor sign-out was reimplemented.

**Explicitly untouched:** the Time Off panel's own `time_off_admins` authority tier (a
Time-Off-internal concern, separate from Meridian's app-wide RBAC — see
`memory/project-time-off-system.md`) is unaffected by which top-level chrome wraps the panel —
`isRestrictedToTimeOffOnly` only decides the SHELL, never anything `TimeOffPanel` shows
internally.

**Verification:** `src/__tests__/dispatch-minimal-timeoff-shell-2026-12-06.test.js` (23 tests) —
the predicate's pure behavior (synthetic `sees` fixtures covering every panel `kind`), and the
one non-negotiable property: `isRestrictedToTimeOffOnly` is false for every real `DEFAULT_ROLES`
template today, against the real `canSeePanel`/`PANELS`, with overrides empty/undefined (today's
real state) — so this whole branch is provably dead code until a real restriction row exists, not
just dead by inspection. Also a real `ReactDOMServer` render of `MinimalTimeOffShell` (header
text present, no `AppTopbar`-only control leaks in, `NotificationBell`'s gate still applies, the
`onOpenProfile` hook actually changes the avatar button's behavior/title). Live-verified two ways
outside the test suite: a throwaway, never-committed Vite-served harness
(`src/app/shell-minimal.js` mounted directly with synthetic Time-Off-shaped content) screenshotted
at desktop/mobile widths in light+dark mode; and a stash-and-restore pass (`git stash push` on
just the two tracked files this dispatch touched) screenshotted the REAL, unrestricted app shell
on the real dev server before and after the change — pixel-identical, confirming the "every
existing user's render is unchanged today" property live, not just in a unit test. Harness files
deleted before push; `git status` confirmed clean.

## 8. Third consumer: Time Off's "App access" toggle (2026-12-06, follow-on dispatch)

`AddUserManuallyModal` (`src/views/time-off.js`, Time Off > Users & Balances > "+ Add User
Manually") shipped earlier the same day with a real, interactive "Time Off only" toggle that was
intentionally inert — its own inline note said so. This dispatch is what actually wires it to the
mechanism above, and is the first real caller of `savePanelAccessOverride` outside `admin.js`'s own
editor.

**The exact mechanism:** selecting "Time Off only"
1. Forces the form's Role field to `manager` (`DEFAULT_ROLES`' lowest non-system/non-owner level)
   regardless of whatever was picked before the toggle flipped — narrows what the ROLE TEMPLATE
   grants, same as it would for any `manager`-role account.
2. Once the invite send resolves to a real `profiles.id` (the same best-effort lookup-by-email this
   form already did), writes one `savePanelAccessOverride(supabase, {scope_type:'user', scope_id:
   <id>, panel_id:'time-off', mode:'allow', note:'Added via Time Off > Users & Balances, Time Off
   only'})` — a belt-and-suspenders guarantee they see Time Off even if `manager`'s template
   somehow didn't already include it.

**The honest limitation (this is the load-bearing part, not a footnote):** this is NOT a hard
technical lockdown of every other panel. §1's own finding stands — the override table is per-PANEL
allow/deny, not a "lock to exactly one panel" switch. Writing a DENY row for every one of the other
~94 panels in `panel-registry.js`'s `PANELS` array would be impractical to maintain and wouldn't
automatically cover a panel added later. So "Time Off only" here means "lowest-privilege role +
guaranteed Time Off access," never "this person technically cannot reach anything else." The
toggle's own inline note says this plainly, and `AddUserManuallyModal`'s header comment spells out
the same limitation for the next engineer who touches it. A real per-panel lockdown for a specific
person still goes through Admin > Users' own 🧩 Panel Access editor (§5 step 4), one DENY at a
time, same as it always has.

**Not done, and not this dispatch's scope:** the role-scoped editor inside `RolesTab` (§5 step 4's
own "deliberately NOT done" item) is still open — nothing about this dispatch depends on it or
changes its status.
