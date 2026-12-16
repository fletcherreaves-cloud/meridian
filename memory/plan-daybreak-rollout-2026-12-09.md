# Daybreak visual-design rollout (2026-12-09)

> **Note on this file's own history:** the dispatch that did the At A Glance conversion below was
> told to "read this file first for full context" — it did not exist. There is no earlier
> commit under this name (`git log --all` for `plan-daybreak-rollout-2026-12-09.md` is empty).
> This file is being created now, by that same dispatch, not recovered. Treat anything dated
> before 2026-12-09 in this file as reconstructed from CLAUDE.md / `PersonBadge.js`'s own header
> comment, not as a record of a prior planning session.

## Owner decisions, 2026-12-16 (The Pass card req-1797366000001, answers to a/b/c)

- **(a) DayBreak everywhere:** not commissioned yet. *"since we are so backlogged continue as we
  touch them. Once backlog is clear or more manageable let's set up a dedicated pass."* The
  opportunistic rule below stays in force. Plan cards 3 to 6 (token completion, swapping the most
  common typed-in colors, shared Card/KPI/table pieces, the 11 px text floor) are therefore done
  panel by panel as panels are touched, not as a sweep. Re-raise the dedicated pass once the
  backlog is manageable.
- **(b) Golden, Command, Dual Brand, Refined:** kept for everyone. *"if you think they will be
  fine after all our changes you can allow them to remain."* They will be, on one condition: every
  family defines the full token ladder, so a panel that uses tokens renders in all five. The
  safeguard is that `theme-contrast.test.js` keeps covering all 5 families in both modes. Never
  narrow it to DayBreak only. DayBreak stays the default for new accounts. Plan card 2 (force
  every saved account to DayBreak, picker limited to DayBreak) is dropped.
- **(c) The 17-report Reports hub:** approved, with a condition: *"I don't want to totally lose any
  reports that may be unique or used in the future... Can always hide things."* So merges
  (plan cards 7 to 9) never delete a screen. An old report becomes a tab of its new home, or a
  hidden panel (`kind:'internal'`) that its old link still opens. Its unique views (print
  layouts, subscription email formats, drill-downs) carry over as tabs or options. The full
  old-to-new mapping sent to the owner is recorded in `memory/plan-reports-hub-mapping-2026-12-16.md`.

## What Daybreak is

Two separate things, often conflated:

1. **The theme.** `theme:'daybreak'` is now `DEF_SETTINGS`'s default in `src/constants.js`, fully
   implemented in `src/meridian.css` (`html[data-theme="daybreak"]`, light + dark token ladders).
   **This part is done.** Nothing in this file tracks theme/CSS work.
2. **The shared-component visual language**, extracted 2026-12-06 from the Time Off panel's
   redesign (owner decision, see the header comment in `src/components/PersonBadge.js`): avatar
   circles (role/status-colored, initials), status pills, eyebrow+title headers, segmented/
   underline/capsule toggles, card-table rows with alternating stripes. Exported from
   `PersonBadge.js`: `Avatar`, `StatusPill`, `Eyebrow`, `PageTitle`, `SegmentedPills`,
   `StepCircle`, `DateChip`, `IconButton`, `UnderlineTabs`, `CapsuleToggle`.

**This is an opportunistic, panel-by-panel adoption, not a forced redesign-everything sweep** —
same standing framing as every other "touch it opportunistically" rule in CLAUDE.md. A panel
converts when it is already being touched and the existing markup genuinely matches one of these
idioms; forcing a shared component onto markup that is a different, already-established idiom
(wrong shape, wrong semantics) is explicitly NOT the goal.

## Punch list

| Panel | Status | Notes |
|---|---|---|
| Time Off (`src/views/time-off.js`) | ✅ done | Origin of the pattern — every component above was extracted from this panel's redesign. |
| Admin (`src/views/admin.js`) | ✅ done | Users tab's avatar-circle convention is what `Avatar` generalizes. |
| Bulk Import (`src/views/bulk-import.js`) | ✅ done | |
| **At A Glance (`src/views/at-a-glance.js`)** | **done (8th pass, solid-fill follow-up)** | First panel outside the Time Off cluster. First pass was a narrow 1:1 swap the owner correctly called invisible on a live screenshot; 2nd pass extended `PageTitle` and restructured the 9 tile section headers (owner: "i want to do this"); 3rd pass pulled the real mockup spec from its source markup and restyled the one front-door tile that genuinely fit the hero-number shape (`VisitReadinessTile`); 4th pass went back through the other 6 front-door tiles at the sub-tile level and found 3 genuine smaller `StatusPill` conversions. 5th pass was the full redesign the owner asked for after seeing the 4th pass live — a new shared radius token applied to all 20 top-level cards, and a shared card-header renderer unifying the front-door tiles' header shape with the section headers'. 6th pass rewrote the one deliberately-left "WELCOME HEADER" hero exception (hardcoded-always-dark gradient) onto real tokens. 7th pass (v6.035) converted the Action Checklist rows and the Scanner Pulse/Today's Movers banners from whole-row/banner low-opacity washes to the mockup's "neutral row + solid chip/bar" shape, per the owner's "Pastel vs Pop" mockup go-ahead, and flagged the rest of the file's washes as follow-up. 8th pass (below, v6.038) converts that whole flagged list — Loaded Data stream badges, the EOM Scoreboard/Intelligence Summary cards, Labor/FOB section row tints, a generic `item.alert` row, the `overallScore` radar circle, and (by exact alpha match) the QSRSoft-fallback banner + Digital strategy note — plus `MktBadge` (found fresh by its own grep pass), leaving a short, reasoned list still untouched. Owner, after the 2nd pass: **"still much more to do on aag to match mockup though. i really want to do this."** Owner, after the 3rd pass: **"keep going on the remaining 6 tiles."** Owner, after the 4th pass: **"can you take a step back on aag and reenvision it based on the mockup... redesign the whole thing from scratch if you need too. i feel like we are trying to save the existing painfully a litle at a time."** Owner, after seeing the hero still didn't match following the 5th pass: **"i want the app to look as close as possible, preferably match the mockup, that's how much i like it. Please make sure this is done right!"** Owner, approving the solid-fill direction: **"Pop, all day. Looks great."** |
| **Task Queue (`src/views/task-queue.js`)** | **done (narrow)** | v6.023. See write-up below — 2 of 4 badge functions converted, the tab bar converted, the rest checked and left with reasons recorded. |
| **App top bar (`src/app/shell.js`, `AppTopbar`/`NotificationBell`/`ProfileMenu`)** | **done (narrow)** | v6.027. Owner, after the AAG 5th pass: "getting closer! dont forget title bar" — the app-wide shell chrome, not AAG. See write-up below — scope-filter pills converted to `CapsuleToggle`, a shared circular-icon-toggle helper extracted, 3 things checked and declined with reasons. |
| **"Four Decks" home screens (`src/views/curated-home.js` + `game-plan-view.js`/`patch-plan-view.js`/`bridge-view.js`/`operator-ledger-view.js`/`shift-scoreboard-view.js`)** | **done (narrow)** | v6.031, +v6.035. See write-up below — 2 genuine `Eyebrow`+`PageTitle` conversions, 1 structural decision flagged for the owner (not made unilaterally), everything else checked and declined with reasons recorded in code. v6.035 additionally converted `shift-scoreboard-view.js`'s `FlagBadge` (the only whole-box low-opacity wash found across all 6 files) to the same solid-fill "neutral box + accent bar" shape as the AAG conversions in the same pass. |
| **`StatusPill` (`src/components/PersonBadge.js`)** | **done — solid fill, v6.035** | Cross-cutting: every call site (10+ across Time Off, Task Queue, At A Glance, Bulk Import, Admin) gets the fix automatically. Was colored text on `var(--surf3)`; now a real solid-filled chip, with new fixed theme-independent fill tokens (`--good-fill`/`--warn-fill`/`--muted-fill`, alongside the pre-existing `--crit-fill`) so it can't inherit a theme's own `--good`/`--warn` value and silently fail AA contrast in one theme family the way the dormant `.badge-ok`/`.badge-warn` CSS classes already do (see write-up below). Verified across all 10 real `html[data-theme][data-mode]` combinations, not just Daybreak. |
| Everything else (~89 other panels) | not started | Convert opportunistically, next time one of them is already being touched for its own reason — not a queue to work through. |

## At A Glance — what actually matched, and what didn't (2026-12-09)

At A Glance (`src/views/at-a-glance.js`, ~3900 lines, the app's default landing view) was read in
full before any change. Its real visual language is almost entirely its own dense "intel
dashboard" idiom — compact icon+bold-label tile headers, small stat cards, SVG radar charts and
sparklines, inline colored dots and chips — that predates the Time Off mockup and is visually
quite different from it. A genuinely honest "convert what matches, don't force the rest" pass
found very little that matched cleanly:

**Converted (2):**
- `EOMScoreboardTile`'s "N ready" badge — was a hand-rolled `span` with its own hardcoded
  `#111`/`#f5bc00` colors; its shape (10px bold label, pill-ish radius, `2px 8px` padding) already
  matched `StatusPill` almost exactly. Now `h(StatusPill, {label, tone:'warn'})`.
- `VisitReadinessTile`'s readiness-band text (`at-risk`/`watch`/`ready`) — was a plain string with
  its own second crit/warn/good color map duplicating the tile's own `bandColor` logic one line
  above it. Now a `StatusPill` with `tone` mapped the same way.

**Deliberately left alone, with reasons (so this isn't re-litigated from scratch):**
- **No `Avatar` conversions at all.** At A Glance has no per-person/per-GM rows anywhere —
  everything in it is per-store. There is nothing for `Avatar` to attach to in this panel.
- **The ~15 tile section headers** (icon + single-line bold label + collapse/nav arrow, e.g.
  "📈 Projections & Forecasting") were NOT converted to `Eyebrow`+`PageTitle`. They are a
  consistently-used, compact single-LINE idiom — `Eyebrow`+`PageTitle` is a two-line shape (small
  uppercase line above a large bold title below). Converting all ~15 would also be exactly the
  "wall-to-wall rewrite while you're in there" this kind of dispatch is told not to do.
- **The main "At a Glance" hero title** was not converted to `PageTitle`. It has a deliberate
  scroll-collapse behavior (`headerScrolled`: 22px → 14px as the user scrolls, `#225`) that
  `PageTitle`'s fixed 22px style doesn't support, and a deliberate amber accent color against a
  dark gradient hero background that `PageTitle` (no color prop) doesn't carry. Forcing it would
  cost real, already-shipped polish for no visual gain.
- **The Day/Week toggle (`CountFobPulseTile`), the Rule-Based/AI Narrative toggle, and the
  leaderboard's Sales/OEPE/Labor%/T-Reds metric tabs** were not converted to `SegmentedPills` /
  `CapsuleToggle`. All three use the same established pattern: each option is its OWN always-
  visible filled chip (amber/accent when active, `surf3` when not), not `CapsuleToggle`'s shape
  (a shared neutral container where the INACTIVE options are borderless/invisible and only the
  active one is filled) or `SegmentedPills`' shape (individually bordered, accent-ring on active).
  Different idiom, not a variant of either — left as-is.
- **The one real `<table>` in the file** (the District Projections mini table) already alternates
  row stripes (`si%2===0?'transparent':'var(--surf2)'`) and is already wrapped in
  `overflowX:'auto'` for mobile. Nothing to do.
- **Panel contract pass:** already compliant. The one modal (`MetricDrillModal`) already uses
  `ModalShell`; there is no hand-rolled backdrop anywhere in the file. At A Glance has no
  `LocationSelector` of its own (store scoping comes from the global toolbar/App-level `stores`
  prop), so there's nothing to fix there either.

**Net effect (1st pass):** two real, non-cosmetic conversions, and a long list of informed "no"s.
Correct for a pure consistency fix, but — because `StatusPill` reuses the exact same
`var(--good)/var(--warn)/var(--crit)` tokens the hand-rolled badges already used — it produced
zero *visible* difference, which is exactly what the owner reported from a live screenshot.

## At A Glance, 2nd pass — the real redesign (2026-12-09, owner-authorized: "i want to do this")

Scope, per the owner's explicit go-ahead for a real redesign this time, not another opportunistic
1:1 swap: extend `PageTitle`, convert the hero title to it, and restyle the tile section headers'
STRUCTURE (not just color), so the difference reads in any theme/color-mode — including dark
mode, since that's what the owner's own account actually shows day to day.

**1. `PageTitle` extended, backward-compatible.** Two new optional props in
`src/components/PersonBadge.js`: `color` (CSS color/token string, `undefined` by default — same
as omitting a color today) and `size` (px number, default `22` — the same fixed value the
component always rendered). All three existing consumers (`time-off.js`, `admin.js`,
`bulk-import.js`) call `h(PageTitle, null, '…')` with no props and are unaffected — verified by
reading every call site before changing the component, not assumed.

**2. Hero title now uses `PageTitle`.** `headerScrolled`'s 22px→14px collapse and the amber accent
against the dark gradient hero background — the two things the 1st pass's write-up said made this
title un-convertible — now drive `PageTitle`'s `size`/`color` props directly instead of a one-off
inline style object. The flex layout (for the inline info icon) and letter-spacing live on a thin
wrapper div around it, since `PageTitle`'s own contract only grew the two props this dispatch
asked for, nothing else.

**3. The 9 single-line "icon + bold label + collapse/nav arrow" tile headers restyled — a real
structural change, not a recolor.** (Measured count: 9, not the 1st pass's "~15" estimate — the
7 front-door tiles like `NeedsYouTodayTile`/`SageRunsTile`/`ToleranceRollupTile` are a different,
already-distinct "stat card" idiom with their own card-head pattern, not this bar; `intelligence`'s
header is already a bespoke 2-line gold-gradient treatment and was left alone for the same reason.
The 9 that share this exact idiom, byte-for-byte identical style object until this pass:
`projections`, `sales`, `labor`, `service`, `controls`, `fob`, `digital`, `radar`, `leaderboard`.)
Extracted into one shared local render function, `tileHead()`, defined once next to `collBtn` and
called from all 9 sites — each site's own badges (freshness tag, vs-LY delta, stale flag, metric
tabs) are passed through as `extra` and render exactly as before; nothing about their own logic
changed.
What's visually different, all three via real theme tokens (never a hardcoded
`rgba(255,255,255,X)`, per the standing white-alpha rule):
- The icon sits in a small tinted chip (`background:'var(--adim)'`, the amber-dim token the app
  already carries in every one of the 8 `html[data-theme][data-mode]` blocks) instead of a bare
  emoji character.
