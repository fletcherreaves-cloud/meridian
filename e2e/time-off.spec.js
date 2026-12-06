// @ts-nocheck
// E2E coverage for the Time Off panel beyond the shell -- see e2e/README.md for the general
// shape (AuthGate bypasses auth on localhost, no real session/profile/RBAC). Added 2026-12-06
// while hardening the Time Off build end-to-end: with no profile, the panel renders in its
// "logged in as nobody" shape (isAdmin=false, no requests), so this exercises the My Time Off
// tab's render-without-crashing path and the panel's own error handling, not role-gated admin
// screens or real data -- that would need a real Supabase session this sandbox doesn't have.
import { test, expect } from '@playwright/test';

test.describe('Time Off panel', () => {
  test('loads via deep link without a fatal error', async ({ page }) => {
    const consoleErrors = [];
    page.on('pageerror', err => consoleErrors.push('pageerror: ' + err.message));
    page.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push('console.error: ' + msg.text());
    });

    await page.goto('/?panel=time-off');
    await expect(page.getByText('Loading Meridian…')).toHaveCount(0, { timeout: 30_000 });

    const skip = page.getByRole('button', { name: 'Skip' });
    if (await skip.isVisible().catch(() => false)) await skip.click();

    // The panel's own title/subtitle (RoutePanelShell), not a generic shell element -- proves
    // the deep link actually routed to Time Off, not just that the shell booted.
    await expect(page.getByText('Time Off').first()).toBeVisible({ timeout: 15_000 });

    const bodyText = await page.locator('body').innerText();
    expect(bodyText.trim().length).toBeGreaterThan(0);

    const unexpected = consoleErrors.filter(e =>
      !/favicon|Failed to load resource|net::ERR_/.test(e)
    );
    expect(unexpected, unexpected.join('\n')).toEqual([]);
  });

  test('My Time Off tab renders the request form without crashing', async ({ page }) => {
    await page.goto('/?panel=time-off');
    await expect(page.getByText('Loading Meridian…')).toHaveCount(0, { timeout: 30_000 });
    const skip = page.getByRole('button', { name: 'Skip' });
    if (await skip.isVisible().catch(() => false)) await skip.click();

    await expect(page.getByText('My Time Off').first()).toBeVisible({ timeout: 15_000 });
    // With no logged-in profile, balances/requests are empty, but the Home layout itself (the
    // "+ Request Time Off" button, which opens the request form -- date pickers, submit button --
    // in a modal, per the 2026-12-06 mockup rebuild) must still render without crashing -- this is
    // the exact shape of bug the panel's own null-ds-crash pattern elsewhere in this app has hit
    // before.
    const openBtn = page.getByRole('button', { name: /request time off/i }).first();
    await expect(openBtn).toBeVisible();
    await openBtn.click();
    await expect(page.getByRole('button', { name: /submit request/i })).toBeVisible();
  });

  // Added alongside the Team Calendar tab (2026-12-06). With no logged-in profile the Approvals/
  // Admin tabs don't render (isAdmin=false, no oversight), but Team Calendar is unconditional --
  // everyone can see the shared calendar -- so this is real coverage of the new tab's render path,
  // not just the request form this file already covered.
  test('Team Calendar tab renders a month grid and opens a day with no crash, at desktop width', async ({ page }) => {
    const consoleErrors = [];
    page.on('pageerror', err => consoleErrors.push('pageerror: ' + err.message));
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push('console.error: ' + msg.text()); });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/?panel=time-off');
    await expect(page.getByText('Loading Meridian…')).toHaveCount(0, { timeout: 30_000 });
    const skip = page.getByRole('button', { name: 'Skip' });
    if (await skip.isVisible().catch(() => false)) await skip.click();

    await page.getByRole('button', { name: 'Team Calendar' }).click();
    // The 2026-12-06 mockup rebuild replaced the old eyebrow line with the legend row -- "Blackout"
    // is always present (a real, never-empty legend entry), unlike the leave-type entries, which
    // depend on real requests existing.
    await expect(page.getByText('Blackout', { exact: true })).toBeVisible({ timeout: 15_000 });
    // Day "1" always exists in the current month's grid regardless of what day it is today.
    await page.getByRole('button', { name: '1', exact: true }).first().click();
    await expect(page.getByText('No requests cover this date')).toBeVisible();
    // Close the drill-down modal.
    await page.getByRole('button', { name: 'Close' }).click();

    const unexpected = consoleErrors.filter(e => !/favicon|Failed to load resource|net::ERR_/.test(e));
    expect(unexpected, unexpected.join('\n')).toEqual([]);
  });

  test('Team Calendar tab renders at a phone-width viewport with no horizontal overflow', async ({ page }) => {
    const consoleErrors = [];
    page.on('pageerror', err => consoleErrors.push('pageerror: ' + err.message));
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push('console.error: ' + msg.text()); });

    await page.setViewportSize({ width: 390, height: 844 }); // iPhone-12-shaped
    await page.goto('/?panel=time-off');
    await expect(page.getByText('Loading Meridian…')).toHaveCount(0, { timeout: 30_000 });
    const skip = page.getByRole('button', { name: 'Skip' });
    if (await skip.isVisible().catch(() => false)) await skip.click();

    await page.getByRole('button', { name: 'Team Calendar' }).click();
    await expect(page.getByText('Blackout', { exact: true })).toBeVisible({ timeout: 15_000 });

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1); // +1 for sub-pixel rounding

    const unexpected = consoleErrors.filter(e => !/favicon|Failed to load resource|net::ERR_/.test(e));
    expect(unexpected, unexpected.join('\n')).toEqual([]);
  });
});
