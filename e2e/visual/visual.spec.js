// @ts-nocheck
// Visual regression: screenshot-diff a handful of representative panels against committed
// baselines using Playwright's built-in toHaveScreenshot(). See e2e/visual/README.md and
// memory/finding-visual-regression-2026-12-05.md for scope, the non-determinism finding that
// shaped panel selection, and how to add a panel.
import { test, expect } from '@playwright/test';

// Frozen so date-driven text (freshness "x days ago" labels, "Week of …" headers) can't drift
// the diff from one run to the next. The exact instant is arbitrary and permanent — it is a test
// clock, not meant to track real "today". Installed before navigation, per Playwright's own
// recommendation, so every in-page `Date.now()`/`new Date()` call sees it from first paint.
const FROZEN_TIME = new Date('2026-12-05T18:00:00Z');

async function openPanel(page, path) {
  await page.clock.install({ time: FROZEN_TIME });
  await page.goto(path, { waitUntil: 'load' });

  // Same app-boot gate as e2e/smoke.spec.js — AuthGate.js bypasses auth on localhost, so this
  // clears into the real app shell, not a login card.
  await expect(page.getByText('Loading Meridian…')).toHaveCount(0, { timeout: 30_000 });

  // The first-run onboarding tour auto-opens over EVERY fresh session on EVERY panel (measured —
  // it is not Home-specific), so every panel screenshot needs this dismissed or the baseline is
  // just a picture of the tour modal. Matches smoke.spec.js's own dismiss pattern.
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible().catch(() => false)) await skip.click();

  // Let in-flight data fetches settle before screenshotting — most panels render a "Loading…"
  // placeholder until their first fetch resolves, and networkidle is a generic, panel-agnostic
  // way to wait that out without hand-maintaining a per-panel ready condition.
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(500);
}

test.describe('visual regression — representative panels', () => {
  // ── App shell / nav + At-A-Glance (Home) ──────────────────────────────────────────────
  // Covers the "main app shell/nav" requirement directly: sidebar nav, top bar, location
  // pills, and the view==='command' default landing panel (At-A-Glance) all in one render.
  // Confirmed stable across repeated fresh-context loads before being chosen (unlike Curated
  // Home below) — see the memory file for the measurement.
  test('app shell + At-A-Glance home', async ({ page }) => {
    await openPanel(page, '/');
    await expect(page).toHaveScreenshot('shell-home.png', { fullPage: false });
  });

  // ── Curated Home — the new Game Plan / The Patch / The Ledger home-screen formats ────────
  // Deliberately NOT a full-page screenshot. Measured (see memory file): this panel's default
  // district-altitude "Today's Focus" render is genuinely non-deterministic in this sandbox —
  // real tenant data races a render cutoff, varying flag counts and even the loaded row count
  // between fresh page loads. Clipping to the top 205px captures the panel's own header, title,
  // Share button and Huddle banner (all confirmed stable across that same race) — enough to
  // catch "this panel's shell/header broke or stopped mounting" without false-failing on a data
  // race this harness isn't trying to solve.
  test('curated home — header/chrome (clipped, data body excluded)', async ({ page }) => {
    await openPanel(page, '/?panel=curated-home');
    await expect(page).toHaveScreenshot('curated-home-header.png', {
      clip: { x: 0, y: 0, width: 1280, height: 205 },
    });
  });

  // ── Data-heavy table panel ────────────────────────────────────────────────────────────
  // Above-Store One-Pager: cross-store rollup table/report, route:true. Confirmed stable
  // across repeated fresh-context loads. (Inventory was tried first and dropped — it throws
  // once on a direct deep link before its error boundary recovers; see the memory file and the
  // follow-up task filed for it. Not this panel's concern to fix.)
  test('above-store one-pager (data table)', async ({ page }) => {
    await openPanel(page, '/?panel=above-store');
    await expect(page).toHaveScreenshot('above-store.png', { fullPage: true });
  });

  // ── Dashboard / tile panels ────────────────────────────────────────────────────────────
  test('stream health (tile dashboard)', async ({ page }) => {
    await openPanel(page, '/?panel=stream-health');
    await expect(page).toHaveScreenshot('stream-health.png', { fullPage: true });
  });

  test('visit readiness (tile dashboard)', async ({ page }) => {
    await openPanel(page, '/?panel=visit-readiness');
    await expect(page).toHaveScreenshot('visit-readiness.png', { fullPage: true });
  });

  // ── Chart / correlation panel ──────────────────────────────────────────────────────────
  test('signals (charts + tiles)', async ({ page }) => {
    await openPanel(page, '/?panel=signals');
    await expect(page).toHaveScreenshot('signals.png', { fullPage: true });
  });

  // ── Form / editor panel ────────────────────────────────────────────────────────────────
  test('digital checklists (form)', async ({ page }) => {
    await openPanel(page, '/?panel=checklist-fill');
    await expect(page).toHaveScreenshot('checklist-fill.png', { fullPage: true });
  });
});
