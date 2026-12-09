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
| **At A Glance (`src/views/at-a-glance.js`)** | **done (narrow)** | First panel outside the Time Off cluster. See write-up below — two real conversions, everything else deliberately left alone with reasons recorded so a future pass doesn't re-litigate the same judgment calls. |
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

**Net effect:** two real, non-cosmetic conversions, and a long list of informed "no"s. If a future
dispatch wants to go further here, the hero title and the tile-header idiom are the two places
where a REAL visual unification would require either extending `PersonBadge.js` (e.g. an optional
`color`/`size` prop on `PageTitle`) or accepting a visual regression — that's a product-judgment
call for the owner, not something to default into opportunistically.
