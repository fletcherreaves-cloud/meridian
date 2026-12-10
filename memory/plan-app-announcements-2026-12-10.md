# Admin-authored bulletin announcements (2026-12-10)

## Why

Owner, prompted by a real LifeLenz outage: *"I will need a way to send out mass communication
via a splash screen or popup for future use for when similar things happen and i discover them
so i can let the users know it in progress of being updated or fixed. Kind of like a bulletin
alert or form."* Reference point he gave: LifeLenz's own MFA notice bar — a dismissible bar,
pinned top, with a close button.

This was queued, not built, on 2026-11-01 (`memory/project-backlog.md`, "Queued 2026-11-01 —
admin-authored mass-communication banner/alert"). Built here.

## What exists today vs. what this adds

Confirmed by grep before writing anything: this app has **grown to 5 banner-ish components**
since the 2026-11-01 backlog note counted 3 (`DataPolicyBanner`, `SessionBanner`,
`DataErrorBanner`) — `ViewAsBanner` and `UpdateAvailableBanner` shipped 2026-12-08, after that
note was written. The shared-visual-pattern family this new banner joins is specifically the
three that live in `src/app/shell.js`'s `AppTopbar` and render as a thin full-width mono-font row:
`DataErrorBanner`, `ViewAsBanner`, `UpdateAvailableBanner`. `DataPolicyBanner` (`App.js`, fixed
bottom overlay) and `SessionBanner` (`features/session.js`) are a different visual family and
were not the match target. Every one of the five is still client-side and hardcoded — fixed copy,
triggered by local state, dismissed via `localStorage`. None was admin-authored or server-driven.
This dispatch adds that mechanism, matching the `AppTopbar` family's exact look.

## Storage: a new table, not `org_config`

The 2026-11-01 backlog note proposed a shared `org_config` key (`'system_announcement'`) instead
of a new table — "no new table needed." **Deliberately not followed.** This dispatch's own brief
asks for:
1. Per-user dismissal keyed by an individual announcement **id**.
2. More than one announcement live at once (e.g. a critical outage notice alongside a routine
   heads-up), each independently editable/deactivatable.

A single `org_config` JSON blob can only ever hold one "current" announcement and has no natural
per-row id for a client's dismissal-tracking to key off without inventing one anyway. A real
table — one row per announcement, `uuid` primary key — is the direct fit for both requirements and
costs nothing extra: same `tenant_id` + RLS shape every other table in this file already uses.

## Table: `public.app_announcements`

`supabase/schema-app-announcements-2026-12-10.sql`. Columns beyond `id`/`tenant_id`:

| column | meaning |
|---|---|
| `message` | plain text, required |
| `severity` | `'info' \| 'warn' \| 'critical'`, check constraint |
| `target_roles` | `text[]`, NULL = every role. Same "NULL = broadcast" convention `schema-app-notifications.sql`'s `target_roles` already established for push targeting — reused here for read-time scope instead of push delivery, but the same meaning. |
| `target_locs` | `text[]`, NULL = every store. Matched against the viewer's `accessible_locs` client-side, unpadLoc-normalized (see "the loc trap" below). |
| `active` | admin's own on/off switch, independent of the expiry window — the fast "I fixed it, never mind" path. |
| `starts_at` / `expires_at` | optional pre-scheduled window; `expires_at` NULL = no expiry. |
| `created_by` / `created_by_email` | denormalized, same precedent as `runtime_error_reports.last_user_id`/`last_user_email` (client-error-reports dispatch) — the admin list shows who authored each row with zero extra joins. |

RLS (two policies, matching `equipment_catalog_settings`'s exact shape):
- `"app_announcements: tenant read"` — `for select to authenticated using (tenant_id = ...)`.
  **Everyone reads every row** for their tenant; active/expiry/scope filtering is entirely
  client-side (the admin list needs to see inactive/expired rows too, so RLS can't pre-filter on
  `active`).
- `"app_announcements: admin write"` — `for all to authenticated using (get_my_role() in
  ('admin','owner')) with check (tenant_id = ...)`. Only admin/owner can create, edit, deactivate
  or delete.

No `dismissed_by`/per-user table. Dismissal is purely client-side (see below) — a deliberate
choice: the task's own spec is "a dismissed banner doesn't reappear for that person until a NEW
banner is created," which a fresh-uuid-per-announcement + localStorage-by-id already satisfies
with zero server round-trip and zero extra table.

## Client: `src/lib/announcements.js`

- `filterVisibleAnnouncements(announcements, {role, accessibleLocs, dismissedIds, now})` — the
  **one** place "is this announcement in scope and still live for this viewer, right now" is
  decided. Checks, in order: `active`, the `starts_at`/`expires_at` window, role scope, loc scope,
  then dismissal-by-id. Pure, no React, no network — directly unit-testable.
- **The loc trap**: CLAUDE.md's own standing warning ("Any code reading `qsr_daily_activity` (or
  similar raw tables) rows directly must normalize `loc`...") is about DB rows, not this table —
  `target_locs` is written and read as the UI's own short loc id (`LocationSelector`'s
  `locationSelectorLocs()` output, same as `ALL_LOCS`/`STORE_NAMES` keys). The real mismatch risk
  here is different: comparing it against `accessibleLocs` from `profiles.accessible_locs`, which
  could in principle carry either form. `filterVisibleAnnouncements` runs `unpadLoc()`
  (`src/constants.js`) on **both** sides of the comparison before matching, so either form on
  either side still matches correctly — cheap insurance, not a known live bug.
