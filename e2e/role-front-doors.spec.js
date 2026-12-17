// @ts-nocheck
// Card 6 (role front doors) -- measured in a real Chromium at 390x844.
// How the role is forced: AuthGate bypasses auth on localhost, but App.js still resolves the role from the signed-in
// user's `profiles` row. So this spec seeds a fake supabase-js session in localStorage and answers the network
// itself (page.route): /auth/v1/user -> a fake user, /rest/v1/profiles -> {role, accessible_locs}, a few generic
// fixture rows for Daily Glimpse and the LifeLenz shift list, everything else an empty 200. The app then takes its
// REAL landing path (profile load -> landingPanelFor -> goRoute) exactly as a deployed login would. No owner data:
// every value below is a made-up fixture. Skips itself when the dev server has no VITE_SUPABASE_URL.
//   VITE_SUPABASE_URL=https://mock.example.supabase.co VITE_SUPABASE_ANON_KEY=sb_publishable_mock \
//     npx playwright test e2e/role-front-doors.spec.js
import { test, expect } from '@playwright/test';

const SB = (process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const ref = SB ? new URL(SB).hostname.split('.')[0] : 'mock';
const iso = d => d.toISOString().slice(0, 10);
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const FAKE_JWT = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'user-1', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }), 'sig'].join('.');
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };

function glimpse(locs) {
  const out = [];
  locs.forEach((loc, i) => { for (let n = 0; n < 8; n++) out.push({ loc, date: iso(daysAgo(n)), oepe: 150 + i * 5 + n, labor_pct: 0.2 + i * 0.01, all_net_sales: 9000 + i * 500, gc: 600 + i * 20 }); });
  return out;
}
function shifts(loc) {
  const t = new Date(); const day = iso(t);
  return ['A', 'B', 'C', 'D', 'E', 'F'].map((n, i) => ({ shift_id: 's' + i, loc, date: day, shift_start: `${day}T${String(11 + i).padStart(2, '0')}:00:00Z`, shift_end: `${day}T${String(19 + i).padStart(2, '0')}:00:00Z`, assigned_employment_id: 'e' + i, employee_name: 'Crew Member ' + n, role_name: i === 0 ? 'Manager' : 'Crew', is_absent: false }));
}

async function mock(page, { role, locs }) {
  await page.addInitScript(([key, jwt]) => {
    localStorage.setItem(key, JSON.stringify({ access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'user-1', email: 'test@example.com', aud: 'authenticated' } }));
    localStorage.setItem('mf_onboarding_done', 'true');
    localStorage.setItem('mf_data_policy_v1', '1');
  }, [`sb-${ref}-auth-token`, FAKE_JWT]);
  await page.route(SB + '/**', async route => {
    const req = route.request(); const u = new URL(req.url()); const m = req.method();
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (body, extra = {}) => route.fulfill({ status: 200, headers: { ...cors, ...extra }, contentType: 'application/json', body: JSON.stringify(body) });
    if (u.pathname === '/auth/v1/user') return json({ id: 'user-1', email: 'test@example.com', aud: 'authenticated' });
    if (m !== 'GET' && m !== 'HEAD') return json([]);
    const tbl = u.pathname.replace('/rest/v1/', '');
    if (tbl === 'profiles') return json({ role, name: 'Test User', email: 'test@example.com', accessible_locs: locs.map(l => l.padStart(7, '0')), is_developer: false });
    const rows = tbl === 'daily_glimpse_daily' ? glimpse(locs) : tbl === 'lifelenz_shift_assignments' ? shifts(locs[0].padStart(7, '0')) : [];
    const body = +(u.searchParams.get('offset') || 0) === 0 ? rows : [];
    return json(m === 'HEAD' ? '' : body, { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' });
  });
}

test.describe('role front doors @390x844', () => {
  test.skip(!SB, 'VITE_SUPABASE_URL not set');
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('GM with one store lands on My Store Today: one screen, no sideways scroll', async ({ page }) => {
    test.setTimeout(90_000);
    await mock(page, { role: 'gm', locs: ['3708'] });
    await page.goto('/');
    await expect(page.getByTestId('my-store-today')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId('store-name')).toHaveText('Ardmore-Broadway');
    await expect(page.getByTestId('store-picker')).toHaveCount(0);
    await expect(page.getByTestId('crew-list')).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    // Worst case = three alert rows. The fixture feed yields fewer, so clone the first row up to three (layout-only).
    await page.evaluate(() => { const rows = document.querySelectorAll('[data-testid=alert-row]'); if (rows.length && rows.length < 3) for (let i = rows.length; i < 3; i++) rows[0].parentNode.appendChild(rows[0].cloneNode(true)); });
    const m = await page.evaluate(() => {
      const de = document.documentElement;
      const main = document.querySelector('.mf-main-content');
      const panel = document.querySelector('[data-testid=my-store-today]').getBoundingClientRect();
      return { pageOverflowX: de.scrollWidth - de.clientWidth, mainOverflowX: main ? main.scrollWidth - main.clientWidth : 0,
        mainScrollY: main ? main.scrollHeight - main.clientHeight : 0, panelBottom: Math.round(panel.bottom), panelRight: Math.round(panel.right), docHeight: de.scrollHeight, alertRows: document.querySelectorAll('[data-testid=alert-row]').length };
    });
    console.log('MEASURE', JSON.stringify(m));
    expect(m.pageOverflowX).toBeLessThanOrEqual(0);
    expect(m.mainOverflowX).toBeLessThanOrEqual(0);
    expect(m.mainScrollY).toBeLessThanOrEqual(1);       // nothing to scroll to: it is one screen
    expect(m.panelRight).toBeLessThanOrEqual(390);
    expect(m.panelBottom).toBeLessThanOrEqual(844);   // the whole panel, all five blocks, is above the fold
    await page.screenshot({ path: process.env.FRONT_DOOR_SHOT || 'test-results/my-store-today-390x844.png', fullPage: false });
  });

  test('Area Supervisor lands on a heatmap of only their stores', async ({ page }) => {
    test.setTimeout(90_000);
    await mock(page, { role: 'area_supervisor', locs: ['3708', '5183'] });
    await page.goto('/');
    await expect(page.getByTestId('patch-front-door')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId('patch-front-door')).toContainText('2 stores', { timeout: 30_000 });
    const text = await page.getByTestId('patch-front-door').innerText();
    expect(text).not.toContain('Durant');
    await page.screenshot({ path: process.env.FRONT_DOOR_SHOT_PATCH || 'test-results/patch-front-door-390x844.png' });
  });
});