- The whole header bar carries a colored left accent rule (`borderLeft:'3px solid var(--amber)'`)
  — there was none before.
- The nav affordance (where present) is now a small circular `→` chip outlined in `var(--amber)`
  instead of plain `→` text.
- The label itself is slightly bolder/larger (800/12px, was 700/11px).
**Single-row by design, not the two-line Eyebrow+PageTitle shape.** At 9 instances in this dense
grid, going two-line would cost real vertical density, and none of these sections has a distinct
"eyebrow" context string worth a second line the way Time Off's "Your direct reports" / "My Team"
does. This adapts the two-line IDEA (a small accent element next to a bold title) into a compact
single-row shape instead — a deliberate choice, not a shortcut: it keeps the dense "intel
dashboard" density the panel's own established idiom depends on, while still being structurally,
not just chromatically, different from the plain bar that was there before.
`collBtn()` (the expand/collapse glyph itself) was left exactly as-is — pure chrome, zero logic
risk, and changing it was not necessary to make the header read as different.

**Net effect (2nd pass):** both of the two things the 1st pass named as "would need a real
redesign call" are now done, and both parts are structural, not recolors — verified by what has
to be true before a build before this pass could trust it: `npm run build` clean, eager-payload
budget still within range, full `npx vitest run` suite green. If a future dispatch wants to go
further here (e.g. the 7 front-door "stat card" tiles' own header idiom, or `intelligence`'s
bespoke one), that's a separate, deliberate call — not something this pass forced.

## Task Queue — what converted, what didn't, and why (2026-12-09, v6.023)

`src/views/task-queue.js` (964 lines) was read in full before any change. A prior investigation
flagged 4 hand-rolled badge functions as already matching `StatusPill`'s shape. Checked directly,
only 2 of the 4 are a genuine fit — the other 2 are a different *kind* of badge (categorical tag,
not severity/status), and forcing them through `StatusPill`'s fixed 4-tone enum would have been a
real regression, not a consistency win, so they were left alone with the reasoning recorded below
and in the code itself.

**Converted (2 of 4 badges):**
- `TierBadge` — T1/T2/T3 is already a 3-step severity scale (auto-safe → PR+review → human-only)
  that maps 1:1, losslessly, onto `StatusPill`'s `good`/`warn`/`crit`. Clean fit, zero information
  lost.
- `StatusBadge` — this was the literal example the dispatch was written against. Its native vocab
  spans 10 strings across the two backing tables (`tasks`' backlog/ready/in_progress/done/blocked,
  `feature_requests`' idea/planned/in-progress/completed/declined). Mapped onto `StatusPill`'s
  4-tone enum the same way `time-off.js`'s own `STATUS_TONE` lookup maps its workflow: every state
  that already carried amber/green/red keeps that EXACT tone (`in_progress`/`'in-progress'`→warn,
  `done`/`completed`→good, `blocked`/`declined`→crit); only the two not-yet-started substates
  (`backlog`/`idea`, previously grey, and `ready`/`planned`, previously blue) collapse into one
  `muted` bucket, because `StatusPill` has no blue tone and inventing one would be exactly the "new
  visual idiom beyond what `PersonBadge.js` already exports" this dispatch was told not to do. The
  label text still carries the lost distinction (`"Backlog"` vs `"Ready"`); only the color cue is
  now shared between the two, the same tradeoff `admin.js`'s own `StatusPill` call sites already
  accept for a plain label with no severity meaning (`tone:'muted'` regardless of which role/
  position string is shown).

**Checked, deliberately NOT converted (2 of 4 badges):**
- `TypeBadge` (task vs. feature_request) — a binary TYPE tag, not a severity. `StatusPill`'s tone
  enum has no neutral "this is just a category" option that isn't also "not started" (`muted`) —
  forcing one on would assign a meaningless severity read (is a Feature Request `'warn'` or
  `'good'`?) for zero consistency gain.
- `CategoryBadge` (up to 15 values: ops/ctrl/labor/sales/weather/anomaly/other +
  AI/Analytics/Data/Finance/Guest Voice/Labor/UI/General) — this badge's entire job is fast visual
  categorization across deliberately distinct hues in a dense scrollable list. Collapsing 15 hand-
  picked colors onto 4 tones would mean most categories render identically (grey-on-grey, since at
  most 3 of 15 could plausibly claim good/warn/crit) — a real regression, not a tidy-up.

**Second structural pass (the "did it actually look different" check):**
- **Converted:** the Queue/AI Notes tab bar → `UnderlineTabs`. This exact hand-rolled flat-
  underline idiom (bold text + 2px bottom border on active, transparent otherwise) is one of the
  ~15 files `PersonBadge.js`'s own `UnderlineTabs` doc comment names by filename as a future
  conversion target — not a judgment call, a named target. It is also visibly different from the
  original, not just internally tidier: the original stretched both tabs to `flex:1` (50/50 full
  width); `UnderlineTabs` packs them to natural width, left-aligned, scrollable — exactly the kind
  of visible change the At-A-Glance pass's "didn't look different" feedback was asking for.
- **Not touched: the page header.** `RoutePanelShell` (shared by 34 other `route:true` panels)
  already renders a two-line icon+title+subtitle header — structurally the same job `Eyebrow`+
  `PageTitle` does, just with the order and sizing `RoutePanelShell` has always used. Swapping it
  for `Eyebrow`/`PageTitle` would mean editing shared shell infra used by 34 panels from a
  single-panel dispatch — the wrong blast radius, and not this panel's call to make unilaterally.
- **Not touched: no `Avatar` conversion.** The only person-identifying field in this panel is
  `submitted_by`, rendered as a plain "by {name}" byline on feature-request cards — incidental
  attribution on a task/feature-request row, not a row whose subject IS a person. Same reasoning
  At-A-Glance's write-up used: nothing here for `Avatar` to meaningfully attach to.
- **Not touched: the filter-pill bars** (type filter, status/tier filter, category filter — all
  individually-bordered, amber-tint-on-active pill buttons). Checked against both `SegmentedPills`
  and `CapsuleToggle` and neither matches: this is `PanelControls.js`'s own established bordered-
  pill-with-amber-tint idiom, which `CapsuleToggle`'s own doc comment in `PersonBadge.js`
  explicitly calls out as a third, different pattern kept separate on purpose, not a variant to
  fold in.
- **Not touched: the card list.** Each queue item renders as its own rounded, bordered,
  `margin-bottom`-separated card (`TaskCard`), not a dense table of adjacent rows — there is no
  "stripe" idiom to apply here because there's no shared-background row group to stripe in the
  first place. Nothing to do.
- **Panel contract:** already compliant — `route:true`, `RoutePanelShell` (no hand-rolled
  backdrop), `AddEntrySheet`'s bottom sheet is a genuine secondary popup stacked on top (same
  reasoning dispatch #198 used for `EOMDashboardPanel`'s sub-modals), no wide table needing
  horizontal scroll, no panel-owned `LocationSelector` to check.

**Net effect:** 2 of 4 badges converted with a documented lossy-but-net-positive tone mapping, 2
left alone with documented reasons they don't fit the shape; one real structural conversion (tabs)
found and shipped, five other structural candidates checked and declined with reasons. Presentation
only — no data-fetching, status-transition logic, or business rules touched.

## At A Glance, 3rd pass — the real mockup spec, StatusPill icons, and the front-door tiles (2026-12-09, v6.024)

Owner, after seeing the 2nd pass live: **"still much more to do on aag to match mockup though. i
really want to do this."** This pass started from the real mockup markup (claude.ai Design
artifact, `project/Main.dc.html`, the Time Off "Employee — Home" screen) rather than a remembered
impression of it, and read the whole file again before touching anything.

**1. `StatusPill` extended with an optional `icon` prop (`src/components/PersonBadge.js`).**
`icon: 'check'|'clock'|'x'|null`, default `null`. `check`/`x` are single inline-SVG paths, read
directly off the mockup's own glyphs; `clock` is a real `<circle>` + hour/minute-hand `<path>`
(not a single-path approximation of a circle, which SVG arc commands render unreliably at a
start==end angle) — matching the mockup's own icon+pill pairing (checkmark/clock/x for
good/pending/denied). All strokes use `currentColor`, so the glyph always matches whatever tone
color the pill already renders — zero extra color plumbing. Backward-compatible: every existing
call site (`time-off.js`, `task-queue.js`, `admin.js`, `bulk-import.js`, and this file's own 2
pre-existing calls) passes no `icon` and renders the exact same bare `<span>label</span>` as
before — verified by reading every call site before changing the component, not assumed. The
root stays a `<span>` even with an icon (now `display:inline-flex` instead of default `inline`)
specifically because `admin.js`'s mobile Status-cell fix selects `.to-status-cell > span`
directly — a wrapper `<div>` would have broken that selector silently.

Wired into 2 real spots, both in `at-a-glance.js` (no other file's `StatusPill` calls were
touched — adding icons there was out of this dispatch's scope):
- `VisitReadinessTile`'s band pill — `good`→check, `watch`→clock, `at-risk`→x, mirroring
  `bandColor`'s own tone logic exactly.
- `EOMScoreboardTile`'s "N ready" pill — `clock`, since "N ready" is a pending-action count, the
  same semantic the mockup's own clock icon carries on a `warn`-toned pill. (This tile is not one
  of the 7 front-door tiles below — it's always-on, not in the configurable `DEF_SECS` list —
  but it already called `StatusPill`, so wiring the new prop in cost one line and is a second
  real usage, not a speculative one.)

**2. The 7 front-door "stat card" tiles — exact set confirmed, not guessed.** The dispatch brief
named a few by example and asked to confirm the full set by reading the file. It is exactly the
7 ids in `at-a-glance.js`'s own `DEF_SECS` "front door" section (owner, 2026-10-08: *"the front
door leads with 'find the store that needs me today'"*) — `attention` (`NeedsYouTodayTile`),
`visit-readiness-today` (`VisitReadinessTile`), `tracking-to-plan` (`TrackingToPlanTile`),
`coaching-loop` (`CoachingLoopTile`), `sage` (`SageRunsTile`), `tolerance`
(`ToleranceRollupTile`), `manual-pulls` (`ManualPullTriggersTile`). (`EOMScoreboardTile`,
`OpportunityTile`, `ItemsRecountedTile`, `CountFobPulseTile` share the same card/head visual
pattern but are NOT in this configurable list — always-on, not "front door" in the sense the
dispatch meant — so they were out of scope for the hero-number review below.)

Checked each of the 7 against the mockup's "balance card" shape (one dominant number, a label, a
band/unit sub-stat) — honestly, not forcing a fit:

- **`VisitReadinessTile` — real fit, restyled.** Its content already *is* one dominant number
  (readiness/100). Changes, each via real theme tokens, never the mockup's literal hex:
  - Added `h(Eyebrow, null, 'VISIT READINESS')` above the store name — the mockup's own small
    uppercase line above a hero number's context, a clean fit for the existing `Eyebrow`
    component, not a new idiom.
  - Hero number **36px/800 → 52px/900**, letter-spacing **`-0.03em`** added — the mockup's own
    56px/900 treatment, read down slightly (52 not 56) to fit this tile's real ~380px grid-cell
    width rather than the mockup's full-width card.
  - Unit label **"/100 band:" at 11px → "/100" at 16px/600** — the mockup's exact beside-the-
    number unit-label size/weight, with "band:" dropped since the `StatusPill` right below it now
    carries that meaning on its own.
  - Progress bars **6px tall / 3px radius → 8px tall / 5px radius** — the mockup's exact thin-bar
    spec, read directly off its CSS (`height:8px;border-radius:5px`).
  - `StatusPill` call gained `icon` (see above).
  - Body padding **14/16px → 20/20/18px** — closer to the mockup's 26-28px, balanced down for
    this tile's real width in a dense multi-tile grid rather than the mockup's full card.
  - **Card radius 12px → 18px, LOCALLY on this one tile.** This is the dispatch's flagged
    decision (see "Border-radius" below) — a deliberate local inconsistency with the shared
    `radius:8`/`12` convention the rest of the app, including the other 6 front-door tiles right
    beside it in the same grid, still uses.
- **`NeedsYouTodayTile` — checked, left alone.** It IS the list tile (up to 5 ranked findings,
  each with its own dollar figure); there is no single district-wide number to feature without
  inventing one.
- **`ToleranceRollupTile` / `ManualPullTriggersTile` — checked, left alone.** Both headline a
  red-count-and-yellow-count SPLIT, not one number; featuring either would hide the other, a real
  information loss, not a tidy-up.
- **`TrackingToPlanTile` — checked, left alone.** 5 deliberately CO-EQUAL paces (hourly/daily/
  weekly/monthly/YTD) — the owner's own 2026-10-08 ask was for all of them side by side, not one
  "the" number; featuring one would misrepresent which window the tile is "about."
- **`CoachingLoopTile` — checked, left alone.** Its real content is a baseline→result
  TRANSITION (two numbers + an arrow), which is the entire point of a "did it work?" tile; a
  single hero number would drop the baseline and lose the comparison.
- **`SageRunsTile` — checked, left alone.** A list of recent prompt runs, no number at all.

