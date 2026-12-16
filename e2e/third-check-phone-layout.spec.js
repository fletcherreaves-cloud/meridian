// @ts-nocheck
// "Third check" card 11 (2026-12-15) -- phone layout, measured in a real Chromium at 390px and
// 500px on Home, District View and a store page (Pauls Valley):
//   - no horizontal scrollbar (page or main content area)
//   - every top-bar button fully inside the viewport (the account circle used to sit at
//     x=487-513 on a 390px screen, inside the bar's own scroll)
//   - long text wraps inside its box (Recent Events used to be 433px wide on a 390px screen)
//   - the red DATA INCOMPLETE banner is one line, and expands on tap
//
// Supabase is mocked at the network layer (no credentials; every write answered with an empty
// 200): six stores of labor_rows so the real store list / District View / store page render, four
// long org_events for Pauls Valley, and one table forced to fail so the banner appears. Skips
// itself when the dev server has no VITE_SUPABASE_URL (no client to mock). Not wired into CI.
import { test, expect } from '@playwright/test';

const SB = (process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const STORES = ['31357', '3708', '5183', '1111', '2222', '3333'];

function laborRows() {
  const out = [];
  STORES.forEach((loc, si) => { for (let d = 1; d <= 14; d++) out.push({ loc, report_date: '2026-12-' + String(d).padStart(2, '0'), sales: 5200 + si * 300 + d * 20, labor_pct: 0.19 + (si % 3) * 0.01, tpph: 52 + si, ot_hrs: 3, ot_dollar: 80 }); });
  return out;
}
function orgEvents() {
  const note = 'Per the official 2026 OPNAD Marketing Program Start/Stop Dates workbook — limited time offer, all restaurants (confirm POS)';
  return [
    ['2026-12-08', 'school', 'Pauls Valley High School Winter Concert and Christmas Parade downtown'],
    ['2026-12-10', 'promo', 'Dr Pepper Cherry Vanilla LTO launch — all restaurants, confirm POS mapping before open'],
    ['2026-12-12', 'weather', 'Ice storm warning — Garvin County, several roads closed through Sunday noon'],
    ['2026-12-13', 'sports', 'Pauls Valley Panthers regional semifinal vs Plainview Indians at home'],
  ].map(([d, type, label], i) => ({ id: i + 1, loc: '31357', date_start: d, date_end: d, span: false, category: 'local', event_type: type, label, note }));
}

async function mockSupabase(page) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
  const tables = { labor_rows: laborRows(), org_events: orgEvents() };
  await page.route(SB + '/**', async route => {
    const req = route.request(); const u = new URL(req.url()); const m = req.method();
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (m !== 'GET' && m !== 'HEAD') return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '[]' });
    const tbl = u.pathname.replace('/rest/v1/', '');
    if (u.pathname.startsWith('/rest/v1/') && tables[tbl]) {
      const rows = tables[tbl];
      if (m === 'HEAD') return route.fulfill({ status: 200, headers: { ...cors, 'content-range': `0-0/${rows.length}` }, body: '' });
      await new Promise(r => setTimeout(r, 2500)); // resolve after the app's own empty-ds init, like a real network
      const body = +(u.searchParams.get('offset') || 0) === 0 ? rows : [];
      return route.fulfill({ status: 200, headers: { ...cors, 'content-range': `0-${Math.max(0, body.length - 1)}/${rows.length}` }, contentType: 'application/json', body: JSON.stringify(body) });
    }
    if (tbl === 'squadle_checklist_records') return route.fulfill({ status: 500, headers: cors, contentType: 'application/json', body: JSON.stringify({ message: 'statement timeout', code: '57014' }) });
    return route.fulfill({ status: 200, headers: { ...cors, 'content-range': '*/0' }, contentType: 'application/json', body: '[]' });
  });
}

