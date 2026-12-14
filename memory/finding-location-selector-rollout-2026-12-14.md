# Location selector rollout — Operator tier + circle rows + Settings group manager (2026-12-14)

## The ask (owner, two messages — read the second as the controlling spec)

Message 1, looking at a screenshot of Opportunity $'s location filter on his phone (iOS's native
rendering of a `<select multiple>` as collapsible groups with checkboxes): "Add all the patches
and operator groups and any other grouping we have and this is the selector that I like and
would like implemented app wide... If you can also figure out how to incorporate custom groupings
as well... Needs to be editable and built-in and persist across all selectors... The set up for
the custom [grouping] is in settings in QSR Soft so it doesn't necessarily have to be in the
selector itself, but ability to set it up would be nice."

Message 2 (correction, after being told message 1's screenshot was iOS's native rendering, not a
custom one): "You have the group selector out to the side. I'm actually perfectly fine with that
so that part can stay the same. Let's just make sure they both have the circle selection options
beside each store or group as that's what I like the most and make that set up persistent across
all panels as appropriate."

Read together: the "group selector out to the side" = the existing quick-add `<select>` next to
the main store list — keep it. "They both have the circle selection options beside each store OR
GROUP" = the round circle/checkbox indicator (the `checklist` variant, owner-built live 2026-12-08)
needs to cover Patch/Operator/Group tiers too, not just individual stores — rolled out as the
standard multi-select pattern "as appropriate" (judgment call on scope, not every one of the 71
real call sites).

## What already existed (verified by reading the code, not rebuilt)

- `src/components/PanelControls.js`'s `LocationSelector` `variant:'checklist'` — circle rows for
  individual stores, with a quick-add `<select>` alongside (State/Patch/Groups optgroups).
- `buildLocationHierarchy()` — State/Patch/Group tiers; **no Operator tier**.
- Custom groups: fully built CRUD (`src/engine/location-groups.js`), persistence
  (`src/lib/supabase.js`'s `loadCustomLocationGroups`/`saveCustomLocationGroups`, `org_config` key
  `custom_location_groups`), and editor modal (`src/components/LocationGroupPicker.js`) — wired
  into exactly 2 of then-71 real `LocationSelector` call sites (Store Dashboard's and Store
  Analytics' own Enterprise Overview grouping UI, via an inline pencil/trash button).
- `operatorOf()`/`operatorGroups()` (`src/constants.js`) — real, live, already-editable
  (Settings → Organization Settings → "🏢 Operators") flat `{operator: [locs]}` map. Never
  surfaced in `buildLocationHierarchy` before this task.

## What shipped

1. **Operator tier.** `buildLocationHierarchy()` now returns a 4th tier, `operators`
   (`{id,label,locs}[]`), built from `operatorOf(loc)` for every loc — independent of whether that
   loc has an `invOrgCoords` entry at all (unlike State/Patch, which require one), since
   `operatorGroups()` is its own flat map with no relation to `INV_ORG_COORDS`.
   `locationSelectorLocs()` resolves a new `level:'operator'` the same way it already resolves
   `state`/`patch`/`group`.

2. **Circle rows for Patch/Operator/Group, not just Store.** The `checklist` variant's `multi`
   branch now renders a labeled section of circle rows per tier (Patch, Operator, Group) above the
   per-store rows, each toggling every loc in that tier member at once (`toggleLocs`, the same
   function a store row or the quick-add already used), reflecting "fully selected" via the exact
   predicate the single-pick pills branch's own tier rows already used
   (`g.locs.every(l=>ids.includes(l))`). The quick-add `<select>` is untouched except for a new "By
   Operator" optgroup, matching State/Patch/Groups. For consistency (not strictly required by the
   ask, but cheap and closes a drift risk), the single-pick pills branch, the multi-select flat-pill
   branch, and the native multi-select dropdown's quick-add + the single-pick native dropdown also
   gained the same Operator row/optgroup their existing Patch/Group ones already had.
   New `data-kind` attribute (`'store'`/`'patch'`/`'operator'`/`'group'`) on every circle row, so a
   test (or a future reader) can tell a store row from a tier row without relying on label text —
   added because real seeded Patch/Operator data exists for every real store loc, so a test
   fixture using real locs now ALSO renders tier rows, and a bare `[role="checkbox"]` count is no
   longer "just the stores" (this broke one pre-existing test, fixed in the same commit — see
   Tests below).