Net: 1 of 7 genuinely fit and was restyled; 6 of 7 checked and left alone, each with the specific
reason recorded in a comment at that tile's own definition in `at-a-glance.js` (not just here).

**3. Full-card-per-row lists vs. the mockup's thin `border-top` row separator.** Grepped every
list-row render in the file (not just the front-door tiles) for a per-row card/border pattern.
Two real candidates found, both declined, both with the reason recorded in the code at the exact
spot:
- **Store Leaderboard's `StoreRow`** (top-3/bottom-3 under the Leaderboard tile) — each row is
  its own bordered card with a green or red background tint. That tint IS the "top performer vs.
  bottom performer" grouping cue, on top of the medal/arrow glyph already doing that job.
  Converting to a thin top-border-only row would need that same grouping signal to live
  somewhere else (a left accent bar, a separate badge) — not a drop-in restyle.
- **Action Checklist** (`allActiveItems`) — same reasoning: red/amber/plain background tint per
  row IS the priority signal (high/medium/low), not decoration.

Everywhere else that already looked like a candidate turned out to already match the mockup's own
idiom: the 7 front-door tiles' own item rows (`NeedsYouTodayTile`, `SageRunsTile`,
`ToleranceRollupTile`, `ManualPullTriggersTile`) and the Service/Controls metric-list rows all
already use a plain `borderBottom:'.5px solid var(--bdr)'` separator with no per-row card — that
IS the mockup's thin-row-separator shape. Nothing to convert there; it was already there.

**4. `DateChip` — no genuine fit found.** Checked every date-bearing row in the file. The closest
candidate is the "Lock Deadlines" strip (Weekly/Monthly/Yearly lock dates, each a real dated
event — "lock by Wed Dec 10") — but it renders as one dense horizontal strip on a single line,
not vertical rows. Dropping a 40px two-line chip into it would force the strip onto multiple
lines on narrower widths, which is the exact mobile-density regression the panel contract's own
mobile-scroll/no-wrap rules exist to prevent. Left as plain text, with the reasoning recorded in
the code at that spot rather than inventing a row that isn't there to justify using the component.

**5. Border-radius — flagged, not changed app-wide.** Meridian's cards are `radius:8` (the shared
`--r` token) nearly everywhere, including `--rl:12px` as the existing "large" variant the
front-door tiles already use; the mockup's cards are `18px`. This dispatch did **not** touch
either shared token — that's a bigger, app-wide product decision explicitly out of scope here.
It DID round up corners on the one tile it genuinely restyled (`VisitReadinessTile`, 12px → 18px,
hardcoded locally, not a new token), which means that tile now reads slightly rounder than the 6
front-door tiles sitting directly beside it in the same grid — **a real, visible local
inconsistency, created deliberately and named here so it isn't mistaken for an oversight.** If a
future pass restyles more tiles toward the mockup, the honest options are: (a) keep rolling this
same local 18px value tile-by-tile as each one gets a real redesign (what this pass did), which
means a visibly mixed grid for a while, or (b) the owner decides to change the shared `--r`/
`--rl` tokens app-wide, which is a product call for him to make, not something to default into
from inside a single-panel dispatch.

**Verification:** `npm run build` clean; eager-payload budget **786.55 KB of 850 KB** (was
786.29 KB at the end of the 2nd pass — effectively flat, the new icon SVGs/comments add
negligible weight); full `npx vitest run` green, **1090 test files / 10343 tests**.

**Net effect (3rd pass):** `StatusPill` can now carry an icon and does, in 2 real places; exactly
1 of the 7 front-door tiles was a genuine hero-number fit and got the real mockup treatment
(Eyebrow, 52px/900 number, mockup-spec progress bars, locally-rounder card, flagged); the other 6
were checked and declined with recorded reasons; two full-card-per-row lists were checked against
the thinner mockup row style and declined with recorded reasons (the tint carries real
information); no genuine `DateChip` fit was found or forced. If the owner wants to keep pushing
AAG further toward the mockup, the natural next slice is either (a) another real redesign pass on
one of the always-on tiles (`EOMScoreboardTile`/`OpportunityTile`/`ItemsRecountedTile`/
`CountFobPulseTile`) using the same "does this tile's content actually have one dominant number"
test this pass used, or (b) the border-radius product decision named in point 5.

## At A Glance, 4th pass — the other 6 front-door tiles, checked below the hero-number level (2026-12-09, v6.025)

Owner, after seeing the 3rd pass land: **"keep going on the remaining 6 tiles."** The 3rd pass's
"left alone" verdict on `NeedsYouTodayTile`, `TrackingToPlanTile`, `CoachingLoopTile`,
`SageRunsTile`, `ToleranceRollupTile`, `ManualPullTriggersTile` was about the HERO-NUMBER shape
specifically (none of the 6 has one dominant stat to feature) — correct, and not revisited here.
This pass's real question was narrower and different: within each of those 6 tiles, is there a
smaller element that already matches an existing Daybreak component (`StatusPill` with tone+icon,
`Eyebrow`, a thin row separator, `DateChip`) but is still hand-rolled? Each tile's full function
body was re-read before touching anything, and the real attention-feed item shape
(`src/engine/attention-feed.js`'s item builders) was checked directly rather than assumed, to
settle the `DateChip` question for `NeedsYouTodayTile` with a measurement instead of a guess.

**Converted (3 of 6 tiles):**

- **`ToleranceRollupTile`'s metric-row badges.** The per-metric-row `m.red + ' red'` /
  `m.yellow + ' yellow'` fragments were plain bold text colored via `TOL_STATUS_COLOR` — no pill
  shape, no background, no padding — duplicating exactly the tone concept `StatusPill` exists for.
  Now `h(StatusPill, {label: m.red + ' red', tone: 'crit'})` / `{tone: 'warn'}` for the yellow
  count. The headline split (`rollup.totalRed`/`totalYellow`, the big 20px numbers right below the
  tile header) stays exactly as the 3rd pass left it — that's a colored STAT NUMBER + a plain
  muted unit label, the same idiom `TrackingToPlanTile`'s `cell()` uses, not a pill; forcing it
  into `StatusPill` would just be the hero-number mistake one level down. Checked directly against
  `src/__tests__/dispatch-94-phase2-rollup.test.js`'s `toMatch(/1 red/)` assertion before
  converting — `StatusPill`'s rendered text is still exactly `label` with no icon (icon omitted
  here), so the text content is unchanged; the test still passes against the real conversion, not
  despite it.
- **`SageRunsTile`'s per-run status dot.** `r.ok ? '#10b981' : '#ef4444'` was a hardcoded-hex
  6px color dot with no label at all. Now `h(StatusPill, {label: r.ok ? 'OK' : 'Failed', tone: r.ok
  ? 'good' : 'crit', icon: r.ok ? 'check' : 'x'})` — the mockup's own check/x icon pairing, and a
  real label instead of a color-only cue. The row's existing failure detail text ("⚠ failed: …")
  underneath is untouched; the pill replaces the dot as the at-a-glance state cue, it doesn't
  duplicate what the detail line already says.
- **`CoachingLoopTile`'s verdict word.** `verdictMeta` used to carry `{word, color}` with
  hardcoded hex per verdict (`#10b981`/`#ef4444`/`#d97706`), rendered as plain bold colored text.
  Now `{word, tone, icon}` (good/check, crit/x, warn/clock) rendered as
  `h(StatusPill, {label: verdictMeta.word, tone: verdictMeta.tone, icon: verdictMeta.icon})`, with
  `since {date}` kept as a separate plain trailing `<span>` next to the pill rather than folded
  into its label. The baseline→result pct pair just above (the actual before/after TRANSITION the
  3rd pass correctly said is this tile's real content, not a hero number) now colors its result
  number from the SAME token map the pill uses (`{good:'var(--good)', crit:'var(--crit)',
  warn:'var(--warn)'}`) instead of a second hardcoded hex — so the number and the pill can never
  disagree on color, which the old two-hardcoded-hex-constants version could have drifted into.
  Checked against `src/__tests__/home-did-it-work.test.js`'s `toContain('Improved')` /
  `toContain('Worse')` assertions first — both check for the word as plain text content, which
  `StatusPill` still renders (just inside a pill), so these pass unchanged.

**Checked, deliberately NOT converted (3 of 6 tiles), reason recorded in a comment at each tile's
own function definition in the code, not just here:**

- **`ManualPullTriggersTile`.** The headline red/yellow split is the same stat-number idiom as
  `ToleranceRollupTile`'s headline and correctly stays alone for the same reason. The real
  difference from `ToleranceRollupTile`: this tile's per-trigger ROWS carry no text badge at all —
  severity is a plain 6px color dot next to the title, with no "red"/"yellow" word anywhere in the
  row to swap for a pill. Converting the dot to `StatusPill` would mean inventing a label that
  isn't in the markup today, which is a different thing from converting a hand-rolled badge that
  already exists — the brief's own "do not force a pattern that doesn't genuinely fit" line. Left
  as a dot.
- **`NeedsYouTodayTile`.** `item.severity` only colors the per-item dollar figure via `sevColor` —
  the same colored-stat-number idiom used throughout this file, not a text badge; there is no
  separate severity TAG rendered in the row to convert. For the `DateChip` question, the real item
  shape was checked directly (not assumed): every item builder in `src/engine/attention-feed.js`
  constructs `{id, severity, category, icon, title, detail, dollars, loc, nav, kind}` (confirmed by
  grep across every `icon:`-bearing object literal in that file) — no date field at all, on any
  item type. There is nothing structured for `DateChip` to attach to; the only way to add one would
  be inventing a date the data model doesn't carry, which is out of scope for a presentation-only
  pass.
- **`TrackingToPlanTile`.** No badges anywhere — each cell's `%` is colored by `paceColor` the same
  stat-number way every other number in the file is colored. The 5 cells are side-by-side COLUMNS
  in one row (not a vertical list), separated by `borderRight:'.5px solid var(--bdr)'` — correctly
  a different separator axis from the front-door tiles' vertical list rows above it, not an
  inconsistency to fix. The 3rd pass's "no hero number" call (5 deliberately co-equal paces) is
  unchanged and was not revisited.

**All 6 tiles' row/cell separators were independently re-checked, not just the 3 that got a
`StatusPill` conversion** — every one already uses the same thin-line idiom the 3rd pass confirmed
matches the mockup (`borderBottom:'.5px solid var(--bdr)'` for vertical list rows,
`borderRight:'.5px solid var(--bdr)'` for `TrackingToPlanTile`'s side-by-side columns, which is the
structurally correct variant for a row of columns rather than a mismatch).

**Verification:** `npm run build` clean; eager-payload budget **786.55 KB of 850 KB**, unchanged
from the end of the 3rd pass — these conversions reuse a component (`StatusPill`) already loaded
by the entry chunk, so they add effectively zero weight. Full `npx vitest run` green, **1090 test
files / 10343 tests** (including the two tests checked by hand above,
`dispatch-94-phase2-rollup.test.js` and `home-did-it-work.test.js`, both still passing against the
real converted markup, not just unaffected by it).

**Net effect (4th pass):** 3 of the 6 remaining front-door tiles had a genuine, previously-missed
`StatusPill` conversion inside them (a hand-rolled badge/dot/colored-text status indicator, never a
forced hero-number restyle); the other 3 were checked at the same sub-tile level and genuinely have
nothing to convert — recorded with the specific reason in the code at each one's own definition.
No new visual idiom was introduced; no hero number was invented; no `DateChip` was forced onto a
tile whose data model doesn't carry a date. All 7 front-door tiles (the 1 from the 3rd pass + these
6) have now been checked at both the hero-number level and the smaller-component level — this
punch list's "At A Glance" row above is marked done on that basis, not just the one tile the 3rd
pass restyled.

## At A Glance, 5th pass — the full redesign (2026-12-09, v6.026)

Owner, after seeing the 4th pass land: **"can you take a step back on aag and reenvision it based
on the mockup. do whatever you need to do, but i want the look from the mockup. i like it that
much. so whatever tat means, i want to do it, please"**, then mid-request: **"redesign the whole
thing from scratch if you need too. i feel like we are trying to save the existing painfully a
litle at a time."** That is an explicit instruction to stop being conservative — the first 4 passes
deliberately converted only exact 1:1 shape matches and left everything else alone with a recorded
reason, and the owner is saying that discipline, while individually correct each time, add up to
"still doesn't look like the mockup." This pass reads the whole mockup set (not just the two files
the dispatch brief quoted), reads the whole file again, and makes two real, file-wide structural
decisions instead of more tile-by-tile opportunistic swaps.

### Decision 1 — the radius token

Read `meridian.css` before deciding anything: `--r:8px` / `--rl:12px` are defined once in `:root`
(mode-independent, i.e. the same value in all 8 `html[data-theme][data-mode]` blocks) and are used
by roughly 90 other panels this dispatch does not touch. The mockup's own cards are `18px` — the
3rd pass already measured this gap and made a *local*, flagged decision (`VisitReadinessTile`'s
card radius hardcoded to `18` with a comment explaining it was a deliberate one-off, not a sweep).
That was the right call for a narrow dispatch; it is exactly the kind of accumulating local
inconsistency the owner's "painfully a little at a time" line is describing.

