# Two small structure fixes from Rowan's topbar/UX pitch (2026-12-08)

Direct Tier A fixes from `memory/plan-help-docs-ux-structure-2026-12-08.md`'s structure section
(Findings 3 and 4) -- position/section-only, no behavior, perm, or route change.

## Finding 3: `kb` (Knowledge Base) moved from `section:'admin'` to `section:'help'`

The richest help-content source in the app (128-article in-app Knowledge Base) was filed next to
Settings/Panel Manager/Stream Health under Admin, while Workflow/Troubleshooting/What You Can Do
correctly live under Help. A new user scanning for help found three thin entries under Help and
the actual content source elsewhere. `src/app/panel-registry.js`'s `kb` entry: `section:'admin'`
-> `section:'help'`. Renders last in the Help section (after Workflow/Troubleshooting/What You Can
Do), matching its declaration order among `section:'help'` entries.

## Finding 4: `my-reports` (Reports Hub) moved to render first in the Reports section

`panelsForSection()` renders in array declaration order. `my-reports` is the documented aggregator
for several of its own 28-panel Reports section's siblings, but was declared after 19 of them --
buried among jargon-named reports (`DT OEPE w/o Parked`, `Spot-Check Ruler`, `FOB Reference Table`,
...) instead of being the section's own front door. Moved its registry object to declare
immediately before `above-store` (the first `section:'reports'` entry in file order), ahead of
every other Reports panel. `id`/`perm`/`route` unchanged.

## Verification

- `src/__tests__/shell-nav-snapshot.test.js`'s `EXPECTED` array updated to match (Knowledge Base
  moved out of the Admin block into the Help block, after "What You Can Do"; Reports Hub moved to
  render first in the Reports block, before Above-Store One-Pager) -- same "never hand-verify a
  section assignment, the test is the contract" rule this repo already follows.
- Full suite: 1066 files / 10071 tests passing. Build clean, 762.28 KB / 850 KB eager budget.
