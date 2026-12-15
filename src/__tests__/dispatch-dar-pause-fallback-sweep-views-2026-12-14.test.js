// @vitest-environment happy-dom
// @ts-nocheck
// Dispatch 2026-12-14 sweep (memory/finding-dar-pause-fallback-wiring-sweep-2026-12-14.md) --
// three view-layer readers of qsr_daily_activity that ran their OWN direct supabase query with
// zero fallback, found by tracing (not grepping) every remaining qsr_daily_activity consumer
// after the earlier same-day fixes to loadQsrActSummary and At-A-Glance's ctrlAuto:
//
// 1. store-analytics.js's DaypartPaceCard -- always targets 'today' or 'yesterday', i.e. a date
//    inside the DAR pause for the pause's entire duration. Was reading "No data for this period"
//    for every store, every day, since 2026-11-17, despite real dar_rows manual data existing.
// 2. morning-brief.js's TodayPaceCard -- its own-fetch path (used whenever the owner picks a
//    Morning Brief date that doesn't match the shared darRows' date) had the same gap.
// 3. labor-tools.js's StoreKBEditor -- the "Primary Daypart" auto-pull's trailing-90-day
//    product_sales query had no fallback, silently narrowing its real window by the pause length.
//
// Renders the REAL components against a mocked Postgrest-shaped '@supabase/supabase-js' client
// (same harness as dispatch-dar-3tier-fallback-2026-12-10.test.js) -- NOT a mock of
// '../lib/supabase.js' -- so this exercises the real withDarAutoFallback through the real
// component, per CLAUDE.md's "would this verification still pass if the change were reverted?"
// rule.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const __fakeConfig = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const cfg = __fakeConfig[table];
      const chain = {
        select() { return chain; },
        gte() { return chain; },
        lte() { return chain; },
        in() { return chain; },
        eq() { return chain; },
        order() { return chain; },
        limit() { return chain; },
        single() { return chain; },
        range() { return chain; },
        gt() { return chain; },
        then(resolve) {
          return resolve(cfg && cfg.page ? cfg.page() : { data: [], error: null });
        },
      };
      return chain;
    },
  }),
}));

async function flush(container, maxTicks = 20) {
  let last;
  for (let i = 0; i < maxTicks; i++) {
    await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    if (container.textContent === last) return;
    last = container.textContent;
  }
}

beforeEach(() => {
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('DaypartPaceCard (store-analytics.js) — manual-fallback rows reach the real card', () => {
  it('qsr_daily_activity empty for today, dar_rows manual has a real Breakfast sale -> renders real data, not "No data"', async () => {
    vi.resetModules();
    const { DaypartPaceCard, daypartTargetDate } = await import('../views/store-analytics.js');
    const targetDate = daypartTargetDate('today');

    __fakeConfig['qsr_daily_activity'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['lifelenz_dar'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['dar_rows'] = {
      page: () => ({
        data: [{ loc: '3708', date: targetDate, hour: '08:00', sales: 650, gc: 50 }],
        error: null,
      }),
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(React.createElement(DaypartPaceCard, { loc: '3708' })); });
    await flush(container);

    expect(container.textContent).not.toContain('No data for');
    expect(container.textContent).toContain('$650');

    act(() => { root.unmount(); });
    container.remove();
  });
});

describe('TodayPaceCard (morning-brief.js) — own-fetch path (briefDate != shared darRows date)', () => {
  it('owner picks a Morning Brief date with no matching shared darRows -> own fetch falls through to dar_rows manual', async () => {
    vi.resetModules();
    const { TodayPaceCard } = await import('../features/morning-brief.js');
    const pickedDate = new Date('2026-12-05T12:00:00');
    const pickedDateStr = '2026-12-05';

    __fakeConfig['qsr_daily_activity'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['lifelenz_dar'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['dar_rows'] = {
      page: () => ({
        data: [
          { loc: '3708', date: pickedDateStr, hour: '12:00', sales: 900, gc: 70 },
          { loc: '5183', date: pickedDateStr, hour: '12:00', sales: 300, gc: 20 },
        ],
        error: null,
      }),
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    // darRows deliberately NOT matching pickedDateStr (simulates App.js's shared darRows always
    // being 'today', while the owner has picked a different Morning Brief date) -- this is what
    // routes the card into its own-fetch effect instead of using the shared prop.
    await act(async () => {
      root.render(React.createElement(TodayPaceCard, {
        date: pickedDate,
        darRows: [{ dt: '2099-01-01', hour_slot: '12:00', product_sales: 0 }],
      }));
    });
    await flush(container);

    expect(container.textContent).toContain('District Pace');
    expect(container.textContent).toContain('$1.2K'); // 900 + 300 summed district-wide
    act(() => { root.unmount(); });
    container.remove();
  });
});

describe('StoreKBEditor (labor-tools.js) — Primary Daypart auto-pull picks up fallback rows', () => {
  it('qsr_daily_activity empty for the trailing-90-day window, LifeLenz DAR has real Breakfast-only activity -> Primary Daypart auto-pulls "Breakfast"', async () => {
    vi.resetModules();
    const { StoreKBEditor } = await import('../views/labor-tools.js');

    __fakeConfig['qsr_daily_activity'] = { page: () => ({ data: [], error: null }) };
    __fakeConfig['store_vlh_config'] = { page: () => ({ data: [], error: null }) };
    // Real plurality (per primaryDaypartFromMix's own >=30% + >=8pt-lead rule) needs ALL the
    // fallback rows concentrated in one daypart -- every LifeLenz row below lands in a real
    // Breakfast hour_slot (06:00-11:00).
    __fakeConfig['lifelenz_dar'] = {
      page: () => ({
        data: [
          { loc: '0003708', dt: '2026-12-01', start_time: '2026-12-01T12:00:00Z', net_sales: 1000, transactions: 80 },
          { loc: '0003708', dt: '2026-12-02', start_time: '2026-12-02T12:00:00Z', net_sales: 1000, transactions: 80 },
        ],
        error: null,
      }),
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(StoreKBEditor, {
        onClose: () => {}, ds: {}, stores: [{ loc: '3708' }],
      }));
    });
    await flush(container);

    // Switch to the Profile tab, where the Primary Daypart field (and its auto-pull badge) live.
    const profileTabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Profile'));
    expect(profileTabBtn).toBeTruthy();
    await act(async () => { profileTabBtn.click(); });
    await flush(container);

    const daypartSelect = [...container.querySelectorAll('select')]
      .find(s => s.parentElement && s.parentElement.textContent.includes('Primary Daypart'));
    expect(daypartSelect).toBeTruthy();
    expect(daypartSelect.value).toBe('Breakfast');
    expect(container.textContent).toContain('Auto (sales mix, 90d)');

    act(() => { root.unmount(); });
    container.remove();
  });
});