**Decision: a new shared token, `--rc:18px`, in `meridian.css`'s `:root`** (mode-independent, same
pattern as `--r`/`--rl` — a radius isn't a per-theme-color concept, so it doesn't need to live in
the 8 `[data-theme][data-mode]` blocks). `--r`/`--rl` are **untouched** — this is additive, not a
retune of the tokens the other ~90 panels read. In `at-a-glance.js`, a local `const RC = 'var(--rc,
18px)'` (same `var(x, fallback)` convention already used throughout this file's inline styles) is
now the one place every top-level AAG card reads its radius from. Applied to all 20 of them:

- The 11 front-door/always-on stat-card tiles (`SageRunsTile`, `ToleranceRollupTile`,
  `ManualPullTriggersTile`, `NeedsYouTodayTile`, `VisitReadinessTile`, `TrackingToPlanTile`,
  `CoachingLoopTile`, `OpportunityTile`, `EOMScoreboardTile`, `CountFobPulseTile`,
  `ItemsRecountedTile`) — each had its own `const card = (...) => h('div', {style:{...,
  borderRadius: 12, ...}})` (or `18` for `VisitReadinessTile`, the 3rd pass's local hardcode).
  All 11 now read `RC`.
- The 9 intel-dashboard section cards (`projections`/`sales`/`labor`/`service`/`controls`/`fob`/
  `digital`/`radar`/`leaderboard`) — each was `borderRadius: 8` on its outer wrapper. All 9 now
  read `RC` (a single `sed` pass, safe because all 11 occurrences of the exact substring
  `border:'.5px solid var(--bdr)',borderRadius:8,overflow:'hidden'` in the file were these cards
  plus the Intelligence Summary card and one dead/unused `SecCard` helper — verified by grep
  before running it, not assumed).
- The Intelligence Summary card (`district` pulse / radar section) — same treatment; its own
  bespoke 2-line gold-gradient header is **unchanged** (still a deliberate, different idiom from
  the other 8 section headers, same reasoning the 2nd pass recorded), only the card's own corner
  radius moves onto the shared token.
- `VisitReadinessTile`'s local `18` hardcode (3rd pass) now reads the same `RC` token instead of a
  bare number — the flagged inconsistency is resolved, not just re-hidden: it is no longer an
  outlier next to its 10 sibling cards, and a future radius change is one line in `meridian.css`,
  not N greps.

This is the real decision point 3 in the dispatch brief asked for: reuse the closest existing token
(no — `--r`/`--rl` are a full step smaller and already own ~90 other panels), add a genuinely new
one defined consistently (yes — `--rc`, one definition, mode-independent, documented in both
`meridian.css` and at its `at-a-glance.js` use site), not a hybrid of local hardcodes.

### Decision 2 — the card-header shape

The 2nd pass gave the 9 intel-dashboard section headers a real structural upgrade: an icon chip
(`var(--adim)` tint) in place of a bare emoji, a colored left accent bar (`var(--amber)`), and (via
`tileHead()`) a nav-arrow chip + collapse button. The 11 front-door tiles, read again this pass,
**still had the original pre-2nd-pass header shape** — a bare emoji `<span>`, a plain two-line div
(bold title + muted subtitle), no accent bar, no icon chip. This is exactly the kind of inconsistency
"redesign the whole thing" is asking to fix: two visually different header languages on the same
page, for what is conceptually the same "card with a header" idiom at two different information
densities (single-line label vs. two-line title+subtitle).

**Decision: one shared header renderer, `cardHead()`** (module-level function in `at-a-glance.js`,
not exported — this redesign's blast radius is this one file, so a local function is the right
call, same reasoning the 2nd pass used for not touching shared `PersonBadge.js` infra that other
panels also depend on). `cardHead({icon, title, subtitle, onClick, extra, hoverTitle})` renders the
icon chip + left accent bar + title, and — when `subtitle` is given — the two-line title/muted-
subtitle shape the front-door tiles need (`subtitle` can be a plain string or an array of nodes,
e.g. `[freshnessDot(ds,'onHand'), 'Last 3 days · …']`, covering the 2 tiles whose subtitle already
embedded a live freshness dot). `extra` is trailing nodes (a `StatusPill`, a day/week toggle, the
collapse button) — same contract `tileHead()` already had.

`tileHead()` (the 9 section headers' own header builder, still defined inside the `AtAGlance`
component since it closes over `collapsedSecs`/`collBtn`) now **delegates to `cardHead()`** instead
of hand-rolling the identical icon-chip/accent-bar markup a second time — this is CLAUDE.md's
"check whether a helper exists before writing one" rule applied to this dispatch's own new code: an
11th near-copy of the header markup would have been exactly the kind of duplication that rule
exists to prevent, even though the "helper" in question is one this same pass is introducing. One
render path now backs both header families, so they cannot visually drift apart again the way the
11 front-door tiles drifted away from the 9 section headers after the 2nd pass.

All 11 front-door tiles' `head` definitions were rewritten to call `cardHead()` — a real markup
restructure (new DOM nodes: icon-chip div, accent-bar border, in several cases a `hoverTitle` where
the original div carried a `title=` tooltip attribute that `cardHead()` needed a named prop for to
preserve), not a style-only recolor.

### Smaller structural polish, same pass

- **Front-door tile grid gap, 10 → 14px** (the `display:'grid'` wrapper around the 11 tiles) —
  closer to the mockup's own 20px KPI-row gap, read down to fit this grid's real density (up to 11
  tiles, not the mockup's 2–3 per row).
- **Store Leaderboard's `StoreRow`, radius 5 → 8px**, and its thin progress bar **3px tall/2px
  radius → 4px tall/3px radius**. The green/red top-3/bottom-3 background tint — the real grouping
  signal the 3rd pass correctly refused to replace with a thin top-border — is **unchanged**; only
  the corner rounding and bar thickness move toward the mockup's softer, slightly thicker-bar
  language.
- **Action Checklist row radius, 5 → 8px.** Same reasoning: the red/amber priority tint is
  unchanged, only the corner rounding changes.
- **Full-width exception/alert banners are deliberately NOT boxed into a card.** Scanner Pulse,
  Today's Movers, and the "Showing auto-synced QSRSoft data" notice all render as edge-to-edge
  strips (no border-radius, full panel width) both before and after this pass. This is a genuine
  different idiom from a discrete card (a banner spans the full content width and is meant to read
  as "something overlaid on the page," not "one tile among many"), not an oversight — the mockup
  itself has no equivalent of a dense multi-source dashboard's exception banner to compare against,
  so this is a judgment call, named here rather than silently defaulted.
- **The hero header's two `rgba(255,255,255,.18)` sites were checked, not converted.** The
  CLAUDE.md white-alpha rule exists because white-alpha over a *light, theme-driven* surface is
  dead-identical to that surface — these two sites sit on the hero's own hardcoded
  `linear-gradient(135deg,#090e18 …)` background, which is **always dark regardless of theme or
  color mode** (the same deliberate, already-reviewed exception the 2nd pass's write-up names for
  this hero). White-alpha over a constant near-black pixel is a deterministic, always-visible
  lighten — not the bug class the ratcheting test (`light-mode-white-alpha.test.js`, ceiling 40)
  guards against, and both sites already counted toward that ceiling before this pass (confirmed by
  grep; the count is unaffected by this dispatch). Converting them to a theme token would risk the
  opposite bug (a light-mode token making the chip near-white, with the chip's own hardcoded white
  text becoming invisible against it) for no real gain, so they're left as-is, named here instead of
  silently skipped.

### What did NOT change

The already-reviewed-and-declined idioms from the 3rd/4th passes stand, re-confirmed rather than
re-litigated: the Day/Week and Rule-Based/AI toggles and the Leaderboard's own metric tabs (each
option its own always-filled chip, a different idiom from `CapsuleToggle`/`SegmentedPills`, not a
variant of either); the one real `<table>` (District Projections) already stripes and scrolls
horizontally; `NeedsYouTodayTile`/`TrackingToPlanTile`/`ManualPullTriggersTile`'s "no hero number,
no text badge to convert" findings. No tile's underlying data logic, hooks, computed values, nav/
deep-link wiring, or RBAC/`accessible_locs` scoping was touched — every edit this pass made is
presentation-only (a `card`/`head` definition, a radius literal, a gap/padding number).

### Test fallout and fix

3 tests broke, all for the same reason: a loose `header.closest('div[style*="surf2"])')` ancestor
selector (`dispatch-aag-viewas-scope-2026-11-11.test.js` ×2, `home-visit-readiness-tracking-to-
plan.test.js` ×1) that used to find the outer card (2–3 DOM levels up from the title text) now
matches `cardHead()`'s own header bar — which also sets `background:'var(--surf2)'` (for the
unified header look) and, on the title `<div>`, `overflow:'hidden'` (for ellipsis truncation on a
narrow tile) — one or two levels too shallow, well short of the real outer card. Fixed by
re-targeting the selector at `div[style*="2a2f3a"]`, the outer card's own hardcoded fallback hex
(`border:'.5px solid var(--bdr,#2a2f3a)'`), which `cardHead()` never writes and so stays unique to
the one div these tests actually need. The scoping/wiring logic each test checks (View-As-Role
store scoping, the verdict-line nav click) is unaffected — confirmed by reading what each test
actually asserts before touching its selector, per CLAUDE.md's "fix the test to match the new
correct output, only when it's presentation, not logic" rule.

### Verification

- `npm run build` clean; eager-payload budget **786.54 KB of 850 KB** (786.56 KB immediately after
  the at-a-glance.js edits, then 786.54 KB after the CSS token addition — both well within the
  unchanged 850 KB budget; these conversions reuse components the entry chunk already loads, no
  new eager dependency).
- Full `npx vitest run`: **1090 test files / 10343 tests, all green** (after the 3-test selector
  fix above — re-run individually first to confirm the fix, then the full suite from clean).
- **Visual verification, not just code review**, per the dispatch's own instruction: `npm run dev`
  + a scratch Playwright/Chromium script (`/opt/pw-browsers/chromium`, headless, `--no-sandbox`;
  no `chromium-cli` available in this environment) mounted the real `AtAGlance` component — not a
  re-implementation — with a mock `ds` (same shape the unit-test fixtures in this file already use:
  `qsrActSummaryRows`/`glimpseRows`/`opsRows`/`laborRows`/`coachingCycles`/`darRows` for 2 real
  store locs) in a standalone scratch HTML/JS pair, since this sandbox's own Supabase credentials
  return zero rows for every tenant table (CLAUDE.md) and the live app would otherwise render only
  its "no data loaded" placeholder. Screenshotted at 1440×1100 (desktop) and 390×844 (phone) in both
  `data-mode="light"` and `"dark"` under the already-default `data-theme="daybreak"`. Confirmed
  directly from the images, not assumed: all 20 top-level cards render the new 18px radius
  consistently (front-door tiles, the 9 section cards, Intelligence Summary); every front-door
  tile's header now shows the icon chip + amber left accent (previously only the 9 section headers
  had this); the Store Leaderboard's top-3/bottom-3 tint and the Action Checklist's priority tint
  both still read correctly with the new 8px row radius; the grid's wider gap reads as more
  breathing room without materially reducing density; dark mode shows no washed-out or invisible
  elements (no white-alpha regression); the phone-width layout collapses to one column per row with
  no horizontal page scroll. The scratch harness (`__aag_preview.html`/`.jsx`, two throwaway shoot
  scripts) was deleted before committing — never part of the diff.

### Net effect

Two file-wide structural decisions (a shared card-radius token, a shared card-header renderer)
replace what would otherwise have been 20 separate local judgment calls, resolving the exact
"painfully a little at a time" pattern the owner named. Every top-level AAG card is now visually
one system — same radius, same header language — where before this pass 9 of 20 had one header
shape and radius value and 11 had another (plus one further local radius hardcode). Tint-as-data
rows (Leaderboard, Action Checklist) keep their tint, restyled only in radius/bar-thickness around
it. Full-width exception banners stay a deliberately separate, un-boxed idiom. No data logic, hook,
nav wiring, or RBAC scoping changed anywhere in the file.

## App top bar — what matched, what didn't, and what was already done (2026-12-10, v6.027)

Owner, after watching the 5 AAG passes land (latest v6.026): **"getting closer! dont forget title
bar"** — the app's own top bar (shell chrome, `src/app/shell.js`), not AAG. This is APP-WIDE
chrome rendered on every panel for every role, a bigger blast radius than any single AAG pass, so
`AppTopbar`/`NotificationBell`/`ProfileMenu` were read end to end before anything changed, and the
real mockup markup (both `project/Main.dc.html` — the spacious employee screen — and
`project/Admin.dc.html` — the dense admin screen, confirmed more analogous to this app's own dense
bar) was read directly rather than trusted from a remembered summary.

**Converted (1 real structural match):**

- **The All/OK/FL location-scope filter** (`AppTopbar`, around the `data-tour='scope-filter'`
  div). Before: 3 independently-bordered buttons, each with its own per-button background/border/
  color (amber tint when active, transparent+muted when not). This is exactly the shape
  `src/components/PersonBadge.js`'s own `CapsuleToggle` doc comment calls out as a DIFFERENT idiom
  from — not the mockup's segmented-pill shape. The mockup's real segmented toggle — read off BOTH
  `Main.dc.html`'s Desktop/Mobile switch and `Admin.dc.html`'s Employee/Admin switch, confirming the
  spec is a genuine constant and not a page-density artifact — is one `background:#f5f5f5;
  border-radius:11px;padding:4px` outer capsule holding borderless buttons
  (`padding:7px 13px;border-radius:7px;font-size:12.5px;font-weight:800`), the active one solid
  `#0a0a0a`-filled with white text. That is `CapsuleToggle`'s existing, already-shipped
  implementation byte-for-byte (it already maps `#f5f5f5`→`var(--surf2)`,
  `#0a0a0a`/white→`var(--text)`/`var(--surf)`, checked against all 8
  `html[data-theme][data-mode]` blocks when it was first built for Time Off). So this converts by
  reusing the existing component, not writing a second one, per CLAUDE.md's "check whether a
  helper exists before writing one." The wrapping `div` (the `data-tour='scope-filter'` hook
  `OnboardingTour.js` depends on, and the `marginRight` spacing) is unchanged — only the pill
  markup inside it changed. Verified the hook survives: `onboarding-tour-anchors.test.js` and
  `onboarding-tour.test.js` both still pass unmodified (they check for the attribute's presence,
  never the markup inside it).