3. **`useCustomLocationGroups()` hook** (`PanelControls.js`) — one `loadCustomLocationGroups()`
   load, read-only, so a converted call site doesn't need its own
   `useState`+`useEffect`+`loadCustomLocationGroups` triplet (what store-dash.js/store-analytics.js
   each had independently before this).

4. **Settings-based group manager.** New "🔧 Custom Groups" section in Organization Settings
   (`src/views/management.js`'s `CustomGroupsManager`) — list of existing groups with Edit/Delete
   per row and a "+ New Group" button that opens the same `LocationGroupPicker` modal. No new
   backend; the two inline Enterprise Overview entry points are untouched (additive, per the
   task's own instruction).

## Call-site inventory — re-measured, not guessed

Re-grepped `h(LocationSelector` across `src/views/`, `src/features/`, `src/components/` after
starting this task: **71 real call sites** (not "~58" — that count, from the dispatch, was itself
stale; a fresh `grep -rl` + a small Python classifier parsing each call's `variant`/`multi`/`mode`
settled the real number before any conversion began).

**Converted to `variant:'checklist'` — 32 sites, all genuinely `mode:'full'` (or its default) +
`multi:true`, previously on `variant:'dropdown'` (31 sites) or `variant:'pills'` (1 site,
analytics.js:6989 — the flat multi-select pill wall). Every one of these now also gets
`customGroups` via the new hook:**

| # | File | Call site (pre-edit line) |
|---|---|---|
| 1 | `src/views/graded-visits.js` | 676 |
| 2 | `src/views/skills-matrix.js` | 245 |
| 3 | `src/views/forms-panel.js` | 319 |
| 4–8 | `src/views/time-off.js` | 1788, 2274, 3043, 3506, 5189 (RosterInviteModal, AddUserManuallyModal, AdminUsersTab, AdminSyncTab, AdminReportsTab) |
| 9 | `src/views/dt-speedofservice.js` | 951 |
| 10 | `src/views/forms-reviews-panel.js` | 253 |
| 11 | `src/views/count-timing-report.js` | 291 |
| 12 | `src/views/pay-rate-history.js` | 240 |
| 13 | `src/views/squadle-checklist-panel.js` | 86 |
| 14 | `src/views/weekly-count-status-report.js` | 294 |
| 15 | `src/views/composite-indices.js` | 193 |
| 16 | `src/views/missed-count-report.js` | 241 |
| 17 | `src/views/opportunity-dollars.js` | 84 — **the panel that started this ask** |
| 18–19 | `src/views/analytics.js` | 6989 (pills), 7562 (dropdown) |
| 20 | `src/views/labor-tools.js` | 3048 |
| 21 | `src/views/labor-analysis.js` | 341 |
| 22 | `src/views/bulk-import.js` | 207 (`ImportRow`; hook hoisted to the parent `BulkImportTool`, not per-row, since `ImportRow` renders once per staged person and the hook fires its own load) |
| 23 | `src/views/trend-report.js` | 357 |
| 24 | `src/views/pricing-engine.js` | 1211 |
| 25–26 | `src/views/admin.js` | 1027 (InviteUserWizard), 1750 (AnnouncementsTab) |
| 27 | `src/views/yoy-trends.js` | 259 |
| 28 | `src/views/delivery-reconciliation-panel.js` | 393 |
| 29 | `src/views/curated-home.js` | 912 — also a real cleanup (see below) |
| 30 | `src/views/equipment-results.js` | 241 |
| 31 | `src/views/labor-allocation.js` | 301 |
| 32 | `src/views/visit-readiness.js` | 783 |

Plus **2 sites already on `variant:'checklist'` before this task** (time-off.js:3339, 7458 —
shipped 2026-12-08) that had never been given `customGroups` — added here for consistency within
the same file, not counted in the "32".

**`src/components/ReportShell.js`** — a shared wrapper, not a panel of its own. Its `variant` is
now `locationMulti ? 'checklist' : 'dropdown'`, never an unconditional swap: `checklist` only
exists inside `LocationSelector`'s `if (multi)` branch, so passing it with `multi:false` would
silently fall through to the DEFAULT flat-pill single-pick render instead of the dropdown every
non-multi `ReportShell` consumer (Loss Prevention Summary, Targets vs Actual, etc.) still expects
— caught by reading the component's own branch structure before wiring this, not by trial and
error. `customGroups` is fetched unconditionally (cheap) and passed into both the local `tree` used
for scope-label/locs computation and into `LocationSelector` itself.

**Deliberately left alone — 39 sites, by category (not a silent gap: each category's own reason is
load-bearing, not "ran out of time"):**

- **25 `mode:'progressive'` single-pick sites** (events-panel.js, crew-schedule-panel.js,
  eom-dashboard.js ×2, smg-voice.js, promo-roi.js, store-assessments.js, schedule-retention.js ×2,
  yearly-projections.js, targets-editor.js ×2, store-dash.js, delivery-mix.js,
  top-bottom-performers.js, analytics.js ×2, security-panel.js, event-impact.js,
  pace-to-target.js, customer-complaints.js, news-panel.js, record-day.js, fob-eom.js,
  calendar.js). `LocationSelector`'s `progressive` branch renders unconditionally regardless of
  `variant` — it never even reads that prop — because it's a deliberately different UX (reveal one
  tier at a time: pick a State to reveal its Patches, pick a Patch to reveal its Stores). Converting
  these would mean redesigning `progressive` itself, which is out of this task's scope and not what
  either of the owner's two messages asked for (both are about the MULTI-select picker specifically
  — the quick-add `<select>` he said to keep only exists on the multi-select variants).