- `useActiveAnnouncements({role, accessibleLocs})` — loads on mount, re-polls every ~10 min and on
  `visibilitychange` (tab regains focus), same cadence/shape `src/lib/update-check.js`'s
  `useUpdateAvailable()` already established for the sibling `UpdateAvailableBanner`. Returns the
  already-filtered, already-scoped list plus a `dismiss(id)` callback.
- Dismissal storage: one `localStorage` key (`mf_announcements_dismissed_v1`) holding a flat JSON
  array of dismissed ids — not one key per id. Simpler to read/prune, and still satisfies "keyed
  by announcement id": a brand-new announcement has a brand-new id that was never in the array,
  so it always reaches everyone regardless of what was dismissed before. Every accessor is wrapped
  in try/catch (private window / blocked storage degrades to "nothing remembered," never throws).

## Client: `src/lib/supabase.js`

`loadActiveAnnouncements()` (active=true, for the banner), `loadAllAnnouncements()` (every row,
for the admin list), `saveAnnouncement()` (upsert; stamps `created_by`/`created_by_email` from
`getCachedUser()` on insert only, never trusted from the caller), `setAnnouncementActive()` (fast
on/off toggle), `deleteAnnouncement()` (permanent — no soft-delete column, since Deactivate
already covers "stop showing this" and dismissal history is client-side only).

## Client: `src/app/shell.js` — `AnnouncementBanner`

Rendered inside `AppTopbar`'s existing banner `Fragment`, between `DataErrorBanner` and
`UpdateAvailableBanner`. Visually identical shape to its three siblings (`display:flex`,
`padding:'5px 12px'`, `fontFamily:'var(--mono)'`, `rgba(color,.14)` background +
`.5px solid rgba(color,.45)` border-bottom, `✕` dismiss button) — the only thing that varies is
the tone, picked from the admin's own severity choice:

| severity | tone (reused from existing banners) |
|---|---|
| `critical` | red, `DataErrorBanner`'s palette |
| `warn` | amber, `ViewAsBanner`'s palette |
| `info` | blue, `UpdateAvailableBanner`'s palette |

Several announcements render as several stacked rows (newest first) — intentional: a critical
outage notice and a routine heads-up can both be live without one hiding the other.

`accessibleLocs` is threaded from `App.js`'s existing state (`AppTopbar` previously received
`userRole` but not `accessibleLocs`) so the banner's loc-scope filter has real data to check
against; no other prop plumbing changed.

## Admin UI: `src/views/admin.js` — `AnnouncementsTab`

A new tab inside the existing `AdminPanel` modal (`ModalShell`, already in place — no new
close-button pattern needed), alongside Users/Roles & Permissions/Roles & Assignments/Projections
& Targets Owners. Gated on `fullAccess` (the same `users.manage.all`-tier gate as the Users tab) —
deliberately **not** opened to a lower-access `users.manage.lower` holder (e.g. a DO), since a
systemwide broadcast tool is a different trust tier than scoped role/permission management.

Form: message textarea, severity `SegmentedPills` (reusing the same component/shape the Invite
wizard's Account-Access step already uses), role-scope toggle-pills over `DEFAULT_ROLES` (blank =
everyone), store scope via the existing `LocationSelector` (`multi:true`, same component/shape the
Invite wizard's Step 3 already uses — note its `value` is the `{level,ids}` shape, converted to a
plain loc array via `locationSelectorLocs()` only at save time, not stored in form state as a
plain array), optional expiry date. List below shows every announcement (not just active ones, so
a deactivated/expired one stays editable) with a status pill (Live/Inactive/Expired), severity
pill, scope summary, author + date, and Edit/Deactivate-Reactivate/Delete actions.

## Deliberately not built in v1

- **No push/email delivery.** This is a passive, poll-and-render banner, same tier as
  `UpdateAvailableBanner` — not wired into the existing `app_notifications`
  push/email pipeline (`scripts/lib/webpush-notify.mjs`/`resend-notify.mjs`). If a future pass
  wants "also push this to phones," that pipeline already exists and could be a producer call
  from `saveAnnouncement()`'s call site — not built here since the task's own brief scoped this to
  "a dismissible bar," not a push channel, and conflating the two tables would blur
  `app_notifications`' very different per-event/resolve-key shape with this one's
  always-current-state shape.
- **No `panel-registry.js` entry.** This is a tab inside an existing modal (`AdminPanel`), not a
  standalone panel — none of the Users/Roles & Permissions/Roles & Assignments/Owners tabs it sits
  alongside have one either. Same precedent, not a gap.
- **No scheduled/recurring announcements, no templates, no rich text.** Plain text + severity +
  optional scope + optional expiry, exactly what the task asked for — "nothing fancier."

## Verification

- `npm run build` — clean. Eager payload: 790.64 KB → 793.34 KB gzip (budget 850 KB, +2.70 KB).
- `npx vitest run` — full suite passing (see PR for the exact count).
- Schema run live via the Supabase Management API (`/v1/projects/{ref}/database/query`,
  `SUPABASE_ACCESS_TOKEN`), then read back directly (not assumed): the table, its columns, both
  RLS policies, and a real insert/select/delete round-trip — see the PR description for the exact
  commands and output.