**Shared-styling fix, not a visual change (the 5th AAG pass's "fix the helper once" technique,
tried here too):**

- **`circleToggleStyle()`**, a new small module-level helper in `shell.js`. `NotificationBell`'s
  toggle button, the settings gear button, and `ProfileMenu`'s avatar toggle each hand-rolled their
  own near-identical `{width:26,height:26,borderRadius:'50%',border:'.5px solid var(--bdr)',
  background:'var(--surf2)',cursor:'pointer',display:'flex',alignItems:'center',
  justifyContent:'center',flexShrink:0}` — a 2026-12-08 audit's own comment already said these
  three were "restyled to match ... exactly," but that match was three separate copies, not one
  source. `circleToggleStyle(extra)` returns the shared base merged with each site's own small
  difference (`color`/`fontSize`/`fontWeight`/`position:'relative'` for the bell's badge). This is
  a pure object-merge refactor — every site's computed style is unchanged, confirmed by diffing the
  literal property lists before and after — so there is nothing for it to visually regress, and the
  three can no longer drift apart one at a time the way they apparently already had to need that
  2026-12-08 audit in the first place.

**Checked against the real mockup spec and deliberately left alone, reason recorded in the code at
each site:**

- **`NotificationBell`'s own chip shape.** The mockup's bell is a 38×38 **rounded square**
  (`border-radius:10px`), not a circle. Converting just this one button would UNDO the 2026-12-08
  audit's own deliberate result — that audit explicitly restyled the settings gear "to match
  `NotificationBell`'s/`ProfileMenu`'s own 26×26 **circular** toggle exactly." Making the bell alone
  square would trade a small mismatch against an outside mockup for a bigger, more visible one
  inside this bar's own icon-button family, which is the wrong trade. Left as a circle.
- **`NotificationBell`'s unread badge.** The mockup's is a bare 8px dot with no number. This app's
  badge renders the real unread count (capped at "99+") — strictly more informative, not a
  regression to "fix" by collapsing it to a dot. Left as a count badge.
- **The bare view-title text** (plain 13px amber text, no card/chip, no `Eyebrow`/`PageTitle`
  treatment). This is one line sharing a 44px-tall bar with the week label and every right-side
  action. `Eyebrow`+`PageTitle` is a two-line shape; going two-line here would either double the
  bar's own height (room none of its siblings have) or force the title down to illegibly small to
  stay one line — for a label that already reads clearly as plain text. Same reasoning the AAG 2nd
  pass recorded for not forcing `PageTitle` onto the AAG hero title's own different shape. Left as
  plain text, with the reasoning recorded as a comment at the exact spot in `shell.js`.
- **The logo/wordmark question** (dispatch brief's own open question: does a lockup like
  `Admin.dc.html`'s 34×34 icon chip + 18px/900 wordmark already exist anywhere in the shell?). It
  does — **already shipped, in `AppSidebar`, not `AppTopbar`**: a 30×30 `var(--amber)` icon chip
  with an "M" glyph, next to the "Meridian" wordmark (13px/700) and the district name below it.
  Structurally the same icon-chip-next-to-bold-wordmark idiom the mockup carries, just living in
  the sidebar rather than the top bar (this app's nav rail IS the brand-identity surface; the top
  bar carries contextual page info instead). Re-deriving a second lockup inside `AppTopbar` would
  be a duplicate, not a fix — left untouched, documented with a comment at the sidebar's own logo
  block confirming it's the same thing, not a gap.

**Not touched, per the dispatch's own scope:** `panel-registry.js`, any panel other than the three
named above, the mobile-overflow fix itself (`overflowX:'auto'`/`minWidth:0` on the right-actions
group — unchanged; re-verified it still holds with the wider `CapsuleToggle` control inside it, see
Verification below), and the `data-tour='scope-filter'`/`'bell'` hooks `OnboardingTour.js` depends
on (both still present, both still pass their tests).

### Verification

- `npm run build` clean; eager-payload budget **786.54 KB of 850 KB**, flat against v6.026's
  786.54 KB — `CapsuleToggle` is a component already loaded by the eager entry chunk (via other
  eager imports), so this adds no new eager dependency.
- Full `npx vitest run`: **1090 test files / 10343 tests, all green**, no test changes needed —
  none of the existing topbar/onboarding tests assert on the scope-filter pills' internal markup,
  only on the wrapping `data-tour` hook and the right-actions group's own overflow styles, both
  unchanged.
- **Visual verification, not just code review.** A scratch Playwright/Chromium harness
  (`/opt/pw-browsers/chromium`, headless, `--no-sandbox`) mounted the REAL `AppSidebar` +
  `AppTopbar` components (not a re-implementation, same reasoning the AAG 5th pass used) at
  1440×900 (desktop) and 390×844 (phone), `data-theme="daybreak"`, both `data-mode="light"` and
  `"dark"`. Confirmed directly from the images: the scope filter renders as one rounded capsule
  with a solid dark-filled active option in light mode and a solid white-filled active option in
  dark mode (both legible, no washed-out/invisible state — the token mapping inverts correctly);
  the bell/settings/profile circles render identically to before (no visual regression from the
  `circleToggleStyle()` refactor). **Mobile-reachability check, specifically:** at 390px width the
  right-actions group still overflows its own box (as designed) with the bell/settings/profile
  icons initially scrolled past the right edge; scrolled that group's own `scrollLeft` to its
  `scrollWidth` programmatically and re-measured — the Account (`ProfileMenu`) button's bounding
  rect then lands fully inside the 390px viewport (`right: 382.5`), confirming the 2026-11-10
  mobile-reachability fix still holds with the new, slightly wider `CapsuleToggle` control sharing
  that same scrollable row. Scratch harness files (`__topbar_preview.html`/`.jsx`,
  `__shoot*.mjs`) deleted before committing — never part of the diff.

### Net effect

One real, non-forced structural conversion (the scope filter, onto an existing shared component
rather than a new one), one shared-chrome extraction that removes duplication without changing any
pixel, and three honest declines with the mockup-vs-existing-decision reasoning recorded at each
site rather than silently skipped. The sidebar's own logo/wordmark lockup was confirmed to already
exist and already match the idiom, so nothing needed to be added there. No data-fetching, RBAC/
permission gating, or nav wiring touched anywhere in this pass.

## "Four Decks" home screens — what converted, what didn't, and what's flagged for the owner (2026-12-10, v6.031)

Target: `src/views/curated-home.js` (the daily landing screen most roles see first after login,
including its own generic Checklist/Bullets/Narrative branch) and the 5 format components it
dispatches to — `game-plan-view.js` (GM/SM/AM/DM), `patch-plan-view.js` (DO/OM/Area Supervisor),
`bridge-view.js` (District/VP/Owner/Admin), `operator-ledger-view.js` (self-identified Operator),
and `shift-scoreboard-view.js` (SM/AM/DM shift-level, a 5th dispatched format alongside the 4
named "Decks" — included since `curated-home.js` dispatches to it the exact same way, confirmed by
grepping its own `FORMATS`/import list before scoping this pass). No owner live-feedback loop
running this pass (owner signed off for the evening) — per the dispatch's own instruction, this
stayed a bounded opportunistic pass, not an AAG-5th-pass-style from-scratch redesign.

All 6 files were read in full before any change — this surface had zero Daybreak component
imports going in (confirmed: grepping `at-a-glance.js`/`shell.js`-style Daybreak names against
these 6 files returned nothing before this pass).

**Converted (2 genuine `Eyebrow`+`PageTitle` matches):**

- `curated-home.js`'s own generic Checklist/Bullets/Narrative header (the `altitudeLabel + ' view'`
  line + `'Today's focus'` line, rendered when no altitude-specific Deck format is active). A
  small uppercase context line directly above a big bold title, in that exact order — the precise
  pairing every real `h(Eyebrow` call site in the whole codebase already uses (verified by
  grepping every one before converting, not assumed: every single site is immediately followed by
  `h(PageTitle`). `size:20`/explicit `color` preserve the card's own existing sizing/color, the
  same backward-compatible props the AAG hero-title conversion added to `PageTitle` for exactly
  this reason.
- `shift-scoreboard-view.js`'s own card header ("Shift Scoreboard" eyebrow + store name title) —
  same shape, same reasoning. `size:18`.

Both conversions were checked against their own tests first: `curated-home-panel.test.js` and
`curated-home-shift-scoreboard.test.js` both assert on `container.textContent` (e.g. `toContain('Store
view')`, `toContain('Shift Scoreboard')`), never on the exact DOM tag or inline style — `Eyebrow`/
`PageTitle` still render that same text as a `<div>`'s children, so both pass unchanged.

**Flagged for the owner, not converted (a genuine shape match blocked by color, not shape):**

- `curated-home.js`'s `formatPicker` (Game Plan / Shift Scoreboard / The Patch / The Bridge / The
  Ledger / Checklist-or-Bullets-or-Narrative) and its smaller sibling `dataViewPicker`
  (Checklist/Bullets/Narrative). Structurally these ARE `CapsuleToggle`: one shared neutral pill
  container, borderless buttons, only the active one filled — not the "each option its own
  always-filled chip" idiom AAG's write-up declined elsewhere (verified: the container itself
  carries the background, inactive buttons are `transparent`, matching `CapsuleToggle`'s
  contract, not the AAG-declined one). What blocks a real conversion is color: `CapsuleToggle` is
  hardcoded to the mockup's literal black/white active fill (`var(--text)`/`var(--surf)`, no tone
  prop), while both of these pickers deliberately fill their active chip with
  `var(--gold,#f5bc00)` — this app's real, shipped brand accent (CLAUDE.md: "Accent #f5bc00
  (McDonald's gold)") — used consistently as the "this one is selected" cue in both pickers.
  Grepped the whole codebase for this exact gold-active-fill shape before deciding: it appears
  nowhere outside these two call sites, so it is not a second widely-established idiom to defer
  to, but forcing `CapsuleToggle` on would silently swap the brand-gold selection cue for black/
  white here while every OTHER "what's selected" cue in this same file (`scopeTag`'s amber
  border) stays gold — a real, visible regression, not a tidy-up — and converting only one of the
  two identical siblings would create a NEW mismatch between them that doesn't exist today.
  Recorded directly in the code at both call sites rather than decided silently either way. Two
  honest options for the owner, neither taken here: (a) add an optional tone/accent prop to
  `CapsuleToggle` so a caller can request the gold fill without losing the shared component, or
  (b) treat this gold-pill selector as this file's own established idiom (same status
  `PanelControls.js`'s bordered-amber-pill already has) and leave it alone.

**Checked, deliberately NOT converted, reason recorded as a code comment at each site (not just
here):**

- **No `Avatar` conversions anywhere in this file-family.** Every row across all 6 files is
  per-store or per-operator-GROUP — `operatorGroups()` (`constants.js`) maps an operator-group
  name to a list of store locs, a franchise/business entity, never an individual person (checked
  directly before deciding, not assumed). `operator-ledger-view.js`'s `PeerBar` ("You" vs. an
  operator name) is the closest-looking candidate and is still a business-entity comparison, not
  a person row. Same finding the AAG and Task Queue write-ups already recorded for their own
  files — this whole "Four Decks" family inherits it too.
- **~15 standalone small-uppercase section labels** ("Patch Standings", "Your patch, right now",
  "Needs you today", "By state, right now", "Who needs coaching this week", "Needs attention
  today", "Where you stand among the operators", "Your regions, right now", etc., across
  `patch-plan-view.js`/`bridge-view.js`/`operator-ledger-view.js`) were checked against `Eyebrow`
  and declined as a group, with one comment recorded in `patch-plan-view.js` covering the
  pattern and shorter pointer-comments in the other two files. Grepped every real `Eyebrow` call
  site in the codebase first: every one is immediately followed by `PageTitle` — `Eyebrow` is
  always the small half of a two-line eyebrow-then-title PAIR, never used standalone. These
  labels are a different, already-established idiom (a standalone section/card header with a
  map, list, or number following it, never a bold title) used identically ~15+ times across this
  whole file-family — converting them to a bare `Eyebrow` with nothing paired after it would be a
  usage this component has never been asked to do anywhere else in the codebase, exactly the
  "force a shared component onto a different shape" this dispatch's discipline warns against.
- **The 4 main screen headers** (`game-plan-view.js`'s greeting line, `patch-plan-view.js`'s "Your
  Patch", `bridge-view.js`'s "The Bridge", `operator-ledger-view.js`'s scope-label line) — each a
  bold title FIRST, then a plain (non-uppercase) live stats sentence second. This is the INVERSE
  order from `Eyebrow`+`PageTitle` (small-then-big), not a re-sizing of the same shape, and the
  second line is a live, changing sentence ("Durant · Tue, Dec 10 · 2 flags"), never a fixed
  context label the way every real `Eyebrow` call site is — forcing it through `Eyebrow` would
  also uppercase a live sentence, a real readability regression, not a tidy-up. One comment
  recorded in `game-plan-view.js` covers all 4 (same shape, same reasoning).
- **`PriorityCard` (`game-plan-view.js`) and `TodaysPatternCard` (`bridge-view.js`)** — their
  "small uppercase label above a big bold `<h2>`" shape looks close to `Eyebrow`+`PageTitle` at a
  glance but fails on three real, independent differences: the label is SEVERITY-colored
  (crit/amber/good), which `Eyebrow`'s fixed `var(--text3)` can't represent; the title uses a
  responsive `clamp(17px,2.6vw,21px)` size at weight 700 (`PageTitle`'s `size` prop takes a plain
  px number, not a clamp() string, and stretching it for one caller would be prop-per-caller
  creep); and it's a semantic `<h2>`, while `PageTitle` always renders a `<div>` (a real, if
  small, heading-semantics regression to swap). One comment, two sites.
