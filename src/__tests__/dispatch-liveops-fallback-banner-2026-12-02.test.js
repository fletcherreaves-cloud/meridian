// @vitest-environment happy-dom
// @ts-nocheck
// Owner report (2026-12-02): Live Ops showed yesterday's data at 8am with no indication it had
// fallen back from today -- the date picker DID correctly update (not a lie), but nothing
// explained why, so a glance at "Live Ops" read as live current data. Root cause that morning
// was a genuine ~19h silent LifeLenz DAR pull outage (memory/finding-lifelenz-dar-stale-
// threshold-2026-12-02.md) -- this test covers the UI half of the fix: a visible banner
// whenever fetchRows() falls back to a prior date, naming which date was actually requested.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

let loadDailyActivityMock;

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadDailyActivity: (...a) => loadDailyActivityMock(...a) };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { LiveOpsTab } = await import('../views/signals.js');
const { businessDate } = await import('../engine/swing-feed.js');

// The panel's "today" is the 4am business day (businessDate), not the machine's calendar date, so the
// test must use the same helper: between local midnight and 4am, or when UTC is already on the next
// date, the two differ and a calendar-date test fails on its own clock.
function shiftDay(ymd, n) { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function todayStr() { return businessDate(); }
function yesterdayStr() { return shiftDay(businessDate(), -1); }
const ROW = { loc: '3708', dt_untilserve: 180000, dt_untilstore: 20000, dt_heldtime: 10000, dt_trans_cnt: 5, product_sales: 500 };

let container, root;
beforeEach(() => {});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(LiveOpsTab, { darRows: [], refreshDar: () => {} }));
    // fetchRows() awaits loadDailyActivity() for "today", then (on empty) a SECOND
    // loadDailyActivity() for "yesterday" before its state updates land -- more microtask
    // turns than a single-await fetch needs to fully settle.
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

function bannerText() {
  return container.textContent.match(/⚠ No data for [^.]+\./)?.[0] || null;
}

describe('LiveOpsTab — visible banner when it falls back to a prior date', () => {
  it('shows a banner naming the requested date when today has no data and yesterday does', async () => {
    const today = todayStr(), yesterday = yesterdayStr();
    loadDailyActivityMock = vi.fn(async ({ date }) => (date === today ? [] : [ROW]));
    await mount();
    expect(bannerText()).toContain(today);
    const dateInput = container.querySelector('input[type="date"]');
    expect(dateInput.value).toBe(yesterday); // date picker did move -- banner explains why
  });

  it('shows NO banner when today genuinely has its own data', async () => {
    const today = todayStr();
    loadDailyActivityMock = vi.fn(async () => [ROW]);
    await mount();
    expect(bannerText()).toBeNull();
    expect(container.querySelector('input[type="date"]').value).toBe(today);
  });

  it('clears the banner once the user manually picks a different date', async () => {
    const today = todayStr(), yesterday = yesterdayStr();
    const twoDaysAgo = shiftDay(businessDate(), -2);
    loadDailyActivityMock = vi.fn(async ({ date }) => (date === today ? [] : [ROW]));
    await mount();
    expect(bannerText()).not.toBeNull();
    const dateInput = container.querySelector('input[type="date"]');
    expect(dateInput.value).toBe(yesterday);
    await act(async () => {
      // A genuinely different value than the fallback already landed on -- picking the SAME
      // date React already has tracked for a controlled input can silently no-op the native
      // value setter + dispatched 'change' in a DOM test environment.
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(dateInput, twoDaysAgo);
      dateInput.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(bannerText()).toBeNull();
  });
});
