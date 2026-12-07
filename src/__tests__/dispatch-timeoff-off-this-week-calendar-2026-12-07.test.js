// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: mini calendar strip on the "Off this week" home card (owner ask, 2026-12-07, bl-21 --
// "could show a simple visual calendar... highlighting the specific days teammates are already
// granted off -- so someone deciding when to request their own time off can see at a glance which
// days would stack coverage risk, before they even open the request form"). A lightweight 7-day
// strip for the current week (RequestTab's own card), not a duplicate of TeamCalendarTab's full
// month grid -- reuses the SAME already-store-scoped `offThisWeek` rows that card already
// computed, no new query.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  loadTimeOffRequestDraft: vi.fn().mockResolvedValue(null),
  saveTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  clearTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  getTimeOffOverlapCount: vi.fn().mockResolvedValue(0),
  submitTimeOffRequest: vi.fn().mockResolvedValue({ error: null, id: 'r1' }),
  cancelTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
}));

import { RequestTab } from '../views/time-off.js';
import { thisWeek, dKey } from '../utils/date.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

const week = thisWeek();
const mon = dKey(week.s);
const wed = dKey(new Date(week.s.getTime() + 2 * 86400000));

describe('RequestTab -- "Off this week" mini calendar strip', () => {
  it('renders 7 day cells, showing a count only on the day(s) a teammate is actually off', async () => {
    const requests = [
      // Teammate approved, off Monday-Wednesday -- counted on mon/tue/wed, not elsewhere.
      { id: 'r1', personId: 'teammate-1', loc: '3708', bucket: 'vacation', status: 'approved', startDate: mon, endDate: wed, daysRequested: 3, createdAt: '2026-01-01T00:00:00Z' },
    ];
    const { container } = await mount(h(RequestTab, {
      me: { id: 'me', name: 'Me', accessible_locs: ['0003708'] },
      balances: [], requests, blackouts: [], routing: [], profilesById: { 'teammate-1': { name: 'Jamie Teammate' } },
      staffAssignments: [], roster: [], onSubmitted: () => {},
    }));
    // 7 day cells -- each shows an abbreviated day-of-week label.
    const dows = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const cellsWithDow = [...container.querySelectorAll('div')].filter(d => dows.has((d.textContent || '').trim()));
    expect(cellsWithDow.length).toBe(7);
    // The existing plain list underneath still shows the teammate's name (unchanged behavior).
    expect(container.textContent).toContain('Jamie Teammate');
    // Monday's cell carries a non-zero title (tooltip) saying someone's off; a day with nobody
    // off says so plainly.
    const titles = cellsWithDow.map(c => c.closest('[title]')?.getAttribute('title') || '');
    expect(titles.some(t => t.includes('1 teammate off'))).toBe(true);
    expect(titles.some(t => t === 'Nobody off')).toBe(true);
  });

  it('shows an all-"Nobody off" strip (not hidden entirely) when no teammate is off this week', async () => {
    const { container } = await mount(h(RequestTab, {
      me: { id: 'me', name: 'Me', accessible_locs: ['0003708'] },
      balances: [], requests: [], blackouts: [], routing: [], profilesById: {},
      staffAssignments: [], roster: [], onSubmitted: () => {},
    }));
    const dows = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const cellsWithDow = [...container.querySelectorAll('div')].filter(d => dows.has((d.textContent || '').trim()));
    expect(cellsWithDow.length).toBe(7);
    expect(container.textContent).toContain('Nobody from your store is off this week.');
  });

  it('is omitted entirely for a district/patch-tier viewer with no single store on file', async () => {
    const { container } = await mount(h(RequestTab, {
      me: { id: 'me', name: 'Me', accessible_locs: null },
      balances: [], requests: [], blackouts: [], routing: [], profilesById: {},
      staffAssignments: [], roster: [], onSubmitted: () => {},
    }));
    const dows = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const cellsWithDow = [...container.querySelectorAll('div')].filter(d => dows.has((d.textContent || '').trim()));
    expect(cellsWithDow.length).toBe(0);
    expect(container.textContent).toContain('needs one store');
  });
});