- **`StatTile` (`curated-home.js`) and `MetricTile` (`shift-scoreboard-view.js`)** — label+number
  stat cards (the AAG-declined "stat card" idiom, not `StatusPill`/`Eyebrow`): the label is
  severity-colored or paired with a colored NUMBER rather than a bold title, so neither a pill
  nor an eyebrow-title pair applies without dropping real information.
- **Per-row severity dots** (`patch-plan-view.js`'s `NeedsAttentionList`/`TerritoryMap`) — bare
  colored dots with no label text beside them to put inside a `StatusPill`; the row's own name/
  `why` text already carries the reason. Same "would mean inventing a label the markup doesn't
  have" reasoning the AAG 4th pass used for `ManualPullTriggersTile`'s own bare dot.
- **Store-identity chips** (`curated-home.js`'s `ItemCard`) and **the View-As-Role `scopeTag`
  badge** — pill-shaped, but identify a STORE or a simulated scope, never a good/warn/crit/muted
  state; `StatusPill`'s tone enum has nothing real to map an identity tag onto (same reasoning
  Task Queue's `TypeBadge`/`CategoryBadge` write-up used), and `StatusPill` also forces
  `textTransform:'uppercase'`, which would turn "Durant" into "DURANT" for no reason.
- **`WeekLegend` (`game-plan-view.js`)** — a static 3-entry legend (dot + plain text, never a
  pill background) explaining what the week-bar colors mean, not a status badge on a specific
  row. Different, already-established "legend key" idiom.
- **The "reviewed" toggle (`game-plan-view.js`'s `ActionsCard`)** — checked against `IconButton`
  and declined: `IconButton` is a circle that fires a one-shot action; this is a rounded-SQUARE
  checkbox (a deliberate checkbox metaphor) whose fill toggles to reflect PERSISTED state across
  renders — different shape, different semantics, not a variant of the same component.
- **Panel contract:** already compliant. `curated-home` is `route:true` in `panel-registry.js`;
  the one modal in this family (`SpotCheckRulerModal`) already uses `ModalShell`, no hand-rolled
  backdrop anywhere; no `<table>` element anywhere in these 6 files, so no wide-table mobile-
  scroll fix is needed; no `rgba(255,255,255,X)` hardcodes found (grepped all 6 files). Nothing
  to fix opportunistically here.

**Net effect:** 2 real, non-forced structural conversions reusing existing components exactly as
built for the AAG hero-title case; 1 genuine shape-match blocked by a missing color-tone option on
`CapsuleToggle`, flagged for the owner rather than decided unilaterally either way; roughly a
dozen other checked candidates declined with the specific reason recorded as a code comment at
each exact spot, not only here. No data-fetching, RBAC/`accessible_locs` scoping, or nav/drill-
through wiring touched anywhere in this pass — every edit is a header/label render change.

**Verification:** `npm run build` clean; eager-payload budget **786.52 KB of 850 KB** (v6.030's
baseline was 786.54 KB — effectively flat; both conversions reuse `Eyebrow`/`PageTitle`, already
loaded by the eager entry chunk via `at-a-glance.js`'s own prior use of them, so neither adds a
new eager dependency). Full `npx vitest run` green, **1091 test files / 10348 tests** (one
expected, unrelated failure along the way — `changelog-latest-sync.test.js` flagged
`changelog-latest.js` as stale after this version's own changelog entry was added; fixed by
running `node scripts/gen-changelog-latest.mjs --write`, then re-confirmed green on a second full
run). **Visual verification, not code review alone:** `npm run dev` + a scratch Playwright/
Chromium harness (`/opt/pw-browsers/chromium`, headless, `--no-sandbox`) mounted the REAL
`CuratedHomePanel` (`role:'gm'`, `ds:{}`, clicking through to its Checklist/Bullets/Narrative
branch, the same recipe `curated-home-panel.test.js` already uses) and the REAL
`ShiftScoreboardFormat` — not reimplementations — at 1440×1400 (desktop) and 390×1400 (phone),
`data-theme="daybreak"`, both `data-mode="light"` and `"dark"`. Confirmed directly from the
images: both converted headers render the small-uppercase-eyebrow-then-bold-title shape
correctly in all 4 combinations, no washed-out or invisible text in dark mode, no horizontal
overflow at phone width, and the flagged gold-active-fill format/data-view pickers render exactly
as described (a shared neutral pill with one solid gold-filled active chip), visually confirming
the CapsuleToggle finding above. One benign `404` console message (an unrelated static asset, not
from either converted component). Scratch harness files (`__daybreak_harness.jsx`,
`__daybreak_verify.html`, a throwaway shoot script) were deleted before committing — never part
of the diff.

## At A Glance, 6th pass — the hero rewrite (2026-12-10, v6.033)

Owner, after seeing the hero still didn't match the mockup following the 5th pass's full
card-level redesign: **"i want the app to look as close as possible, preferably match the mockup,
that's how much i like it. Please make sure this is done right!"**, and when told a complete
rewrite might be needed: **"I will remind, if a complete re-write of it is needed, do that.
Whatever fixes it for now and into the future."** Explicit authorization to fully rewrite the
"WELCOME HEADER" block specifically (not the rest of At A Glance, already done) if that's what it
takes.

The whole block (`src/views/at-a-glance.js`, search `// ── WELCOME HEADER`) was read in full
before any change, same discipline as every prior pass. It rendered: a title row (`PageTitle` +
info icon + greeting, date-range chip + export/print controls) and a state-comment row
(severity-colored comment text + Rule-Based/AI Narrative toggle, a data-freshness line, a
sales-reconciliation badge) — all inside a container hardcoded to
`linear-gradient(135deg,#090e18 0%,rgba(10,18,40,.98) 100%)`, a background that never changes
with theme or color mode. Every prior Daybreak pass on this file (2nd through 5th) explicitly
reviewed this exception and left it alone on the reasoning that it's "always dark regardless of
theme" — which is also why its own text needed a SECOND, parallel system of hardcoded white-alpha
patches (a 2026-12-10 stopgap fix for the greeting, plus 2 older badge backgrounds) just to stay
legible against it. That reasoning is the opposite of what the real mockup is: a light-first,
theme-driven surface, same as this app's own shipped default (CLAUDE.md: "LIGHT is the shipped
default; dark is a selectable mode") and every other Daybreak-converted surface in this app.

### The hero-identity decision

Three options were considered, not defaulted into:
1. A plain `var(--surf)` card, identical to the content below it.
2. A new invented tint (a gradient, a tinted accent wash) with no existing precedent.
3. `var(--surf2)` — the same elevated-bar tier `cardHead()` already uses for the 9 intel-dashboard
   section headers rendered immediately below this hero, and that the App top bar (v6.027) also
   treats as its own chrome tier.

**Decision: option 3.** It reuses a tier this redesign already established as "this is a header
bar, not body content" everywhere else on this exact page, so the hero reads as visually distinct
from the scrolling content beneath it (still a real "hero" identity, not flattened into
indistinguishability) without introducing a fourth visual idiom into a page that already has
`var(--surf)` cards, `var(--surf2)` header bars, and full-width un-boxed exception banners. It
also inverts correctly in dark mode automatically — unlike the gradient it replaces, which was
hardcoded specifically BECAUSE it couldn't invert.

The amber `PageTitle` color and the 36px icon chip (`var(--adim)` background, `cardHead()`'s own
icon-chip vocabulary scaled up from 24px to 36px for a page-level hero rather than a section card)
are the other half of the hero's identity — both already real theme tokens, so neither needed to
change when the background did; the amber title was never actually a contrast hack dependent on
a black background, it's this app's brand accent and reads correctly on `var(--surf2)` in every
one of the 8 `html[data-theme][data-mode]` blocks too.

### What converted, and why

- **The greeting and AI Narrative comment text** — the 2026-12-10 stopgap's own
  `rgba(255,255,255,.92)`/`.6` patches, needed only because the surface behind them was
  hardcoded dark. Undone, not preserved, per this dispatch's own explicit instruction:
  `var(--text2)`/`var(--text3)`/`var(--text)` are correct again now that the surface is a real
  token.
- **The date-range chip** — was `rgba(255,255,255,.18)` background / `#fff` text on a 4px
  rounded rect; now `var(--surf3)`/`var(--bdr)`/`var(--text2)`, rounded into a true 999px pill
  matching the mockup's own chip shape. Stays a plain chip, not a `StatusPill` — it carries a
  period LABEL, not a good/warn/crit state, same "identity tag, not a status" reasoning the Task
  Queue and Four Decks passes already used for their own non-severity pills.
- **The Rule-Based/AI Narrative toggle → `CapsuleToggle`.** Was two individually-styled buttons,
  each with its own `rgba(255,255,255,.18)`-inactive / `rgba(245,158,11,.35)`-active background
  pair. Structurally this already WAS `CapsuleToggle`'s exact shape (one shared container,
  borderless options, only the active one filled) — it just couldn't be built on the shared
  component before, since nothing in this header had access to real tokens. Converted using
  `CapsuleToggle`'s own default `var(--text)`/`var(--surf)` active fill rather than inventing a
  one-off amber variant: that pair is the one already checked across all 8 theme/mode blocks for
  real contrast when the component was first built (its own `PersonBadge.js` doc comment), and
  it's the same fill the App top bar's scope-filter conversion (v6.027) already uses immediately
  above this view — reusing it keeps this toggle visually consistent with that one instead of
  adding a third, unverified "selected" color onto the same page.
  **Correction, measured before starting:** the dispatch brief for this pass claimed
  `CapsuleToggle` "now also takes optional `activeBg`/`activeFg` props, added today." Checked
  directly against `src/components/PersonBadge.js` (both the working tree and `origin/main`)
  before writing any code — **false, as of this session start; no such props exist.** Not added
  in this pass either: nothing here ends up exercising them (the toggle uses the component's
  existing default fill, deliberately — see above), and an unused, unexercised prop addition is
  the same "add an affordance that isn't needed" this redesign's own discipline argues against
  elsewhere. The real named use case for such a prop (`curated-home.js`'s gold-filled
  format/data-view pickers, flagged for the owner in the Four Decks write-up above) is still open
  and still unresolved by this pass — a future dispatch that actually wires a caller to a custom
  fill should add the prop then, exercised, not here, speculatively.
- **The sales-reconciliation badge → `StatusPill`.** A genuine good/warn two-tone fit (reconciled
  vs. diverged is exactly the concept `StatusPill` exists for), previously hand-rolled with its
  own hardcoded `#10b981`/`#f59e0b` pair. `StatusPill` gained an optional `title` passthrough
  (`src/components/PersonBadge.js` — `undefined` by default, forwarded straight onto the span;
  every other call site passes none and is unaffected) so the real multi-line DAR-vs-Ledger
  reconciliation detail isn't lost converting it. The embedded `✓`/`⚠` characters stay in the
  label text itself (not wired to `StatusPill`'s separate `icon` prop, which only knows
  `check`/`clock`/`x` — the warn case has no warning glyph in that set, and splitting the existing
  `⚠` out of the label just to partially use the icon prop would be a regression for no gain).

### What was deliberately left alone, with reasons

- **`ruleComment.color`'s and `ageClr`'s own hardcoded hex values** (`#10b981`/`#f59e0b` in
  `ruleComment`, a bare `#10b981` in `ageClr`) — both are computed OUTSIDE this header block,
  shared with the printed report (`buildAtAGlancePrintHtml`) and memoized with several
  dependents. Changing them would be a business-logic/shared-state edit, not a presentation
  change to the header markup itself, and is out of this dispatch's explicit scope ("no
  data-fetching, computation, or business logic should change"). Left exactly as they render
  today; a future pass that wants every color in this computation chain on real tokens should
  treat that as its own, separately-scoped dispatch.
- **#225's scroll-collapse behavior** (22px → 14px title, hiding the icon chip/info icon/greeting/
  comment row past 60px of scroll) — kept exactly as it was, deliberately: it's a real,
  independent UX win (more room for data once scrolled past the greeting) that has nothing to do
  with the background-color problem this pass fixes. Verified by screenshot (see below) that the
  collapsed state still reads as an intentional compact header, not a broken one, now that the
  surface behind it is a token instead of a gradient.
- **The data-freshness line** ("● Data: …") — stays plain text with a colored bullet, not wired
  through `freshnessDot()` (the small per-STREAMS-entry dot this file already has, used in 2 other
  tiles' subtitles) — `ageClr`/`dataAge`/`latestLab` are a different, pre-existing computed value
  keyed off the worst of several streams, not one named `STREAMS` entry `freshnessDot` expects;
  swapping the underlying data source would be a computation change, not a presentation one.

### Verification

- `npm run build` clean; eager-payload budget **786.55 KB of 850 KB**, flat against the prior
  baseline (786.52–786.56 KB across the last several passes) — `CapsuleToggle`/`StatusPill` were
  already eagerly loaded by this exact view before this pass, so neither adds a new eager
  dependency.
- Full `npx vitest run`: **1091 test files / 10348 tests, all green**, both before this pass's own
  test-selector fix (confirming the baseline) and after (confirming the fix). One test needed a
  presentation-only selector widen, not a logic change:
  `finding-sales-ledger-prodsales-phantom-field-2026-12-02.test.js`'s `findIndicator()` queried
  `container.querySelectorAll('div')` specifically; converting the sales-reconciliation badge from
  a `<div>` to `StatusPill` (a `<span>`) meant that selector no longer found it. Widened to
  `querySelectorAll('div, span')` — the assertions themselves (`textContent`, `.title`) are
  unchanged and still pass against the real converted markup, since CSS `textTransform` doesn't
  alter `textContent` and the new `title` passthrough carries the exact same tooltip string as
  before.
- `light-mode-white-alpha.test.js`'s ratchet lowered **43 → 38** — measured directly both before
  and after (`grep -rEo "rgba\(255,\s*255,\s*255" src --include="*.js" --exclude-dir=__tests__
  --exclude-dir=changelog --exclude=changelog-latest.js | wc -l`): 43 immediately before this
  pass's edits, 38 immediately after, a drop of exactly 5 — the greeting (×2), the AI Narrative
  text, the date chip, and the toggle's background pair, the same 5 sites this header carried.
  (Worth recording as its own small lesson: the first draft of this pass's own code comments
  described the removed hardcodes by spelling out the literal string `rgba(255,255,255,X)`,
  which the same grep-based ratchet then counted as 4 NEW matches — comments aren't excluded from
  that scan, only `__tests__`/`changelog`. Reworded to describe the pattern without typing the
  literal digit sequence before the final count was taken; the lesson for next time is to check a
  ratchet's exact scan scope before writing prose near it, not just before writing code.)
- **Visual verification, not code review alone**, per the dispatch's own explicit emphasis:
  `npm run dev` + a scratch Playwright/Chromium harness (`/opt/pw-browsers/chromium`, headless,
  `--no-sandbox`; the real executable is at `chrome-linux64/chrome` under the versioned
  `chromium-1243` directory the `chromium` symlink points to, not `chrome-linux` — worth noting
  since it wasn't obvious from the symlink name alone) mounted the REAL `AtAGlance` component —
  not a reimplementation — with a mock `ds` shaped like this file's own
  `finding-sales-ledger-prodsales-phantom-field-2026-12-02.test.js` fixture (two stores, DAR +
  Sales Ledger rows within 2%, so the reconciled-badge path renders) at 1440×900 (desktop) and
  390×844 (phone), `data-theme="daybreak"`, both `data-mode="light"` and `"dark"` — 4 base
  combinations, plus a scrolled screenshot of each (8 screenshots total). Confirmed directly from
  the images, not assumed: no invisible or washed-out text in either mode (the exact bug class
  this pass fixes did not reappear anywhere else in the redesigned header); the greeting, title,
  date chip, toggle, and both comment states are all legible in light and dark; the
  Rule-Based/AI Narrative toggle's active fill correctly inverts (dark-filled-on-light →
  light-filled-on-dark); the sales-reconciliation pill renders in green with its checkmark intact;
  the scroll-collapsed state (scrolled 200px) still looks like a deliberate compact header, not a
  rendering break, in both modes; the phone-width layout wraps the toggle to a second line instead
  of overflowing, with no horizontal page scroll. One benign `404` console message (an unrelated
  static asset, not from any of the converted markup). Scratch harness files
  (`__aag_hero_preview.html`/`.jsx`, a throwaway shoot script) were deleted before committing —
  never part of the diff.

### Net effect

The last hardcoded-always-dark surface on this page is gone, replaced with a deliberately chosen
real token tier that is visually distinct from the content below it without inventing a new
idiom. Two genuine component conversions (`CapsuleToggle`, `StatusPill`) replace hand-rolled
hardcoded-color badges that could only ever have worked against the one background they were
built for; one small, backward-compatible, actually-exercised `StatusPill` prop addition
(`title`) preserves real information that would otherwise have been lost in the conversion. A
claim in the dispatch brief about `CapsuleToggle` already having color-override props was checked
against the real code, found false, corrected here, and NOT acted on speculatively. #225's
scroll-collapse UX and the two computed-color variables that live outside this block
(`ruleComment`, `ageClr`) are both unchanged, on purpose — this was a presentation-only rewrite of
exactly the one block the owner named, not a wider sweep.

## Solid-fill severity pass — "Pastel vs Pop" (2026-12-10, v6.035)

Owner was shown a side-by-side mockup comparing Meridian's current translucent/low-opacity
severity treatment against a solid-fill alternative, built from this app's own real color tokens
(not invented): four real UI pieces (status pills, action-checklist rows, an exception banner, a
person badge) in both Current and Solid Fill, light and dark mode. Verdict, no further design
question open: **"Pop, all day. Looks great."**

Read the mockup (`https://claude.ai/artifact/HgeqnUDQyKXkZvAxdeuQPE`) directly before starting —
its own callout names the exact root cause: `StatusPill` renders colored text on a neutral
`surf3` background rather than a filled badge, and severity rows/banners wash the *whole* element
in an 8%-ish color rather than concentrating saturation into one small element (the pill itself,
or a small chip/bar).

### 1. `StatusPill` — the real fix, and the bug found while making it

The naive fix — reuse the theme's own `var(--good)`/`var(--warn)`/`var(--text3)` directly as fill
backgrounds, text color per the existing `--on-good-fill`/`--on-gold-fill`/`--crit-fill` pattern
from the 2026-11-09 "Today vs Bolder" study (`.badge-crit`/`.badge-warn`/`.badge-ok` in
meridian.css) — was checked with real contrast math across all 10 `html[data-theme][data-mode]`
blocks before writing any component code, per CLAUDE.md's "measure it, don't reason about it" and
"check whether a helper exists before writing one." It fails:

| pair | value | contrast |
|---|---|---|
| `#06231a` on root-default `--good` (#10b981) | 9 of 10 blocks | 6.55:1 ✅ |
| `#1a1200` on root-default `--warn` (#f59e0b) | 9 of 10 blocks | 8.65:1 ✅ |
| `#06231a` on Daybreak-light `--good` (#15803D) | **the DEFAULT theme** | **3.31:1 ❌** |
| `#1a1200` on Daybreak-light `--warn` (#B45309) | **the DEFAULT theme** | **3.70:1 ❌** |

Root cause: `--good`/`--warn`/`--crit` are overridden to darker, text/border-tuned values in
`html[data-theme="daybreak"][data-mode="light"]` only (copied verbatim from the Time Off mockup
when Daybreak was promoted to a real family, 2026-12-06) — a month *after* the "Today vs Bolder"
fill pair shipped against a world where `--good`/`--warn` were uniform everywhere. Daybreak's
promotion to the DEFAULT theme the same day it was promoted means `.badge-ok`/`.badge-warn`
(confirmed via grep: not actually referenced by any live `className` in the app today, only a
same-named but differently-colored static class in two printed-report files) have carried this
exact contrast failure, live, unnoticed, for several days — dormant only because nothing renders
them, not because they're correct. Flagged here, not fixed — out of this dispatch's scope (those
two classes), but worth the owner knowing about if anything ever does start using them.

**The fix:** `StatusPill` now reads from new fixed, theme-independent tokens
(`--good-fill`/`--warn-fill`/`--muted-fill`, alongside the pre-existing `--crit-fill`) — same
`-fill` move `--crit-fill` already made in 2026-11-09, for the exact same reason, just not yet
applied to `good`/`warn`/`muted`. Values and their measured contrast against the paired
`--on-*-fill` text color:

| tone | fill | text | contrast |
|---|---|---|---|
| good | `--good-fill` #10b981 | `--on-good-fill` #06231a | 6.55:1 |
| warn | `--warn-fill` #f59e0b | `--on-gold-fill` #1a1200 | 8.65:1 |
| crit | `--crit-fill` #e11d48 (pre-existing) | `--on-crit-fill` #fff | 4.70:1 |
| muted | `--muted-fill` #64748b (Avatar's own existing no-color fallback — already in the app's palette) | `--on-muted-fill` #fff | 4.76:1 |

None of the four depends on which theme/mode is active, so none can regress the way the
`--good`/`--warn`-direct approach already silently did. `PillIcon`'s `stroke="currentColor"`
automatically follows the new text color — checked, not assumed, in every screenshot below.

Every real call site was read before starting (admin.js, at-a-glance.js, bulk-import.js,
task-queue.js, time-off.js — 60+ individual `h(StatusPill, …)` calls) — none pass a conflicting
inline style the fill would clash with; a few pass `icon`, all render correctly with the new fill
(checkmark/clock/x glyphs visible in `currentColor`, same as before).

### 2. Whole-row/banner wash conversions — scoped to tonight's already-touched files

Per standing discipline, this converts only what tonight's Daybreak work already touched, not a
sweep of at-a-glance.js's ~20 other low-opacity tints:

- **Action Checklist rows** (`at-a-glance.js`). Was: row background/border tinted red/amber per
  priority (`rgba(244,63,94,.08)`/`rgba(245,158,11,.08)`, `.2` alpha border) — note this is the
  REAL code's actual rgba values; the dispatch brief's quoted `rgba(185,28,28,.08)`/
  `rgba(180,83,9,.08)` are the mockup's own illustrative "Current" column (built from Daybreak
  light's `--crit`/`--warn`), not a literal grep hit in this file — same semantic bug, different
  literal numbers, worth naming so a future reader isn't confused searching for the wrong digits.
  Now: row background/border is ALWAYS neutral (`var(--surf2)`/`var(--bdr)`, same as the old "low
  priority" case), and the priority lives in a small solid-filled 16×16 chip (`--crit-fill`/
  `--warn-fill`/`--muted-fill` + matching `--on-*-fill` text, same tokens `StatusPill` just
  adopted) with a `!`/`!`/`·` glyph. The 3rd-pass comment reasoning (whole-row wash IS the
  priority signal, removing it without replacement is information loss) was correct at the time
  and is superseded, not contradicted, by this mockup-approved replacement — the signal still
  exists, just concentrated into the chip instead of smeared across the row; the stale comment is
  replaced in code, not left to contradict the new behavior.
- **Scanner Pulse banner** (`at-a-glance.js`). Was a full-width `linear-gradient(90deg,
  rgba(192,132,252,.08), transparent)` wash. Now: `var(--surf2)` background + a solid 3px left
  accent bar in `#c084fc` — left as a hardcoded hex deliberately, since it's this app's existing
  Scanner/signal-engine identity color used the same way in 6+ other files (constants.js,
  signal-registry.js, labor-tools.js, store-dash.js, signals.js), a feature-identity color, not a
  severity token that belongs in the good/warn/crit theme ladder.
- **Today's Movers banner** (`at-a-glance.js`). Was a full-width `linear-gradient(90deg,
  rgba(245,188,0,.06), transparent)` wash. Now: `var(--surf2)` + a solid 3px left accent bar in
  `var(--amber)` — the same real per-theme token this strip's own "Today's Movers" label already
  renders in, not a new hardcode.
- **`FlagBadge`** (`shift-scoreboard-view.js`, one of the Four Decks files touched in the same
  night's work, full context already in hand). Was a full-box `rgba(245,158,11,.1)` wash. Now:
  `var(--surf2)` + `var(--bdr)` border + a solid 3px left accent bar in `var(--amber,#f59e0b)` —
  same conversion, same reasoning.
- **Checked, nothing to convert:** `curated-home.js`, `game-plan-view.js`, `patch-plan-view.js`,
  `bridge-view.js`, `operator-ledger-view.js` — grepped directly for `rgba(` in all five; the only
  hits are drop-shadows (`rgba(0,0,0,.12)`-style), not severity washes.

### Flagged for later — NOT fixed in this pass

Grepped the rest of `at-a-glance.js` for the same low-opacity wash shape while in the file; these
are real matches of the same anti-pattern, genuinely out of this dispatch's named scope (it was
scoped to the three spots above, not "every wash in this file"), so they're named here rather than
silently left for someone to rediscover from scratch:

- **Loaded Data stream-freshness badges** (`SEV_STYLE` map, `groupFreshness` section) — same
  `.08`/`.2`-.`.3` alpha ok/warn/crit chip pattern.
- **EOM Scoreboard tile** — a `readyN>0` border tint plus a `rgba(245,188,0,.06)`→`var(--surf2)`
  gradient and an inset highlight; its own item-level status tags (declining/labor/MAPE, `.12`
  alpha chips).
- **Labor section tile** (AVN/OT rows) and **FOB section tile** (3-tier `.08` alpha rows) —
  per-metric status rows, same whole-row-tint shape as the old Action Checklist.
- A generic `item.alert` row tint, an AI-narrative-adjacent `rgba(96,165,250,.05/.08)` row, and an
  `overallScore` tile background (3-tier `.12` alpha).
- A couple of small inline `.15`-alpha text+background tag chips (not full-row washes, lower
  priority).
- **Store Leaderboard top-3/bottom-3 tint** — already evaluated and intentionally KEPT by the 3rd
  pass (not a new finding): the green/red wash is real top-3/bottom-3 grouping information, on top
  of the medal/arrow glyph, not decoration alone — the exact case CLAUDE.md's own standing
  discipline for this dispatch names as the thing to leave alone and record, not force.

None of the above were touched tonight. They're real follow-up candidates for a future dispatch
that's already in this file for its own reason, same "opportunistic, not a mandate" framing as
everything else in this document.

### Verification

`npm run build`: clean, eager-payload budget 786.6 KB of 850 KB (flat vs the ~786.5 KB baseline —
these are inline style-object edits, no new imports). `npx vitest run`: 1091 files / 10348 tests,
all green — no test asserted on `StatusPill`'s old `surf3` background or the old wash rgba values,
so nothing needed updating for the new output.

Mandatory real visual verification, same bar as the hero rewrite:

- **`StatusPill`** (the global, must-check-everywhere change): a scratch Playwright/Chromium
  harness (`/opt/pw-browsers/chromium`, headless, `--no-sandbox`) mounted the REAL `StatusPill`
  component (imported from `src/components/PersonBadge.js`, not reimplemented) rendering all four
  tones, with and without icons, plus `Avatar` for reference. Screenshotted at 1440×900 and
  390×844, across **all 5 real theme families × 2 modes — 10 combinations, 20 screenshots total**
  (not the 8 CLAUDE.md's stale "4 theme families" count would suggest; Daybreak's 2026-12-06
  promotion to a real 5th family post-dates that count and it was never updated — worth a future
  CLAUDE.md correction, not made unilaterally here since it's outside this dispatch). Confirmed
  directly from every image: solid, legible pills in every combination, including Daybreak light
  (the default theme, and the one combination where the naive fix would have shipped 3.3:1-3.7:1
  text); icon glyphs correctly follow the new text color via `currentColor`; phone width wraps to
  a second line with no horizontal overflow.
- **at-a-glance.js row/banner conversions + `FlagBadge`**: per the dispatch's own scoping ("daybreak
  light+dark is sufficient, consistent with how the hero rewrite scoped its own check"), verified
  in Daybreak light and dark only, desktop + phone. Because reaching the real `allActiveItems`/
  `pulse`/`moversStrip` branches needs a large `ds` fixture well beyond this pass's scope, this used
  a thin harness that renders the exact edited style literals copied verbatim from the real source
  (not reimplemented from memory) rather than a full `AtAGlance` mount — disclosed plainly here
  rather than overclaiming a full-component mount. Confirmed from the images: neutral rows/banners
  read correctly in both modes, the severity chips (red `!`/amber `!`/gray `·`) and the accent bars
  (purple/amber) are legible and clearly distinct, and the phone layout wraps without horizontal
  scroll.

Scratch harness files (`__visual_statuspill.html`/`.jsx`, `__visual_aag.html`/`.jsx`, throwaway
shoot scripts) were deleted before committing — never part of the diff.

### Net effect

The highest-leverage fix in this dispatch is the `StatusPill` component change: one component, 60+
call sites, all converted from pale colored-text-on-neutral to a real solid fill, with per-tone
text contrast measured (not assumed) across every theme/mode combination the app actually ships —
and a real, previously-unknown contrast bug in the *other* existing bold-fill classes
(`.badge-ok`/`.badge-warn`) was found and documented (not fixed — out of scope, currently unused)
in the process of making sure this component's own fix didn't repeat it. The three named at-a-
glance.js wash conversions plus `FlagBadge` bring tonight's already-touched files in line with the
same solid-fill language; a longer list of similar washes elsewhere in at-a-glance.js is named and
deliberately left for a future pass, not fixed speculatively.

## Solid-fill follow-up pass — the list the previous pass flagged (2026-12-10, v6.038)

Scope: convert every site the solid-fill pass's own "Flagged for later" list named, all in
`src/views/at-a-glance.js`, plus a fresh `rgba(` grep of the same file to confirm nothing on that
list was missed and to catch anything the prior pass's own accounting missed. Same discipline as
every pass above: genuine 1:1 shape matches only, real tokens, declines recorded with reasons.

**Converted — all 6 bullets from the prior pass's flagged list, each confirmed against the real
file before touching it (the list's own prose was approximate in a couple of spots — e.g. "EOM
Scoreboard tile" for what turned out to be the Intelligence Summary card's own border/gradient —
so each site was matched by re-reading the code, not by the label alone):**

1. **Loaded Data stream-freshness badges** (`SEV_STYLE` map, `groupFreshness` section). Was a
   `.08`-alpha wash + `.2`/`.3`-alpha border per tone (ok/warn/crit), colored text only for
   warn/crit. `ok` now renders as plain neutral chrome (`var(--surf2)`/`var(--bdr)`/`var(--text3)`
   — nothing is wrong, so nothing is colored); `warn`/`crit` are solid fills using the SAME shipped
   `--warn-fill`/`--crit-fill` + `--on-*-fill` pair `StatusPill` already uses, not a new token.
2. **EOM Scoreboard card's `readyN>0` border tint** (`EOMScoreboardTile`, line ~861). Was a
   whole-border `rgba(245,188,0,.5)` wash. The header's "N ready" `StatusPill` already carries this
   signal solidly, so the border now echoes it as a solid 3px left accent bar
   (`var(--warn-fill)`) — same shape as the Scanner Pulse/Today's Movers banners and
   `shift-scoreboard-view.js`'s `FlagBadge` from the prior pass.
3. **Intelligence Summary card** (what the prior list called "EOM Scoreboard tile" — re-confirmed
   this is the separate `it.declineSt`/`laborSt`/`mapeSt` district card, not `EOMScoreboardTile`
   itself): the inset highlight (`boxShadow:'inset 0 1px 0 rgba(245,188,0,.3)'`) and the header's
   `.06`-alpha gold-into-surf2 gradient both replaced by a solid 3px left accent bar
   (`var(--amber)`) + a flat `var(--surf2)` header; the declining/labor/MAPE item tags (3 hand-
   rolled `.12`-alpha badges, each its own hardcoded hex) converted to real `h(StatusPill,...)`
   calls (`declining`→crit, `labor ↑`/`MAPE ↑`→warn — the same lossy-but-net-positive 2-states-
   onto-1-tone mapping Task Queue's `StatusBadge` already uses, since `StatusPill` has no purple
   tone and inventing one was explicitly out of scope). While already inside this one card, also
   found and converted its footer's per-store alert chips (`.08`-alpha crit wash, not separately
   named on the prior list but the same card already being touched) — kept as a left-accent-bar,
   not a full solid chip, since each one carries independently-colored nested text (gold store
   name, muted separator) that a solid fill would need new contrast math for. The footer's
   "🎯 Priority Brief →" button (amber wash) was left alone — a CTA button, same already-
   established idiom as other unconverted amber buttons elsewhere in this file (e.g. the District
   Projections "Full Projections →" button), not a severity indicator.
4. **Labor section tile** (`AVN`/`OT Hours` cells) and **FOB section tile** (the FOB% hero cell,
   3-tier). Both were a `.08`-alpha good/warn/crit wash across the whole cell — exactly the
   "tint the whole box" shape the Action Checklist rows carried before their own conversion in the
   prior pass. Background is now always `var(--surf2)`; the tier is a solid 3px left accent bar
   (`var(--good-fill)`/`var(--warn-fill)`/`var(--crit-fill)`).
5. **A generic `item.alert` row** (FOB waste-components grid — Unexplained/Comp Waste/Raw
   Waste/etc). Was a boolean `.08`-alpha crit wash; now a neutral row + a solid 3px left accent bar
   only when `item.alert` is true.
6. **An `overallScore` tile background** (District Pulse Radar's center-score circle, 3-tier
   `.12`-alpha `scoreBg`). This one renders as an SVG `fill`, not an HTML background — same anti-
   pattern, different rendering context. Converted to a real solid fill (`--good-fill`/
   `--warn-fill`/`--crit-fill`) with the center-score text recolored to the matching `--on-*-fill`
   token so the number stays legible against the now-stronger background (it previously rode on
   `scoreClr`, correct only against a pale wash). The ring stroke and every other `scoreClr` use
   elsewhere in the radar (axis labels, data-polygon stroke) are unchanged — only the one circle's
   fill and its own text needed the new pairing.

**Ambiguous bullet, resolved by exact alpha match, not guessed:** the prior pass's "an
AI-narrative-adjacent `rgba(96,165,250,.05/.08)` row" didn't name an exact element, and nothing in
the file is literally adjacent to the AI Narrative toggle with that shape (that toggle's own wash
was already fixed in the hero rewrite, v6.033). The two real matches for those exact alpha values
were the `usingQsrFallback` "Showing auto-synced QSRSoft data" banner (`.08`/`.25`) and the Digital
Sales section's "Strategy note" tip box (`.05`/`.15`) — both converted (neutral surface + solid
3px left accent bar in this file's existing digital/auto-sync identity blue, `#60a5fa`, the same
hex Digital Sales already uses elsewhere — a feature-identity color, not a severity token, same
reasoning Scanner Pulse's purple and Today's Movers' amber already used in the prior pass). Bonus
fix found while converting the QSRSoft banner: its body text was ALSO a hardcoded light-blue hex
(`#93c5fd`) used as the banner's overall text color, not just its accent — a latent light-mode
contrast risk of the same class the white-alpha ratchet guards against, just not a white value so
the ratchet never saw it. Moved onto `var(--text2)`/`var(--text3)` tokens.

**Own grep pass, to confirm the prior list's accounting and catch anything new:** grepped
`rgba(` across the whole file (not just the prior pass's named `.08`/`.12`/`.15` alphas) before
and after converting. Found one more real `.15`-alpha match the prior list hadn't separately named
— `MktBadge` (the shared OK/FL state-average helper, ~15+ call sites across Sales/Labor/
Service/Controls/FOB/Digital). Converted: FL reuses `var(--good-fill)`/`var(--on-good-fill)`
verbatim (FL's existing green IS literally `--good-fill`'s own base color); OK needed a genuinely
new pairing since blue isn't one of the shipped tones — measured before picking one: the original
wash's base hex (`#3b82f6`) with white text is 3.68:1 (fails 4.5:1 AA at this 9px size); `#2563eb`
with white text measures 5.17:1 (passes), so that's the solid fill used. OK/FL stay their own
hardcoded identity-color pair rather than being promoted into the good/warn/crit/muted ladder —
they identify a STATE, not a severity, same reasoning Task Queue's `TypeBadge` and the Four Decks'
`scopeTag` write-ups already used for declining a `StatusPill` tone on an identity (not status) tag.

**Checked, deliberately NOT converted, with the reason (same bar as every prior pass):**

- **`ItemsRecountedTile`'s own card border** (`rgba(96,165,250,.4)` when `totalRecounted>0`) — the
  same shape as the EOM Scoreboard card's border (#2 above), found in the same file, but NOT on
  the prior pass's own flagged list. Left alone rather than silently swept in: this color (blue) is
  informational, not a severity (recounts aren't inherently good or bad — they're a "something
  changed, go look" signal), so it doesn't map cleanly onto the good/warn/crit ladder the way the
  EOM card's amber "N ready" does, and inventing a blue-fill token for one more site wasn't
  something this pass's own named scope asked for. A future pass that's already touching this tile
  for its own reason can make that call.
- **Digital Sales' own "Digital Mix" hero stat cell** (`rgba(96,165,250,.1)`/`.2` border, plus its
  two sibling `.6`/`.7`-alpha blue text lines) — same digital-blue identity color, different alpha
  than the two sites converted above, and genuinely informational rather than severity-scored (digital
  mix has no "bad" direction the way FOB%/Labor% do). Left as its own already-established
  highlight idiom for this one metric, not swept in just because it shares a hue with the two
  converted sites.
- **Store Leaderboard's top-3/bottom-3 row tint and its org (`OK`/`FL`) pill** — the row tint is
  the SAME site the solid-fill pass already evaluated and intentionally kept (real grouping
  information, not decoration); the org pill lives inside that same explicitly-protected component,
  so it was left alone too rather than touching one corner of a component whose tint this
  document has already said, twice now, should stay as-is.
- **The "Section Config Panel"'s `s.on` toggle pills** (`⚙ Configure KPI Sections`) and the
  District Projections table's amber CTA button/total-row highlight — none of these are a
  severity wash; they're a selection-state toggle and ordinary CTA/emphasis idioms (the same
  "each option its own filled chip" pattern the Day/Week and Rule-Based/AI toggles already use,
  already declined elsewhere in this file for the same reason) and a highlighted summary row,
  respectively. Not touched.
- **The "Lock Deadlines" strip's urgent/comfortable wash** — already evaluated and declined by the
  3rd pass (as the closest-but-rejected `DateChip` candidate); re-confirmed still correct, not
  re-litigated.

**White-alpha ratchet (`light-mode-white-alpha.test.js`):** unchanged at **38**. None of this
pass's conversions touched an `rgba(255,255,255,X)` site — every wash fixed here was a COLORED
severity/identity wash (green/amber/red/blue/purple), a related but distinct anti-pattern from the
white-alpha one that test guards. Measured directly (`grep -rEo` per the test's own exact recipe):
38 before this pass's edits, 38 after — the ceiling stays where it is; lowering it without a real
drop would be the test's own warning against "leaving slack," not a grounded number. (One
self-check this pass's own code comments had to pass: a first draft of the `usingQsrFallback`
write-up spelled out the literal `rgba(255,255,255,X)` string in prose, which the ratchet's grep
would have counted as 4 new matches — the exact trap the v6.035 write-up already flagged. Caught
and reworded before the count was taken, not after.)

**Verification:** `npm run build` clean; eager-payload budget **786.62 KB of 850 KB** (was
786.6 KB immediately before this pass — effectively flat; every conversion reuses tokens/components
already shipped, no new eager dependency). Full `npx vitest run` green (see commit for the exact
file/test count at this version). Visual verification, not code review alone: a scratch
Playwright/Chromium harness (`/opt/pw-browsers/chromium`, headless, `--no-sandbox`) rendered the
real edited style literals verbatim (not a full `AtAGlance` mount, same reasoning the prior pass
used for its own at-a-glance.js spot-checks — reaching these specific branches needs a large `ds`
fixture well beyond this pass's scope) against the real `meridian.css`, at 1440×1400 (desktop) and
390×2200 (phone), `data-theme="daybreak"`, both `data-mode="light"` and `"dark"` — 4 screenshots,
zero console errors. Confirmed directly from the images: every chip/bar/circle renders as a solid,
legible fill in both modes (including Daybreak light, the theme the original `StatusPill` fix was
built to protect); the Intelligence Summary card's left accent bar and flat header read as
intentional next to the already-converted Scanner Pulse/Movers banners' identical shape; no
horizontal overflow at phone width, rows wrap correctly. Scratch harness files were deleted before
finishing, never part of the diff.

**Net effect:** all 6 of the prior pass's named follow-up sites converted, plus one it had
mislabeled (matched by re-reading the code) and one ambiguous bullet resolved by exact alpha
match rather than guessed; one genuinely new site found by this pass's own grep (`MktBadge`, ~15+
call sites fixed via one shared helper) and converted; one more found in the same
already-touched Intelligence Summary card (its footer alert chips) and converted for internal
consistency; five more sites checked and left alone with reasons recorded above (and, where the
site itself was touched enough to warrant it, in a code comment at the exact spot). The remaining
at-a-glance.js washes this document hasn't yet named (if any exist beyond what both passes'
`rgba(` sweeps have now found) are not known to this writer — the next pass that opens this file
should re-grep fresh rather than trust this list as exhaustive forever, same standing caution
the rest of this document gives every list it keeps.
