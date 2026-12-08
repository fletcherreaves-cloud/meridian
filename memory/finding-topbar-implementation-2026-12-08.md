---
name: finding-topbar-implementation-2026-12-08
description: Implementation record for Rowan's topbar/status-strip audit (owner-approved live, "all of rowan's plan is approved") -- all 9 items shipped. Judgment calls made beyond the two the pitch itself had already resolved (SAGE's exact perm key, the new Developer Strip's tile set/thresholds, which abbreviations got search aliases), and one real access-change call-out for the owner to see explicitly.
metadata:
  type: finding
---

# Topbar audit implementation (2026-12-08)

Branch: `claude/topbar-audit-implementation-2026-12-08`. The original committed pitch report
(`memory/pitch-topbar-audit-2026-12-08.md`) was not present in this worktree's `memory/` at branch
time -- it lives on a separate, not-yet-merged agent worktree's branch history. Built from the
dispatch's own complete summary of that report instead, per its own fallback instruction.

## What shipped, item by item

1. **SAGE gating.** New permission key `analytics.sageBeta` (`src/engine/permissions.js`'s
   `PERMISSION_GROUPS`), admin/owner only -- `true` falls out of `ADMIN_PERMS`/`OWNER_PERMS`'s
   existing `Object.fromEntries(ALL_PERMISSION_KEYS)`/spread construction automatically; `false`
   added explicitly to the 5 literal templates that needed it (`SUPERVISOR_PERMS`,
   `MANAGER_PERMS`, `VP_PERMS`, `GM_PERMS`, `SM_AM_DM_PERMS` -- `OM_PERMS`/`DO_PERMS`/
   `OFFICE_STAFF_PERMS` inherit `false` via their own spreads). `panel-registry.js`'s `'sage'`
   entry: `perm:null` -> `perm:'analytics.sageBeta'`. AppTopbar's dedicated button and both
   App.js `onOpenModal('sage')` handlers (the main sidebar router and AppTopbar's own smaller one)
   now gate on `seesPanel(PANEL_BY_ID['sage'])` -- the full override-aware composed check, not a
   bare `perm()` call, so the systemwide kill switch and any future `panel_access_overrides` row
   apply to this button too, consistent with how the sidebar nav entry has always resolved
   visibility.

   *Judgment call:* the key name itself. The pitch said "e.g. `analytics.sageBeta`" -- used that
   exact name rather than inventing an alternative, since it already signals "this is an
   access-control trim on a shipped tool, not a feature flag for something unfinished," which
   matches the actual change (SAGE itself is unchanged; only who can open it changed).

2. **Quick-Capture — kill-switch wiring, resolved to the kill-switch option per the pitch.**
   Confirmed first (measured, not assumed) that Panel Manager's existing "Core panels" section
   (`App.js`'s `PanelManagerPanel`, the `coreRow` helper) already generically supports the
   "🔒 Everyone" systemwide kill switch for *every* `kind:'nav'` panel, 'quick-capture' and 'sage'
   included -- that mechanism was never missing. The real gap was narrower than "no way to turn it
   on/off": AppTopbar's own dedicated "‼ Log something" button and both
   `onOpenModal('quick-capture')` handlers bypassed that kill switch entirely, so an admin
   disabling the panel in Panel Manager still left a live, working topbar button. Fixed the same
   way as SAGE's topbar button -- `seesPanel(PANEL_BY_ID['quick-capture'])` gates the button and
   both handlers. `perm` stays `null`; this is not a new restriction for any role.

3. **Pre-Brief topbar shortcut retired.** Removed the standalone button; verified by grep that
   nothing else in the repo referenced `'proj-brief'` or `showProjBriefSA` before deleting the
   registry entry, the App.js state, its `anyModalOpen` entry, both `onOpenModal` handlers, the
   render block, *and* a fourth call site the dispatch's own instructions didn't anticipate --
   `setShowProjBriefSA(false)` inside the Escape-key cleanup sweep (`App.js` ~line 5039), caught
   by `src/__tests__/src-no-undef.test.js`/`dispatch-72-a3-app-no-undef.test.js` (an
   `eslint no-undef` check over every source file) rather than by the initial grep, since a grep
   for the identifier *should* have caught it too -- it did, on the second pass, after the first
   edit left it behind. Also removed `'proj-brief'` from `rbac-tier-preset.js`'s `STORE_OUT` list
   (that file's own "transcription integrity" test asserts every listed id is a real
   panel-registry id) and the now-orphaned `PreForecastBrief` lazy binding in App.js (its only
   call site was the deleted render block; the real, load-bearing `PreForecastBrief` render is
   `ProjectionWorkflow`'s own internal one inside `src/features/projections.js`, untouched).

4. **Search consolidation + optimization.**
   - Removed the standalone "🔍 Search" topbar button. Ctrl/⌘K is the sole remaining trigger.
     **Real gap, as flagged by the pitch:** with the sidebar collapsed to its icon-only rail or
     fully hidden (hamburger-only), there is no remaining *visible* way to open search without
     knowing the keyboard shortcut -- the inline sidebar search box is also unavailable in both
     of those states (`navSearchBox` returns `null` when `navCollapsed`). Documented in code
     comments and here; not fixed, per the pitch's own instruction to note it rather than silently
     pretend there's zero loss.
   - `scoreNavMatch(query, item)` (new, exported from `shell.js`, pure): exact label/alias match
     (1000) > label prefix (900, minus the length gap) > alias prefix (850) > label substring (700,
     minus the match index) > alias substring (650) > `groupLabel` substring (400) > a
     typo-tolerant bounded-Levenshtein fallback (300 minus `distance*60`, allowed distance
     `min(2, max(1, floor(query.length/4)))`) > no match (0). `navResults` now maps every indexed
     item through this, filters `score > 0`, and sorts descending -- replacing the old bare
     `.includes()` substring filter.
   - Added a per-panel `aliases` field to `panel-registry.js` (documented in that file's own
     `FIELDS` header comment). Added exactly three, matching the pitch's own named examples:
     `dt-oepe-report`/`daypart-oepe-report` -> `['OEPE']` (already redundant with the label itself,
     which contains "OEPE" -- added anyway since the pitch named it explicitly, and it costs
     nothing), `dar-daypart` -> `['DAR']`, and `sched-hub` -> `['TPPH']` (TPPH is computed inside
     that hub's Labor Analysis tab, a `kind:'hub-tab'` panel that is never independently
     searchable -- the hub itself is the real reachable destination for that query). *Judgment
     call:* did not add further abbreviations beyond these three (e.g. FOB, EOM, CSAT) -- the
     pitch named OEPE/TPPH/DAR specifically as "whichever entries have real vendor/industry
     abbreviations," and most of this app's other acronym-ish panels already spell the acronym
     into their own label (so substring matching already finds them), making a blanket aliasing
     pass scope creep for this dispatch rather than a targeted fix.
   - Removed the hard 8-result cap entirely (not just raised) -- both the inline sidebar dropdown
     and the command-palette overlay already scroll (`maxHeight` + `overflowY:'auto'`), the full
     registry is well under 100 panels, and the new scoring already puts the best matches at the
     top of that scroll, so a broad query costs a scroll, not a frozen or truncated list.
   - Added arrow-key navigation: a shared `navSelIdx` state (reset to 0 on every query change),
     `ArrowDown`/`ArrowUp` clamp-move it, `Enter` opens `navResults[navSelIdx]` (not always
     `navResults[0]`), and the currently-selected row is highlighted the same way hover already
     was (declaratively, via the index, in both the inline dropdown and the palette).
   - Scope confirmed unchanged: panel/nav search only, nothing wired into live data content.

5. **Role-based visibility** — fully covered by items 1/2/7/8; no separate work needed, per the
   pitch's own note.

6. **Settings gear restyle.** Matches `NotificationBell`/`ProfileMenu`'s 26×26 circular toggle
   exactly (`width/height:26`, `borderRadius:'50%'`, `.5px solid var(--bdr)` border,
   `var(--surf2)` background) instead of the old generic `.btn.btn-sm` rectangle. Glyph sized
   15px — a touch larger than the bell's 12px, since '⚙' reads visually lighter than '🔔' at the
   same box size (the pitch's own stated reasoning, not re-derived).

7 & 8. **Developer Strip.** New `DeveloperStrip` component in `shell.js`, rendered in the same
   banner stack as `DataErrorBanner`/`ViewAsBanner` (visually matching: full-width thin row, mono
   font, neutral tone rather than the red/amber those two use, since this isn't an error or an
   active simulation). Gated on **both** `canViewAsRole` (the exact admin/owner idiom
   `ProfileMenu`'s own "View as role" sandbox already uses — reused, not reinvented, per the
   dispatch's own instruction) **and** a new per-device toggle (`App.js`'s `devStripOn`,
   localStorage key `mf_dev_strip_v1`, same persistence tier as `betaMode`). Toggled from a new
   ProfileMenu item ("🛠 Show/Hide Developer Strip"), itself only rendered when `canViewAsRole` is
   true.

   Starter tiles, each built from data this app already has (nothing speculative):
   - **Version** — `window.__MERIDIAN_VERSION__`, trivial.
   - **Supabase** — new `checkSupabaseConnectivity()` in `src/lib/supabase.js`, generalizing
     `management.js`'s `DevDashboard.checkSupabase` (same `fetch(url+'/rest/v1/')` technique,
     200/400/401 all mean "reachable") against the app's **real configured env vars**
     (`VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`), not that panel's own optional,
     localStorage-only "dev links" which most sessions never fill in.
   - **Data stream / Session cache** — the topbar's old "LIVE" pill and session-age chip, moved in
     **as-is**: identical render, identical `onClearSession` click action, not rebuilt.
     ⚠️ **Real access change, flagged explicitly as the pitch asked:** every signed-in role used
     to see this indicator (and could click it to self-service-clear a stale auto-saved session)
     directly in the topbar. Now only admin/owner, and only with the Strip toggled on, can see or
     use it. This was the pitch's own explicit instruction (item 7/8: "MOVED IN from the topbar as
     is"), not a decision made here — but it is worth the owner's attention since it removes a
     self-service action regular users had, not just a cosmetic relocation. If that turns out to
     be unwanted, the fix is narrow: keep the LIVE pill/session-age visible to everyone (as it was)
     and only move a *read-only* summary of it into the Strip.
   - **Last sign-in** — generalizes `loadTimeOffLastLogins()`'s **call site**, not the Edge
     Function itself (per the dispatch's own instruction). That function already re-checks the
     caller is `admin`/`owner` or in `time_off_admins` server-side, so any admin/owner who can see
     this Strip already passes it independently — no new exposure. *Judgment call:* shows the
     single **most recent sign-in across every user**, not a per-person roster. The function
     returns `{ [profileId]: isoStringOrNull }` with no name attached, and building a names
     lookup (joining against `profiles`) for a first diagnostic tile in a compact strip would have
     been real scope creep beyond "generalize the call site." Labeled "Last sign-in," never
     "active now," per the dispatch's own instruction — this app has no live-presence tracking.
   - **Startup load** — promotes `src/utils/load-trace.js`'s existing, console-only "wall clock to
     quiet" waterfall number via three new, side-effect-free accessors (`isLoadTraceEnabled`,
     `getQuietSummary`, `onQuietTrace`). The tracer itself is **unchanged** — still off unless
     `?trace=1` has been used on that browser; this is "a small lift," exactly as asked, not new
     instrumentation. *Judgment call (thresholds, as the dispatch explicitly left to this pass):*
     **green ≤5s, yellow ≤15s, red >15s**, keyed to `wall` (first request start → last request
     end). Reasoning: the original problem this tracer was built to diagnose was described as
     "the app is unusable until the Sales chip loads, sometimes 2-3 minutes" — so anything under
     5s is comfortably good, double-digit seconds is a real warning worth a look, and anything
     approaching the original multi-minute complaint is red. No real production measurement was
     available in this environment to calibrate against instead (the tracer is opt-in and this
     session never ran the live app with `?trace=1`), so these are a reasoned starting point, not
     a measured one — worth revisiting once real numbers come in from actual sessions.
   - **Manual upload** — the sidebar footer's old store/row count, relocated with an **honest
     relabel only** (per the pitch's own resolved judgment call): still reads `ds.storeIds.length`
     and `ds.laborRows.length`, unchanged; the tile is explicitly titled "Manual upload" and its
     tooltip states plainly that this is `labor_rows`, the legacy manual-upload table, never live
     cloud data. What it measures and what it shows were never touched — only the label is now
     honest about what it actually is.
   - **Explicitly not built** (per the dispatch's own instruction): error/crash rate (a separate
     dispatch is building crash reporting this same session — wire in once that lands) and any
     "active users right now" concept (not a real signal today, and "Last sign-in" above is
     deliberately NOT a proxy for it).

9. **Sidebar footer.** Kept the version number and the one "Data loaded"/"No data" dot for every
   role. Removed the store/row-count line (`ds.storeIds.length + ' stores · ' + ... + 'K rows'`)
   entirely from the footer — it now lives only in the Developer Strip's relabeled "Manual upload"
   tile, per item 8.

## Other judgment calls / cleanup made along the way

- **`analytics.sageBeta` added to `shell-nav-snapshot.test.js`'s `HIDDEN_WHEN_DENIED` map.** That
  file is the established, heavily-curated oracle for "which nav text disappears when permission X
  is denied" — adding the new key there (rather than leaving it uncovered) keeps that census
  honest for the first panel this repo has ever gated with it.
- **Swapped the one existing test that used `'sage'` as a "still-perm:null, still visible to a
  locked-down `manager`" contrast example** (`dispatch-timeoff-only-hard-lockdown-2026-12-06.test.js`)
  to use `'quick-capture'` instead, since `'sage'` stopped being perm:null in this same dispatch.
  The test's actual point (a role that lost its `time-off`-only lockdown mechanism before dispatch
  2026-12-06's fix still saw *some* perm:null panel) is unaffected — `'quick-capture'` makes the
  identical point.
- **Updated `dispatch-topbar-portrait-overflow-2026-11-10.test.js`** to anchor its two assertions
  on the SAGE button instead of the now-retired Search button — the test verifies the
  right-actions group's scroll mechanics, which are unchanged; only the anchor element moved.
- **Updated `command-palette.test.js`'s stale prose** (two comments describing "AppTopbar's
  visible search button," which no longer exists) for accuracy; the test itself already exercised
  the `mf:openPalette` event directly, not the button, so no behavioral change was needed there.
- New test file: `src/__tests__/dispatch-topbar-audit-2026-12-08.test.js`, 31 tests covering all 9
  items against the real exported `AppTopbar`/`AppSidebar` components (not hand-rolled markup
  checks), per this repo's own "would this verification still pass if reverted" standing rule.

## A version collision, mid-dispatch

`main` moved forward several times while this was being built — by the time this branch rebased
cleanly, `main` had already taken versions 5.986 through 5.989 for unrelated same-day work,
including another station's update-available banner (`UpdateAvailableBanner`, now rendered in the
same banner stack this dispatch adds the Developer Strip to — merged cleanly, both now render
together). This dispatch's own changelog entry became **5.990**, not 5.986 as first drafted.

## Verification

- Full suite: 9922 tests, all passing (two real failures caught and fixed mid-pass — a stray
  `setShowProjBriefSA` call inside App.js's Escape-key cleanup sweep that a plain grep missed on
  the first pass but `src-no-undef.test.js`/`dispatch-72-a3-app-no-undef.test.js` caught
  immediately). Re-verified again after the rebase onto `main`'s v5.989 tip.
- `npm run build`: clean, measured against the exact base commit this branch rebased onto
  (`origin/main`, no-op rebuild) vs. this branch on top of it — entry gzip 457.17 KB → 458.50 KB
  (+1.33 KB); eager-payload total 758.77 KB → 760.28 KB (+1.51 KB). Within the 850 KB budget,
  89.72 KB headroom remaining.
