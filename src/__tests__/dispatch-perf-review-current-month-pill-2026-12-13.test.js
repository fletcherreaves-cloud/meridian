// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 5 — Performance Reviews owner note: "add a
// visible current/in-progress month pill or badge, visually distinct from completed months, so
// it's clear at a glance which month is still open." KPIGrid's month-column headers previously
// rendered every month identically (just the month name) -- no way to tell, at a glance, which
// column is the real calendar month still in progress vs. a closed one. Renders the REAL
// KPIGrid component, same precedent as dispatch-149-kpigrid-lock-override.test.js.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { KPIGrid } = await import('../views/performance-reviews.js');

const cfg = {
  metrics: {
    rgr: [
      { key: 'oepe', label: 'OEPE (Peaks, sec)', weight: 1, better: 'lower', unit: 'abs',
        scored: true, t: [-5, 5, 10], src: 'manual', field: 'oepe' },
    ],
  },
};
const metrics = cfg.metrics.rgr;
const mths = [1, 2, 3];
const qKeys = ['q1'];
const months = { 1: { year: 2026, month: 1 }, 2: { year: 2026, month: 2 }, 3: { year: 2026, month: 3 } };

let container, root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
  vi.useRealTimers();
});

function mount(props) {
  act(() => {
    root.render(React.createElement(KPIGrid, { metrics, months, rawMonths: months, mths, qKeys, setMonthKPI: () => {}, cfg, ...props }));
  });
}

describe('KPIGrid -- current/in-progress month pill', () => {
  it('shows the "In Progress" pill on the column matching real today, when reviewYear matches', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-15T12:00:00Z'));
    mount({ reviewYear: 2026 });
    expect(container.textContent).toContain('In Progress');
    // Exactly one column should carry it -- Feb (month 2), not Jan or Mar.
    const pills = [...container.querySelectorAll('span')].filter(s => s.textContent.includes('In Progress'));
    expect(pills.length).toBe(1);
  });

  it('shows no pill at all when reviewYear is omitted (backward compatible with existing call sites)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-15T12:00:00Z'));
    mount({}); // no reviewYear
    expect(container.textContent).not.toContain('In Progress');
  });

  it('shows no pill when reviewYear does not match the real current year (a past or future review)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-15T12:00:00Z'));
    mount({ reviewYear: 2025 });
    expect(container.textContent).not.toContain('In Progress');
  });
});
