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
