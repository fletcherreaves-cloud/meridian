// @vitest-environment happy-dom
// @ts-nocheck
// Sync Now on the Daily Activity Feed (Duet card req-1797520174508, 2026-12-17): the post-sync reload went
// through App's refreshDar, whose 30-minute throttle swallowed it, so the screen said fresh data loaded when
// nothing was re-read. It also used the calendar date instead of the 4am business day. Rendered through the
// real LiveOpsTab so reverting either call-site change fails this.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadDailyActivity: async ({ date }) => [{ loc: '0003708', dt: date, hour_slot: '06:00', product_sales: 500, mean_sales: 500 }],
    loadLifelenzDarFreshness: async () => null,
    triggerDarSync: async () => ({ ok: true }),
  };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { LiveOpsTab } = await import('../views/signals.js');
const { businessDate } = await import('../utils/date.js');

let container, root;
afterEach(() => { if (root) { act(() => root.unmount()); container.remove(); root = null; } vi.useRealTimers(); });

describe('Daily Activity Feed Sync Now', () => {
  it('forces the shared reload for the business day', async () => {
    const refreshDar = vi.fn();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(React.createElement(LiveOpsTab, { darRows: [], refreshDar })); });
    await act(async () => {});
    const btn = [...container.querySelectorAll('button')].find(b => /Sync Now/.test(b.textContent));
    expect(btn).toBeTruthy();
    await act(async () => { btn.click(); });
    await act(async () => {});
    expect(refreshDar).toHaveBeenCalledWith(businessDate(), { force: true });
    expect(container.querySelector('input[type="date"]').value).toBe(businessDate());
  });
});
