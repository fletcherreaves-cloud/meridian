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
| **At A Glance (`src/views/at-a-glance.js`)** | **done (narrow)** | First panel outside the Time Off cluster. See write-up below — two real conversions, everything else deliberately left alone with reasons recorded so a future pass doesn't re-litigate the same judgment calls. **Owned by a separate, parallel in-flight dispatch doing a real visual redesign of the hero title + tile headers as of 2026-12-09 — do not touch this file from another dispatch until that one lands.** |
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

**Net effect:** two real, non-cosmetic conversions, and a long list of informed "no"s. If a future
dispatch wants to go further here, the hero title and the tile-header idiom are the two places
where a REAL visual unification would require either extending `PersonBadge.js` (e.g. an optional
`color`/`size` prop on `PageTitle`) or accepting a visual regression — that's a product-judgment
call for the owner, not something to default into opportunistically.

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
