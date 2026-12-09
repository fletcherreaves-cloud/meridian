# Daybreak visual-language rollout — tracked punch list (started 2026-12-09)

> Owner ask, 2026-12-09: "Track it and let's work on it please. I'd at least like to see AAG
> transitioned." This is the first time Daybreak/PersonBadge adoption has a tracked list anywhere
> — before this file, nothing recorded which panels had or hadn't picked it up (confirmed by
> reading `memory/` for "daybreak" case-insensitive and finding nothing).

## Where things actually stand (measured 2026-12-09, not assumed)

- **Daybreak the theme is fully live and is now the default** (`DEF_SETTINGS.theme:'daybreak'`,
  `constants.js`, owner go-ahead 2026-12-06). `meridian.css` has the complete
  `html[data-theme="daybreak"]` light+dark token ladder, same shape as the other 4 families.
  **This part needs no further work — it's done.**
- **Shared-component adoption (`src/components/PersonBadge.js`'s `Avatar`/`StatusPill`/
  `Eyebrow`/`PageTitle`/`SegmentedPills`/`StepCircle`/`DateChip`/`IconButton`/`UnderlineTabs`/
  `CapsuleToggle`) is narrow: only 3 files import it today** — `time-off.js` (origin),
  `admin.js`, `bulk-import.js`. This file tracks that second, much bigger surface: which of the
  ~94 other panels pick up the pattern, opportunistically (per CLAUDE.md's UI Conventions —
  "apply to an existing one opportunistically when it's already being touched... not a mandate to
  redesign all ~94 existing panels in one sweep"), not as a forced sweep.
- Time Off's own panel is a **separate mechanism** from the Daybreak theme (a hardcoded
  `[data-timeoff-root]` light-only palette, deliberate 2026-12-06 scoped exception) — they look
  alike by design but one doesn't drive the other. Worth remembering so a future "why doesn't
  Time Off respond to dark mode" question isn't mistaken for a Daybreak bug.

## Punch list

Status values: `todo` / `in-progress` / `done`. Add a row before starting a panel, not after —
this list should always reflect real state, not aspiration (same "section: must be truthful"
rule CLAUDE.md applies to `panel-registry.js`).

| Panel | File | Status | Notes |
|---|---|---|---|
| At-A-Glance | `src/views/at-a-glance.js` | **in-progress** | Owner-named priority #1, 2026-12-09. Dispatched to Reyes — see dispatch below. |

(Every other panel: not yet started. Add rows here as they're picked up — don't pre-populate a
speculative full list; that invites the exact "describes a sweep that never happened" drift
CLAUDE.md's doc-drift rule warns about.)

## How a panel gets added to this list

1. Pick a panel already being touched for another reason, OR one the owner names directly (like
   AAG here).
2. Apply the pattern that fits what's actually in the panel — not every panel needs all of
   Avatar/StatusPill/Eyebrow/PageTitle. A data table with no per-person rows has no use for
   `Avatar`; a panel with no exception/freshness banner has no use for `StatusPill`. Don't invent
   a role-colored avatar for a metric that isn't about a person.
3. While already in the file, also check it against `memory/panel-contract.md` (shell choice,
   date mode, `LocationSelector`, mobile horizontal scroll, `route:true` fit) — same
   "touching a panel for any reason" standing rule, opportunistic, not a mandate to fix everything
   at once.
4. Update this file's status in the same PR/commit that does the work.
