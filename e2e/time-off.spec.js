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
    // With no logged-in profile, balances/requests are empty, but the request form itself
    // (date pickers, submit button) must still render -- this is the exact shape of bug the
    // panel's own null-ds-crash pattern elsewhere in this app has hit before.
    await expect(page.getByText(/request time off/i).first()).toBeVisible();
  });
});
