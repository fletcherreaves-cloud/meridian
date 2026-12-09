# Daybreak visual-design rollout (2026-12-09)

> **Note on this file's own history:** the dispatch that did the At A Glance conversion below was
> told to "read this file first for full context" — it did not exist. There is no earlier
> commit under this name (`git log --all` for `plan-daybreak-rollout-2026-12-09.md` is empty).
> This file is being created now, by that same dispatch, not recovered. Treat anything dated
> before 2026-12-09 in this file as reconstructed from CLAUDE.md / `PersonBadge.js`'s own header
> comment, not as a record of a prior planning session.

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
| **At A Glance (`src/views/at-a-glance.js`)** | **done (real redesign, 2nd pass)** | First panel outside the Time Off cluster. First pass (below) was a narrow 1:1 swap the owner correctly called invisible on a live screenshot ("not really seeing anything different on aag"); told that a real fix meant extending `PageTitle` and redesigning the tile headers' structure, the owner said **"i want to do this."** Second write-up below is the actual visible redesign. |
| **Task Queue (`src/views/task-queue.js`)** | **done (narrow)** | v6.023. See write-up below — 2 of 4 badge functions converted, the tab bar converted, the rest checked and left with reasons recorded. |
| Everything else (~90 other panels) | not started | Convert opportunistically, next time one of them is already being touched for its own reason — not a queue to work through. |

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