- **8 `mode:'store'` single-pick native-`<select>` sites** (performance-calculator.js,
  equipment-layout.js, trends.js, signals.js, spot-check-ruler-report.js, checklist-fill.js,
  inventory.js, labor-tools.js:198). `checklist` is nested inside `LocationSelector`'s `if (multi)`
  branch — there is no single-pick checklist rendering today. Converting one of these to circles
  would mean either (a) adding a new single-pick circle-row branch (a real, separate feature, not a
  one-line variant swap) or (b) switching the site to `multi:true`, which changes selection
  semantics (arbitrary subset vs. one store) for a panel that was built single-pick on purpose. Left
  as native `<select>`, matching the dispatch's own "a single-store-only picker with just a handful
  of stores may be fine as-is" guidance.
- **2 `mode:'full'` single-pick native-`<select>` sites** (report-subscriptions.js:153,
  forecast-exceptions.js:114). Same reasoning as above — single-pick, not multi.
- **1 `mode:'full'` single-pick flat-pill site** (above-store-onepager.js:670). Already the one
  live call site that hit the "undifferentiated wall of pills" branch fixed under the 2026-12-13
  tier-labeling dispatch (`_tierLabel` rows for State/Patch/Group) — same single-pick-not-multi
  reasoning, no further change needed here.

## A real cleanup found along the way: curated-home.js's operator-group workaround

`curated-home.js`'s cascading scope picker (`homeScopePicker`) used to fake "any group of
operators" by passing `operatorGroups()` in AS its `customGroups` prop (so operators rendered as
Group-tier pills, `level:'group'`, labeled with a 🔧 prefix) — the comment there said this was
because `buildLocationHierarchy` had no real Operator tier. It does now. Left as-is, this would
have rendered OPERATORS TWICE once converted to `checklist` (once under the real new `operators`
tier, once again mislabeled under `Group` with the 🔧 icon). Fixed by swapping the workaround for
the real `useCustomLocationGroups()` hook, so this picker now gets real ad hoc custom groups (which
it never had before) AND the real Operator tier, instead of overloading "Group" to mean two
different things depending on which picker you're looking at. Verified safe: this picker is
`multi:true`, so its persisted value is always `{level:'multi',ids:[...]}` or `{level:'all'}` —
never `{level:'group',...}` — so there's no stale-persisted-value migration concern.

## Where the Operator-group editor already lives

