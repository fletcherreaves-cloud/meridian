# Visual regression testing (Sable, 2026-12-05)

Owner authorization: *"The UI surface just grew by 7 more panels in one session. Unit tests
can't catch 'this still renders but looks broken' — a lightweight Playwright screenshot-diff on
a handful of representative panels would, cheaply."* — *"love them all, you're in charge. do what
you want!"*

## What shipped

- `playwright.visual.config.js` (repo root) — a config **separate** from `playwright.config.js`.
- `e2e/visual/visual.spec.js` — 7 tests.
- `e2e/visual/README.md` — the day-to-day operator doc (what's covered, how to update baselines,
  how to add a panel, the CI decision). This file is the deeper design/reasoning writeup —
  read that one first for "how do I use this", this one for "why does it look like this".
- `e2e/visual/visual.spec.js-snapshots/*.png` — 7 committed baseline PNGs.
- `package.json`: `npm run test:e2e:visual`.
- `e2e/README.md`: cross-reference to the new sibling suite.

## Why a separate config/testDir instead of adding to `e2e/`

`npm run test:e2e` (`playwright test`, no path) runs every spec file under its config's
`testDir`. Adding visual tests to `e2e/` would have made every future `test:e2e` run also want 7
baseline PNGs to exist and match — silently changing what that command means and what
`e2e/README.md` documents it as ("Two smoke tests..."). A new `testDir` (`e2e/visual/`) and a new
config (`playwright.visual.config.js`, `npm run test:e2e:visual`) keeps the existing suite
byte-identical in behavior and lets this one be opted into independently. Both configs reuse the
exact same launch mechanics (same `webServer` command/port, same
`/opt/pw-browsers/chromium` `executablePath` — do not run `playwright install`, see CLAUDE.md's
and `e2e/README.md`'s own environment notes) — no second way of booting the app was invented.

## Why 7 panels, and which 7

Scoped small deliberately — CLAUDE.md's own standing rule against "sweep all ~94 panels" applies
here as much as anywhere else. Covers every category the assignment named at minimum, plus two
extra for variety (6-10 range):

| Panel | Route | Category |
|---|---|---|
| App shell + At-A-Glance | `/` | Main shell/nav + dashboard/tile (one render covers both — Home *is* the At-A-Glance dashboard, there's no way to see shell chrome without its content anyway) |
| Curated Home | `?panel=curated-home` | New home-screen-format panel (Game Plan/The Patch/The Ledger were live in `curated-home.js` at the time this was built — see "Bridge" note below) — **clipped**, see the determinism finding |
| Above-Store One-Pager | `?panel=above-store` | Data-heavy cross-store table |
| Stream Health | `?panel=stream-health` | Tile dashboard |
| Visit Readiness | `?panel=visit-readiness` | Tile dashboard, per-store |
| Signals | `?panel=signals` | Charts + tiles |
| Digital Checklists | `?panel=checklist-fill` | Form/editor |

Navigation mechanism: every panel above is `route:true` in `panel-registry.js` (confirmed via
`src/app/routing.js`'s `isRoutePanelId`), so `?panel=<id>` is a real, supported deep link — not a
hack. `src/views/curated-home.js`'s formats (`gameplan`/`patch`/`ledger`/`scoreboard`/`dataview`)
are a separate per-user preference inside that one panel, not separate route ids.

**"The Bridge" note**: the assignment's parenthetical named "Game Plan / The Patch / The Bridge /
The Ledger". At the time this suite was built, `curated-home.js`'s `FORMATS` array held
`gameplan`/`scoreboard`/`patch`/`ledger`/`dataview` — no `bridge`. A `git fetch origin main` done
just before pushing this branch showed another agent's commit (`5.914.js`, same day) titled *"New:
The Bridge -- the 4th and last of the 'Four Decks' role-based home screens"* — so Bridge is real,
it just landed in parallel, after this branch was cut, and is not in this branch's checkout. This
doesn't change anything about this suite's design: Curated Home's screenshot is clipped to the
panel's stable header chrome regardless of which format is selected underneath (see below), so it
needs no update when Bridge merges to main.

### Candidates measured and rejected

**Inventory** (`?panel=inventory`) was the first choice for the data-table slot. Dropped after a
probe script found it throws once on a cold direct deep link:

```
TypeError: Cannot read properties of null (reading 'qsrActSummaryRows')
  at InventoryIntelligence (src/views/inventory.js:266)
```

`ds` is genuinely `null` on `InventoryIntelligence`'s first render when the panel is opened via a
direct URL (before the dataset finishes hydrating) — `avgDailyTxnsByLocMonth(ds.qsrActSummaryRows)`
has no guard. React's `ErrorBoundary` catches it and the panel recovers a moment later once `ds`
populates, so it's not fatal, but a screenshot test landing mid-crash would be a flaky, misleading
baseline through no fault of the harness. **Not fixed here** — out of this task's scope — but
worth a real follow-up: other panels checked during this same probe did not reproduce this (they
either don't destructure `ds` the same way, or guard it), so this looks like a one-line missing
guard in `inventory.js` specifically, not a systemic `ds`-timing problem across the app.

## The determinism finding (measured, not assumed) — read this before adding a panel

Before picking the 7, a throwaway Node+Playwright probe script loaded 8 candidate panels, each
reloaded 3-5× in **fresh, isolated browser contexts** (`browser.newContext()` per reload — not
shared storage), and diffed the rendered `body.innerText()` across reloads.

**6 of 8 were stable**: `above-store`, `stream-health`, `visit-readiness`, `signals`,
`checklist-fill`, and the default Home (`/`) render. (`stream-health` showed one single-line
diff across runs, consistent with a freshness "x hours ago" label ticking over a boundary —
the frozen test clock should neutralize this class of drift going forward.)

**`?panel=curated-home`'s default render was not stable.** Example from one probe run, same URL,
fresh context each time:

- Run A: `1 flag · 1 item` — "1 of 27 stores in your district is flagging Sales/GC Divergence —
  Theft Signal" — footer read "28 stores · 10K rows"
- Run B: `19 flags · 4 items` — multiple categories (Large Refund/Overring across 9 stores, Cash
  Over/Short Variance across 8 stores, …) — footer read "28 stores · 10K rows"
- A third run read "28 stores · 4K rows" with yet another flag count

Real store names appeared in the flagged output (e.g. "Ponce de Leon-Hwy 81/I-10", "Durant-US Hwy
70/22", both real Meridian locations per CLAUDE.md's Organization Context). **This is not
synthetic/demo/random content** — grepped the whole `src/` tree for `Math.random`/
`crypto.getRandomValues` reachable from this code path and found none relevant; the flag engine
(`src/engine/attention-feed.js`'s `trafficDivergenceAlerts` etc.) is a pure function of whatever
rows it's given. The varying row count in the footer ("4K" vs "10K rows") is the real tell: **this
sandbox session currently has some live Supabase tenant-data read access** (contrary to
CLAUDE.md's documented default of `content-range: */0` for every tenant table — see CLAUDE.md's
own repeated "re-measure per session, don't trust the last note" guidance on this exact topic),
and the amount of data that finishes loading before Curated Home's district-wide correlation scan
runs is **racing something** — different on every fresh page load of the identical URL.

This was re-tested with a 5-second settle wait (not just a short one) and still did not converge
to a stable final state — so it isn't "an early vs. late snapshot of the same settling process",
it's genuinely a different end state per load.

**What this means for the harness**: a live, per-day-changing dashboard cannot be pixel-diffed
full-page against a fixed baseline in general — this is a sharper version of the same gap
`e2e/README.md` already documented for the existing smoke suite ("Live data... cannot catch a
data-shape regression that only shows up with real rows"). The fix applied here is narrow and
honest about it: Curated Home's test clips to `{x:0, y:0, width:1280, height:205}` — the panel's
title, icon, subtitle, Share button, and the static "No huddle note yet for today." boilerplate —
confirmed stable across the same race, by inspecting where "DISTRICT VIEW"/"Today's focus" (the
first genuinely dynamic element) starts rendering (~y=223 in a 1280×800 viewport). It still
catches "this panel's header/chrome stopped mounting" or "CSS broke the layout" — it does not and
cannot catch a regression specific to the flag-scanning body, by design, because that body cannot
hold still in this sandbox to begin with.

**Not fixed, flagged as a follow-up**: whether real users ever see this same race on first paint
of their own home screen (i.e., whether the flags they land on are sometimes computed from an
incomplete pull rather than the full day's data) is a legitimate open question this surfaced,
outside this task's scope to chase further.

## Mechanism details

- **Baselines committed to the repo** (`e2e/visual/visual.spec.js-snapshots/`, Playwright's
  default location for this `testDir`), not stored externally. Reasoning: the set is small (7
  PNGs, a few hundred KB total) and committing them means a PR that changes a baseline shows the
  actual pixel diff in code review, same as any other diff — nothing to go look up elsewhere. If
  this set grows much larger or baselines get large (e.g. full-page captures of very tall
  tables), that calculus could change; it hasn't needed to yet.
- **`toHaveScreenshot()`** (Playwright's built-in comparator) was used as directed, rather than a
  hand-rolled diff — no concrete reason not to; it already handles anti-aliasing tolerance,
  per-platform snapshot naming (`-chromium-linux.png`), and animation disabling.
- **Tolerance**: `maxDiffPixelRatio: 0.02`, `threshold: 0.3` — generous on purpose. This is tuned
  for "did this panel visibly break" (missing component, broken CSS token, blank/crashed render),
  not pixel-perfect matching, because (per the finding above) some of this suite's own panels
  render against genuinely live-ish data in this sandbox. A tighter tolerance would make the
  suite cry wolf on ordinary data drift; a much looser one would stop catching real regressions.
  This number has not been battle-tested over many real runs yet — treat it as a starting point,
  not a settled constant, and revisit if it proves too loose or too strict in practice.
- **Clock frozen** (`page.clock.install({time: <fixed instant>})`, installed before `page.goto`)
  so date-driven text (`"Week of …"` headers, freshness `"x days ago"` labels) can't drift the
  diff between the day a baseline was captured and the day it's checked again. The instant is
  arbitrary and permanent, not tied to real "today" — there is no reason to ever change it.
- **Onboarding tour dismissed on every panel**, not just Home — measured, not assumed: the
  first-run tour (`"STEP 1 OF 12 / Welcome to Meridian"`) auto-opens over *any* fresh
  session/panel combination, confirmed by screenshotting Inventory, Stream Health, and Curated
  Home with it still up before this was realized and fixed via the same `Skip` button dismiss
  `e2e/smoke.spec.js` already uses for Home.
- **`workers: 1`** (serial, not `fullyParallel`) — this sandbox runs many concurrent Claude Code
  sessions sharing CPU (per CLAUDE.md), and screenshot rendering is timing-sensitive; running one
  test at a time avoids one test's chromium process starving another's render. The suite is small
  enough (7 tests, ~25-30s each) that serial execution still finishes in a few minutes.
- **`timeout: 90_000`** per test — generous, because each test loads the real app and waits out a
  real (sometimes slow, sometimes racy per the finding above) data fetch before screenshotting.

## CI decision: stays manual/opt-in, same as the existing e2e suite — but for a sharper reason

`e2e/README.md` already documents why the existing smoke suite isn't in `.github/workflows/
ci.yml` ("a deliberate scope boundary for this first slice... a CI-pipeline change worth a
deliberate decision rather than a side effect"). That reasoning was read before deciding this
suite's own CI status, per the assignment's instruction.

This suite inherits that same "not decided yet" status, **plus an independent, stronger reason**:
screenshot diffing is inherently sensitive to font rendering, GPU/software rasterization, and OS
version — exactly the class of problem CLAUDE.md's own Dev Rules warn about elsewhere (the
`Intl`/`hourCycle` Node-20-vs-22 incident: *"A green LOCAL run does not predict CI when the
runtimes differ"*). A screenshot suite is a worse fit for an unproven-stability shared CI runner
than the existing assertion-based smoke tests, not a better one, until it has demonstrably held
stable over real time in this sandbox/dev environment. **Recommendation: leave it as
`npm run test:e2e:visual`, run manually/on demand (e.g. before a PR that touches one of the 7
covered panels, or periodically), and revisit CI integration only after it's been run enough
times in practice to know its real false-positive rate** — not a one-session decision.

## How a future session adds a panel to coverage

1. Add a `test(...)` block to `e2e/visual/visual.spec.js`, following the existing
   `openPanel(page, path)` + `toHaveScreenshot(...)` pattern.
2. **Before trusting it full-page**: write a throwaway probe (same shape as the one used here —
   `browser.newContext()` per iteration, `page.goto`, dismiss the tour, wait, diff
   `body.innerText()` across 3+ reloads) and confirm the panel is actually deterministic in this
   sandbox. If it isn't, don't force it — clip to a stable sub-region the same way Curated Home
   does here, and say why in a comment, the same way this file does.
3. Run with `--update-snapshots` (`npx playwright test --config=playwright.visual.config.js
   --update-snapshots`) to generate the baseline PNG, actually look at the image (not just trust
   the process exited 0 — this exact harness's own Curated Home baseline was wrong once, captured
   mid-tour-dismiss, before being caught by inspection), then commit the spec change and the new
   PNG together.
4. Do not bulk-add the rest of the ~94 panels in one pass — same standing rule this file itself
   was built under.

## Verification (this session, 2026-12-05)

- `npx playwright test --config=playwright.visual.config.js` — **7 passed** (serial, ~3 min).
- `npm test` (full vitest suite) — **987 test files / 8991 tests passed**, 0 failures. (Some
  `happy-dom` `AbortError` stack traces printed to stderr during teardown — pre-existing test
  environment teardown noise unrelated to this change, not failures; the final summary line
  reported all green.)
- `npm run build` — clean. Eager payload 744.60 KB gzip (budget 850 KB, 105.40 KB headroom) —
  this change adds no app-bundle weight at all (dev-only tooling, not imported by `App.js` or any
  panel).
