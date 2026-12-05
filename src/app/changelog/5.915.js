// @ts-nocheck
export default {version:'5.915', date:'2026-12-05', changes:[
  'Visual regression testing (owner-authorized, "the UI surface just grew by 7 more panels in ' +
  'one session... a lightweight Playwright screenshot-diff on a handful of representative panels ' +
  'would catch it, cheaply") -- a new, separate opt-in Playwright suite ' +
  '(`playwright.visual.config.js`, `e2e/visual/visual.spec.js`, `npm run test:e2e:visual`) that ' +
  'pixel-diffs 7 representative panels against committed baseline screenshots using Playwright\'s ' +
  'built-in `toHaveScreenshot()`: the app shell/nav + At-A-Glance home, Curated Home (the new ' +
  'Game Plan/Patch/Ledger home-screen formats), Above-Store One-Pager (data-heavy table), Stream ' +
  'Health and Visit Readiness (tile dashboards), Signals (charts), and Digital Checklists (a ' +
  'form). Reuses the existing `e2e/` smoke suite\'s launch pattern (same localhost ' +
  '`AuthGate.js` auth bypass, same `/opt/pw-browsers/chromium` executablePath) rather than ' +
  'inventing a new one, but lives in its own config/testDir so it never runs as part of the ' +
  'existing `npm run test:e2e` (still exactly its original 2 smoke tests) and stays out of CI, ' +
  'same as that suite, for its own stated reason this time: screenshot diffing is inherently ' +
  'font/GPU/OS-rendering-variant, a worse fit for a shared CI runner than the existing assertion-' +
  'based smoke tests, not just an unproven first slice.',
  'Measured, not assumed, before picking the 7: a probe script found `?panel=curated-home`\'s ' +
  'default district-altitude "Today\'s Focus" render is genuinely non-deterministic across fresh ' +
  'browser contexts in this sandbox session (flag counts and even the loaded row count varied ' +
  'run to run, e.g. "28 stores - 4K rows" vs "28 stores - 10K rows") -- real tenant data racing a ' +
  'render cutoff in THIS session\'s environment, not synthetic/random content (store names in the ' +
  'flagged output were real). So Curated Home\'s screenshot is deliberately clipped to its top ' +
  '205px (header/title/Share button/Huddle banner, confirmed stable) rather than full-page, and ' +
  'the other 6 panels were independently confirmed stable (3 fresh-context reloads each) before ' +
  'being chosen. The page clock is frozen (Playwright\'s `page.clock.install`) so date-driven text ' +
  '(freshness "x days ago" labels, "Week of ..." headers) cannot drift the diff.',
  'Baselines are committed to the repo under `e2e/visual/visual.spec.js-snapshots/` (small, finite ' +
  'set, reviewable in the PR diff) with a generous `maxDiffPixelRatio` tolerance -- tuned for ' +
  'catching structural/CSS/crash regressions cheaply, not pixel-perfect matching against a dataset ' +
  'this sandbox cannot hold still; see `memory/finding-visual-regression-2026-12-05.md` for the ' +
  'full reasoning, the non-determinism finding, and how a future session adds a panel.',
  'Two unrelated, real bugs found in passing while probing panels for determinism (both out of ' +
  'scope here, flagged as follow-up tasks, not fixed): a direct `?panel=inventory` deep link ' +
  'throws once on mount (`Cannot read properties of null (reading \'qsrActSummaryRows\')` in ' +
  '`src/views/inventory.js`, `ds` is briefly null before the dataset hydrates) before the error ' +
  'boundary recovers -- which is why Inventory was not used as this suite\'s data-table panel, ' +
  'Above-Store One-Pager was; and Curated Home\'s own partial-data-load race described above.',
]};
