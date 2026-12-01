// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:duplication] (2026-12-01) — record-day.js's weekly-record rollup used to hand-roll a
// Sunday-anchored week boundary (`dt.getDate() - dt.getDay()`) instead of calling the shared
// `weekStartOf()` helper (src/utils/date.js), which defaults `_weekStartDay` to 3 (Wednesday,
// "McDonald's standard" per that file's own header) and is wired live from
// `settings.weekStartDay` (App.js). weekStartOf()'s own doc comment: "If you find yourself
// computing a week boundary by hand, that is the bug." Confirmed live: this panel's "Best Week"
// records were being grouped Sun-Sat, silently disagreeing with every other weekly view in the
// app (Schedule Summary, Smart Targets, etc.), which all go through weekStartOf() and therefore
// group Wed-Tue by default.
//
// Renders the REAL RecordDayTab (same "render the real component" standard
// dispatch-103-record-day-provisional.test.js's own header already uses for this file), feeds
// one day of sales on a known Wednesday, and confirms the "Week Of" column shows that Wednesday
// itself — not the preceding Sunday the old hand-rolled anchor would have reported.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LOC = '33704'; // Tecumseh, same store the sibling dispatch-103 test already uses

// 2026-08-19 is a real Wednesday (verified via Date.getDay()); the preceding Sunday is
// 2026-08-16. Under the old Sunday-anchored bug, a sale on 2026-08-19 would be grouped under
// week-start 2026-08-16. Under the fix (weekStartOf(), default Wednesday-start), 2026-08-19 IS
// its own week start.
const SALE_DK = '2026-08-19';
const SALES = { [SALE_DK]: 12345 };

vi.mock('../engine/metric-source.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    dailyDataFreshness: () => new Date(SALE_DK + 'T00:00:00'),
    metricSeries: (ds, loc, range, key) => {
      if (String(loc) !== LOC) return {};
      if (key === 'sales') return { ...SALES };
      return {};
    },
  };
});

import { RecordDayTab } from '../views/record-day.js';

function baseDs() {
  return { loaded: true, storeIds: [LOC], laborRows: [] };
}

describe('RecordDayTab — weekly records use the shared Wednesday-start business week (sweep:duplication)', () => {
  let container, root;
  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    try { localStorage.removeItem('mf_day_records_v1'); } catch {}
    vi.useRealTimers();
  });

  it('"Week Of" for the Best Week record is the Wednesday itself, not the preceding Sunday', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-24T15:00:00'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(RecordDayTab, { stores: [{ loc: LOC }], ds: baseDs() }));
    });
    const tabs = [...container.querySelectorAll('button')];
    const salesTab = tabs.find(b => b.textContent.includes('Sales & Volume'));
    expect(salesTab, 'Sales & Volume tab not found').toBeTruthy();
    await act(async () => { salesTab.click(); });

    expect(container.textContent).toContain('Aug 19, 2026');   // the real Wednesday week-start
    expect(container.textContent).not.toContain('Aug 16, 2026'); // the old buggy Sunday anchor
  });
});