// Everything (visible, not position:fixed) whose right edge passes the viewport and which is not
// inside an intentional horizontal scroller (tab strips, quick-links) -- i.e. content that is cut
// off or drags the page sideways.
function measure(W) {
  const de = document.documentElement;
  const all = [...document.querySelectorAll('body *')];
  const inScroller = el => { let p = el.parentElement; while (p && p !== document.body) { const o = getComputedStyle(p); if (/(auto|scroll)/.test(o.overflowX) && p.scrollWidth > p.clientWidth + 1 && p.clientWidth < W * 0.95) return true; p = p.parentElement; } return false; };
  const past = [];
  for (const el of all) {
    const cs = getComputedStyle(el); if (cs.position === 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') continue;
    const rc = el.getBoundingClientRect(); if (!rc.width || !rc.height) continue;
    if (rc.right > W + 1 && rc.left < W && !inScroller(el)) past.push((el.className || el.tagName).toString().slice(0, 30) + ' "' + (el.innerText || '').slice(0, 30).replace(/\n/g, ' ') + '" right=' + Math.round(rc.right));
  }
  const main = document.querySelector('.mf-main-content');
  const barBtns = [...document.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); return r.height > 0 && r.top < 130 && getComputedStyle(b).position !== 'fixed' && !/Dismiss/.test(b.title || ''); })
    .map(b => ({ t: (b.title || b.innerText || '?').slice(0, 20), l: Math.round(b.getBoundingClientRect().left), r: Math.round(b.getBoundingClientRect().right) }));
  return { pageOverflow: de.scrollWidth - de.clientWidth, mainOverflow: main ? main.scrollWidth - main.clientWidth : 0, past: past.slice(0, 6), barBtns };
}

for (const W of [390, 500]) {
  test.describe(`phone layout @${W}px`, () => {
    test.skip(!SB, 'VITE_SUPABASE_URL not set -- nothing to mock the stores from');
    test.use({ viewport: { width: W, height: 2400 }, isMobile: true, hasTouch: true });

    test('Home, District View and Pauls Valley: no sideways scroll, every top-bar button on screen, banner one line', async ({ page }) => {
      test.setTimeout(120_000);
      await mockSupabase(page);
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page.getByText('DATA INCOMPLETE')).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(6000);
      for (const t of ['Dismiss', 'Skip']) { const b = page.getByRole('button', { name: t, exact: true }); if (await b.count()) await b.first().click().catch(() => {}); }

      // banner: one line (collapsed), expands on tap
      const msg = page.locator('[data-banner-msg]');
      await expect(msg).toHaveAttribute('data-banner-msg', 'collapsed');
      const collapsedH = (await msg.evaluate(el => el.parentElement.getBoundingClientRect().height));
      expect(collapsedH).toBeLessThan(40);
      await msg.locator('xpath=..').click({ position: { x: 20, y: 10 } });
      await expect(msg).toHaveAttribute('data-banner-msg', 'full');
      await msg.locator('xpath=..').click({ position: { x: 20, y: 10 } });
      await expect(msg).toHaveAttribute('data-banner-msg', 'collapsed');

      const check = async (name, expectEvents) => {
        await page.waitForTimeout(1500);
        const r = await page.evaluate(measure, W);
        expect(r.pageOverflow, `${name}: page scrolls sideways`).toBeLessThanOrEqual(0);
        expect(r.mainOverflow, `${name}: main content scrolls sideways`).toBeLessThanOrEqual(0);
        expect(r.past, `${name}: content past the right edge`).toEqual([]);
        for (const b of r.barBtns) { expect(b.l, `${name}: ${b.t} cut off left`).toBeGreaterThanOrEqual(0); expect(b.r, `${name}: ${b.t} cut off right`).toBeLessThanOrEqual(W); }
        expect(r.barBtns.some(b => /Account/.test(b.t)), `${name}: account button present`).toBe(true);
        if (expectEvents) await expect(page.getByText('RECENT EVENTS')).toBeVisible();
      };

      await check('home', false);
      await page.locator('button:has-text("☰")').first().click();
      await page.getByText('District View', { exact: true }).first().click();
      await check('district', false);
      await page.getByText(/Pauls Valley/).first().click();
      await check('store', true);
    });
  });
}
