# Visual regression (screenshot-diff)

`npm run test:e2e:visual` (or `npx playwright test --config=playwright.visual.config.js`).
Config: `playwright.visual.config.js` at the repo root — deliberately **not**
`playwright.config.js`, and this directory is a separate `testDir` from `e2e/`'s own smoke tests.
See the root `e2e/README.md` for why that separation matters, and
`memory/finding-visual-regression-2026-12-05.md` for the full design writeup (including a
measured non-determinism finding that shaped which panels are covered and how).

## What this covers (v1, 7 panels)

| Panel | Why it's here |
|---|---|
| App shell + At-A-Glance (Home, `/`) | Main shell/nav — sidebar, top bar, location pills, default landing dashboard |
| Curated Home (`?panel=curated-home`) | One of the new home-screen formats (Game Plan/The Patch/The Ledger) — **header/chrome only, clipped**, see below |
| Above-Store One-Pager (`?panel=above-store`) | Data-heavy cross-store table |
| Stream Health (`?panel=stream-health`) | Tile dashboard |
| Visit Readiness (`?panel=visit-readiness`) | Tile dashboard, per-store |
| Signals (`?panel=signals`) | Charts + tiles |
| Digital Checklists (`?panel=checklist-fill`) | Form/editor panel |

That's a deliberately small first slice, not a sweep of all ~94 panels — see CLAUDE.md's own
standing warning against "sweep all panels" scope creep.

## Mechanism

Playwright's built-in `toHaveScreenshot()` against baseline PNGs **committed to this repo**
(`visual.spec.js-snapshots/`, Playwright's default location for this testDir) — not stored
externally. Reasoning: the set is small (7 images, a few hundred KB total) and keeping them in
the repo means a PR that changes a baseline shows the actual pixel diff in review, the same way a
code diff shows in review. A larger set, or one that grew without bound, might justify
externalizing; this one doesn't yet.

- **Clock frozen** (`page.clock.install`, a fixed arbitrary instant) so date-driven text
  ("Week of …", freshness "x days ago" labels) can't drift the diff.
- **Tolerance**: `maxDiffPixelRatio: 0.02`, `threshold: 0.3` (set in `playwright.visual.config.js`),
  tuned for anti-aliasing/font-rendering noise and small content drift — not for pixel-perfect
  matching. See the "known limitation" section below for why that tolerance has a ceiling.
- First-run onboarding tour is dismissed on every panel (it auto-opens over any fresh session,
  not just Home — measured, not assumed).

## Known limitation — live data can't hold still (measured, not assumed)

Before picking these 7, a probe script loaded 8 candidate panels across several fresh, isolated
browser contexts and diffed their rendered text. Six were stable. **`?panel=curated-home`'s
default (district-altitude) "Today's Focus" render was not** — real tenant data (real store names
appeared in the flagged output) raced a render/load cutoff in this sandbox session, producing a
different flag count and even a different loaded row count ("28 stores · 4K rows" vs "28 stores ·
10K rows") on repeated fresh loads of the identical URL. That's a genuine property of this
session's environment having live-ish Supabase read access racing an incomplete hydration, not
something this test suite can wait its way out of, and not something it should paper over with a
huge tolerance (a huge tolerance would also hide real regressions).

The fix applied here: Curated Home's test clips to its top 205px (header, title, Share button,
Huddle banner — all confirmed stable across the same race) instead of full-page, so it still
catches "this panel's shell broke" without false-failing on a data race. **This is also the
general risk for any panel added to this suite later**: anything that renders a correlation/
scan/count derived from live `ds` rows (not just "0 rows" boilerplate) should be spot-checked for
determinism (a few fresh-context reloads, diff the text) before being added full-page. The 6
panels actually in this suite were checked this way first.

This same root cause is filed as a follow-up (not fixed here, out of this task's scope) — see
`memory/finding-visual-regression-2026-12-05.md`.

## Updating baselines

After an intentional UI change to a covered panel:

```
npm run test:e2e:visual -- --update-snapshots
```

Review the new PNGs like any other diff before committing them — a baseline update is a real
change to what "correct" means for that panel, not a formality.

## Adding a panel to coverage

1. Add a `test(...)` block to `visual.spec.js` following the existing pattern (`openPanel`, then
   `toHaveScreenshot`).
2. **Before trusting it full-page**: reload the same URL 3+ times in fresh browser contexts and
   diff the rendered text (a throwaway script, same pattern this suite's own design doc used) —
   confirm it's actually deterministic in this sandbox before committing a baseline. If it isn't
   (see the limitation above), clip to a stable sub-region instead of full-page, the same way
   Curated Home does here.
3. Run with `--update-snapshots` to generate the baseline, review the PNG, commit it alongside
   the spec change.

## CI

**Not wired into CI**, same as the existing `e2e/` smoke suite (`.github/workflows/ci.yml`) —
and for a stronger reason this time, not just "first slice, not decided yet": screenshot diffing
is inherently font-rendering/GPU/OS-variant (the existing smoke suite's own assertion-based tests
already deliberately avoid anything that variant-sensitive). Running it on a shared CI runner
risks exactly the kind of non-deterministic red build CLAUDE.md's Dev Rules already warn about
for `Intl`/`hourCycle` differences between Node versions — a screenshot suite is a worse fit for
that risk, not a better one, until it's been run stably over real time in this sandbox/dev
environment. Stays manual/opt-in (`npm run test:e2e:visual`) until that's established.
