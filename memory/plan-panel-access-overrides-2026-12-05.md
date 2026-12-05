# Plan: reconciled panel-access overrides (per-user + per-role-beyond-ladder)

**Status: DESIGN COMPLETE, PARTIALLY BUILT.** The real schema (§2) is **NOT created** — that is
schema/DDL, Tier C per CLAUDE.md's sweep policy, never applied unattended. What's actually live
in this dispatch's PR: a composed, non-schema check-order seam in `permissions.js` (§4, fully
tested) and a flag-gated, Supabase-free admin-UI preview in `admin.js` (§5). See §6 for the exact
decision this is asking the owner to make.

**Written by:** Priya (Entremétier), first dispatch on this project, 2026-12-05.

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

## 5. What a future follow-up PR does, once the owner approves §2's schema

1. Run the SQL in §2 (owner/Tier-C action, not an agent's to run unattended).
2. Add `loadPanelAccessOverrides(sb, {userId, roleIds})` / `savePanelAccessOverride(sb, row)` /
   `deletePanelAccessOverride(sb, id)` to `src/lib/supabase.js`, mirroring
   `loadPanelOwnerGrants`/`grantPanelOwnership`/`revokePanelOwnership`'s existing shape exactly.
3. `App.js` loads the active override set once (same place `orgRoles`/`globalDisabledPanels` are
   already loaded) and passes it down; `panelEnabled`/`perm`'s five call sites in `shell.js`/
   `App.js` are replaced with calls to `canSeePanel` (already written and tested in this PR) —
   this is the Tier B, behavior-visible half, and should ship as its own PR with its own changelog
   entry, not folded into the schema migration PR.
4. Flip `PANEL_OVERRIDES_UI_ENABLED = true` and replace `UserPanelAccessPreviewModal`'s local
   `useState` with real load-on-open / save-via-the-new-supabase.js-functions, and enable the
   disabled Save button. Add the equivalent role-scoped editor inside `RolesTab` (an "allow beyond
   template" list, sitting next to the existing `disabledPanels` list) using the same
   `resolvePanelOverride`/`canSeePanel` primitives — no new JS logic needed, only new UI wiring.

---

## 6. The specific decision this is asking the owner for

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