`src/views/management.js`'s `Settings` component, sidebar section `'operators'` ("🏢 Operators") —
add/rename/remove-row UI + "↺ Sync operators & supervisors from defaults" reset, writing
`settings.operators` (same `org_config` app-settings sync every other settings key uses). This task
did NOT build a new operator-group editor — only surfaced the existing, already-editable data as a
4th selector tier.

## Tests

- `src/__tests__/dispatch-location-selector-rollout-2026-12-14.test.js` (new, 9 tests) — Operator
  tier resolution against real seeded `operatorOf()` data, live-override reflection, the
  `INV_ORG_COORDS`-independence property, `locationSelectorLocs`' new `'operator'` level (including
  fail-closed on an unknown id), and the `checklist` variant's Patch/Operator circle rows (rendered,
  clicked, checked-state, and absent under `mode:'store'`).
- `src/__tests__/dispatch-location-selector-checklist-2026-12-08.test.js` — fixed: its "exactly 3
  store rows" assertion broke because its real test-fixture locs (Ardmore/Chipley/Chickasha) now
  ALSO render real Patch/Operator tier rows (real seeded data) once those tiers landed. Rescoped to
  `[role="checkbox"][data-kind="store"]`.
- `src/__tests__/dispatch-report-shell-location-multi-2026-12-13.test.js` — updated: `ReportShell`'s
  `locationMulti:true` path now renders circle rows instead of a native `<select multiple>`.

## A real test-suite-wide regression this task caused, and how it was fixed

Adding `useCustomLocationGroups()` (a real new dependency on `../lib/supabase.js`'s
`loadCustomLocationGroups`) to every converted panel — plus to `curated-home.js` and
`ReportShell.js` — broke roughly 70 pre-existing test files that render one of those components.
Root cause, confirmed directly (not assumed): this sandbox has real `VITE_SUPABASE_URL`/
`VITE_SUPABASE_ANON_KEY` set, so a test that doesn't mock `../lib/supabase.js` at all would risk a
real network call; far more commonly, a test that already mocks `../lib/supabase.js` with a
**complete replacement object** (no `...actual` spread) — the dominant pattern in this repo's
existing tests — now hits Vitest's strict-mock check: `No "loadCustomLocationGroups" export is
defined on the "../lib/supabase.js" mock.` This throws synchronously from inside
`useCustomLocationGroups`'s effect the instant any such component mounts, failing every test in
that file, not just ones that exercise the picker.

Fixed by adding `loadCustomLocationGroups: async () => [],` to every affected mock factory (60
test files; full list recoverable via `git log` on this commit) — never by removing or working
around the real dependency, since it's the correct, intended new behavior. Two sub-patterns hit
along the way, both worth knowing if this recurs:
- A `vi.mock(() => { ...; return {...}; })` block-body factory needs the key inserted into the
  **returned object literal**, not right after the function's own opening `{` — doing the latter
  produces a syntax error (a bad statement inside a function body), which six files briefly had
  before being caught and fixed by actually running them, not just by eyeballing the diff.
- A test that drives the OLD native `<select multiple>` (`.options`, `.selected = true`, a
  `change` event) needs rewriting to drive the new circle rows instead
  (`[role="checkbox"][data-kind="store"]`, a `click` `MouseEvent` per row) — roughly 25 test files,
  mostly the `dispatch-multi-select-sweep-*-2026-12-07.test.js` family that exercises exactly the
  call sites this task converted.

Verified clean: full suite run on the coordinator branch HEAD before this task = 1160/1160 files,
11152/11152 tests passing (no pre-existing failures to account for). After this task's complete
diff, same count: see this PR's own test-run evidence in its description.

## Performance budget

Entry chunk, measured via `npx vite build --mode production` + `gzip -9`, baseline from the
coordinator branch HEAD (`30d6edc9`) built in a separate worktree:

| Stage | Raw | Gzip |
|---|---|---|
| Baseline (before this task) | 1,631,588 B | 483,718 B |
| After core PanelControls.js + management.js changes | 1,640,281 B | 486,465 B |
| Final (after all 32 call-site conversions) | 1,640,561 B | 486,586 B |

+8,973 B / +2,868 B gzip over baseline — well inside CLAUDE.md's 2.8 MB / 850 KB gzip budget.
