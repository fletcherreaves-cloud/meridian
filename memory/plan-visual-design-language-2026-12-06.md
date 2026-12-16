# Visual design language -- owner decision, 2026-12-06

> Standing decision, referenced from CLAUDE.md's UI Conventions. Read before touching any
> panel's visual layer, same spirit as `memory/panel-contract.md`'s structural checklist.

## Re-confirmed 2026-12-16 (owner, answering The Pass card req-1797366000001)

The Dec 15 DayBreak plan proposed replacing "convert opportunistically" with a commissioned
DayBreak-everywhere project. **Owner declined, for now:** *"since we are so backlogged continue as
we touch them. Once backlog is clear or more manageable let's set up a dedicated pass."* So the
opportunistic rule below stands. The dedicated pass is deferred, not rejected: raise it again once
the Pass backlog is manageable, and not before.

## The decision

The owner, after seeing the real Time Off build next to its original Design-canvas mockup
side by side: *"I really like the mockup look. ok to adopt everywhere. it is a refreshing and
professional look that meets pretty much all of my hopes and asks."*

**What this does mandate:** every NEW panel built from here forward should default to this
visual language, not the flatter plain-list style most of the app's 94 existing panels still
use. An EXISTING panel gets it opportunistically, when it's already being touched for some
other reason -- same "bring it into line as long as it doesn't meaningfully widen that
dispatch's blast radius" spirit `panel-contract.md` already uses for the close-button/mobile-
scroll/`route:true` checklist.

**What this does NOT mandate:** a from-scratch redesign sweep of all ~94 existing panels. That
would be its own large, deliberately-scoped project (and a real design-system question --
whether to extract more shared components first, what order to tackle panels in, whether some
panels' data shape genuinely doesn't fit a card/row layout) that hasn't been commissioned. Don't
start one unprompted; if the owner wants that as a dedicated initiative, that's a separate
scoping conversation.

## What the language actually consists of

Concrete, reusable pieces -- not just "make it prettier":

- **Avatar + initials, role/status-colored.** A circle with 1-2 letter initials, colored by
  something meaningful (role, status) rather than a fixed neutral gray. This ALREADY existed in
  one real shipped panel before this decision -- `src/views/admin.js`'s Users tab has had a
  single-initial, role-colored avatar circle for a while. This decision generalizes that existing
  real-app pattern, it doesn't invent a new one from the mockup alone.
- **Status pills.** Small, uppercase, bold, pill-shaped badges (`border-radius: 999`) for a
  row's state (Active / No login yet / Pending / etc.), using the existing semantic color tokens
  (`--good`/`--warn`/`--crit`/`--text3`) -- never a new ad hoc palette.
- **Eyebrow + title headers.** A small uppercase muted label (scope/context) above a large bold
  title, at the top of a screen or a major section within one -- e.g. "ALL LOCATIONS · OK & FL"
  over "Users & Balances".
- **Search + filter-pill bars.** A text search input paired with a row of pill-style filter
  toggles, for any list of people/rows that benefits from narrowing.
- **Card-table rows.** A bordered card container holding a header row (uppercase, muted, small)
  and data rows with consistent grid columns, alternating row backgrounds
  (`var(--surf2)` on odd rows), and a clear trailing action-button column.
- **Exception/status banners.** A colored banner (tone-matched to severity) surfacing a count +
  a direct link to wherever the detail lives, rather than making the viewer go find it.

All of the above are built from the app's EXISTING design tokens (`var(--bg/--surf/--surf2/
--surf3/--bdr/--text/--text2/--text3/--good/--warn/--crit)` etc.) -- never the mockup's own
standalone color values, which were a separate, throwaway palette for the Design-canvas tool and
were never meant to ship. Translate the mockup's LAYOUT ideas into the app's real token system;
never copy its literal hex values.

## Shared components

`src/components/PersonBadge.js` (new, 2026-12-06): `Avatar`, `StatusPill`, `Eyebrow`,
`PageTitle`. Extracted from the Time Off panel's visual pass specifically so the NEXT panel that
wants this language imports these rather than re-deriving its own avatar/pill markup a second
time -- CLAUDE.md's own "check whether a helper exists before writing one" standing rule, applied
proactively this time instead of after a second copy already existed.

If a future pass adds more shared pieces (a card-table row component, a search+filter-pill bar),
they belong in this same file or a sibling in `src/components/`, not duplicated per-panel.

## Where it's been applied so far (2026-12-06)

- `src/views/time-off.js`: `AdminUsersTab` (header, exception banner, search/filter, avatar
  table rows) and `ApprovalsTab` (avatar on each pending-decision row). `RequestTab`,
  `AdminRoutingTab`, `AdminBlackoutsTab`, `AdminPoliciesTab`, and `AdminSyncTab` were NOT touched
  in this pass -- the latter was concurrently being edited by a separately-dispatched background
  station (Sync Exceptions roster-diff reconciliation); the others are form-heavy screens that
  were already reasonably structured and lower-priority for this first pass.
- **v5.928, same day -- the rest of the Time Off panel finished ("buttoned up the WHOLE build").**
  `RequestTab` (segmented Vacation/PTO toggle with live balances, a Current-balance→If-approved
  preview, a numbered approval-chain stepper, DateChip'd request rows), `ApprovalsTab` (added: a
  Pending/Off-this-week KPI row, icon-button Approve/Deny, a blackout-conflict warn treatment with
  a role-gated "Override & Approve"), `AdminSyncTab` (header + "Last compared" timestamp, card +
  grid-table per section), `AdminRoutingTab` (SegmentedPills scope selector, numbered-circle
  chains per store/person group), `AdminBlackoutsTab` (card + grid-table), `AdminPoliciesTab`
  (exposed the grant-date/proration/carryover-cap fields the backend already round-tripped but the
  form never showed). New shared pieces added to `PersonBadge.js`: `SegmentedPills`, `StepCircle`,
  `DateChip`, `IconButton`. Full writeup, including a real pre-existing `Banner`-renders-no-text
  bug found and fixed along the way: `memory/project-time-off-system.md`'s "Visual-design-language
  pass (v5.928...)" section.
