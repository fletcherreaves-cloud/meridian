// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 5 — Data Manager owner note: "nest the Voice
// Performance line items and the Manual Feed section under click-to-expand groups to
// de-clutter the panel." DataManagerPanel's "☁ Cloud-Persisted · Manual Upload" section
// (cloudRows) and its own nested per-period VOICE Performance sub-rows are now both collapsed
// by default behind a clickable group header, two levels deep: expanding the outer "Manual
// Upload" group reveals the inner "VOICE Performance" group header, and only expanding THAT
// reveals the individual period rows.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { DataManagerPanel } from '../views/analytics.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;
afterEach(() => { act(() => root.unmount()); container.remove(); });

function mount(ds) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(DataManagerPanel, { ds, idbCoverage: {}, onClose: () => {} })));
}

function clickRowMatching(pattern) {
  const row = [...container.querySelectorAll('tr')].find(tr => pattern.test(tr.textContent));
  expect(row, `no row matched ${pattern}`).toBeTruthy();
  act(() => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

describe('DataManagerPanel -- Manual Upload / VOICE Performance click-to-expand groups', () => {
  it('Manual Upload section is collapsed by default (its SMG FullScale row hidden)', () => {
    mount({ loaded: true });
    expect(container.textContent).toContain('Cloud-Persisted');
    expect(container.textContent).not.toContain('SMG FullScale Scorecard');
  });

  it('clicking the Manual Upload group header reveals its rows, including the nested VOICE Performance group header (still collapsed)', () => {
    mount({ loaded: true, smgVoicePerf: [{ period: '2026-11', loc: '3708' }, { period: '2026-10', loc: '3708' }] });
    clickRowMatching(/Cloud-Persisted.*Manual Upload/);
    expect(container.textContent).toContain('SMG FullScale Scorecard');
    expect(container.textContent).toContain('VOICE Performance');
    expect(container.textContent).toContain('2 periods');
    // Per-period rows not shown yet -- that's a second, separate click.
    expect(container.textContent).not.toContain('VOICE Performance — 2026-11');
  });

  it('clicking the nested VOICE Performance group header reveals the per-period rows', () => {
    mount({ loaded: true, smgVoicePerf: [{ period: '2026-11', loc: '3708' }, { period: '2026-10', loc: '3708' }] });
    clickRowMatching(/Cloud-Persisted.*Manual Upload/);
    clickRowMatching(/VOICE Performance/);
    expect(container.textContent).toContain('VOICE Performance — 2026-11');
    expect(container.textContent).toContain('VOICE Performance — 2026-10');
  });

  it('the Auto-Synced header no longer claims "+ intraday" (stale vs. the real paused QSRSoft crons)', () => {
    mount({ loaded: true });
    expect(container.textContent).not.toMatch(/Daily ~5am CT \+ intraday/);
    expect(container.textContent).toMatch(/LifeLenz daily ~5am CT/);
  });
});
