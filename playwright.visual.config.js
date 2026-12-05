// @ts-nocheck
// Visual regression screenshot-diff suite. Deliberately a SEPARATE config/testDir from
// playwright.config.js (the existing e2e/ smoke suite), not an addition to it, so:
//   (a) `npm run test:e2e` keeps running exactly its original 2 assertion-based smoke tests —
//       adding screenshot tests to that testDir would silently make every future `test:e2e` run
//       want baseline images or fail without them.
//   (b) this suite can be opted into/out of independently (see e2e/visual/README.md and
//       memory/finding-visual-regression-2026-12-05.md for why it is NOT wired into CI).
// Reuses the smoke suite's actual launch mechanics verbatim (same dev-server webServer, same
// /opt/pw-browsers/chromium executablePath — do not run `playwright install`, see CLAUDE.md's
// environment note and e2e/README.md) rather than inventing a second way to boot the app.
import { defineConfig, devices } from '@playwright/test';

const PORT = 4319; // same port as playwright.config.js — never run both suites at once

export default defineConfig({
  testDir: './e2e/visual',
  // Serial, not fullyParallel — screenshot tests share one dev server + one real Chromium
  // process; running them one at a time avoids resource contention between tests skewing
  // render timing (this sandbox runs many concurrent sessions sharing CPU — see CLAUDE.md),
  // and this suite is small enough (7 tests) that serial execution is still fast.
  workers: 1,
  timeout: 90_000, // generous: each test loads the real app + settles a live data fetch
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  // Tuned for "did this panel visibly break", not pixel-perfect matching — see this suite's own
  // README for why a live-data-backed dashboard can never hold perfectly still, and why a
  // generous tolerance here is the correct choice rather than a workaround.
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.02,
      threshold: 0.3,
    },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { executablePath: '/opt/pw-browsers/chromium' }, // stable symlink
      },
    },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
