// @vitest-environment happy-dom
// @ts-nocheck
// Live Ops relocation (owner decision, 2026-12-11, verbatim): "I would also propose that Live
// Ops really doesn't belong in Signals. Seems to be more of an operational panel. That's how it
// is generally used in restaurants. no one will look for it in Signals." Live Ops moved out of
// the Signals panel into its own standalone panel-registry entry ('live-ops',
// src/views/live-ops.js's LiveOpsPanel), rendered via App.js's routePanel==='live-ops' case.
// LiveOpsTab itself (src/views/signals.js) is UNCHANGED internally -- only where/how it's
// rendered moved.
//
// Per CLAUDE.md's panel-contract standing rule (the #52/#61 "promotion test" convention): a test
// that only checks the registry entry's fields by string equality is not sufficient on its own --
// it must prove the panel actually renders real content under the real routing path. Both are
// covered below.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import * as fs from 'node:fs';
import * as path from 'node:path';

let loadDailyActivityMock;
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadDailyActivity: (...a) => loadDailyActivityMock(...a) };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { PANEL_BY_ID } = await import('../app/panel-registry.js');
const { visibleSignalsTabIds, SIGNALS_ANALYST_TAB_IDS } = await import('../views/signals.js');
const { LiveOpsPanel } = await import('../views/live-ops.js');

describe('panel-registry — live-ops entry', () => {
  it('exists, is a real nav/route panel, same perm Signals always used', () => {
    const p = PANEL_BY_ID['live-ops'];
    expect(p, 'live-ops panel missing from registry').toBeTruthy();
    expect(p.kind).toBe('nav');
    expect(p.route).toBe(true);
    expect(p.perm).toBe('analytics.store'); // same as 'signals' -- pure relocation, not an RBAC change
    expect(p.section).toBe('daily');
    expect(p.label).toBe('Daily Activity Feed'); // relabeled 2026-12-13, label-only (owner ask)
  });
});

describe('Signals — Live Ops tab fully removed (relocated, not duplicated)', () => {
  it('liveops is absent from every tab-visibility result, at every analyst-tab gate', () => {
    expect(visibleSignalsTabIds(false)).not.toContain('liveops');
    expect(visibleSignalsTabIds(true)).not.toContain('liveops');
    expect(visibleSignalsTabIds(undefined)).not.toContain('liveops');
  });

  it('visibleSignalsTabIds now defaults its analyst-tab split off a 9-tab list, not 10', () => {
    // Guards against Live Ops quietly coming back as a 10th id if this ever regresses.
    expect(visibleSignalsTabIds(true).length).toBe(9);
    expect(visibleSignalsTabIds(true)).toEqual(
      expect.arrayContaining(['projacc', 'parkoepe', 'controls', 'builtin', 'corr', 'csat', ...SIGNALS_ANALYST_TAB_IDS])
    );
  });
});

describe('App.js — live-ops is wired as a real routed panel, not an orphan', () => {
  const APP = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');

  it('has a dispatch handler that opens it via goRoute', () => {
    expect(APP).toMatch(/if\(modal===['"]live-ops['"]\)\s*perm\('analytics\.store'\)&&goRoute\('live-ops'\)/);
  });

  it('renders LiveOpsPanel under routePanel===\'live-ops\', wrapped in RoutePanelShell', () => {
    const i = APP.indexOf("routePanel==='live-ops'");
    expect(i, "routePanel==='live-ops' case not found in App.js").toBeGreaterThan(-1);
    const seg = APP.slice(i, i + 400);
    expect(seg).toContain('RoutePanelShell');
    expect(seg).toContain('LiveOpsPanel');
  });

  it('the old modal===\'signals\' deep link no longer forces the (now-gone) liveops tab', () => {
    const i = APP.indexOf("modal==='signals'");
    const seg = APP.slice(i, i + 120);
    expect(seg).not.toContain('liveops');
  });
});

// ── Promotion-style render test ──────────────────────────────────────────────────────────────
// Mounts LiveOpsPanel exactly as App.js's routePanel==='live-ops' case does (same props:
// darRows, refreshDar) and proves real Live Ops content renders through it -- not just that the
// registry says it should. This is the bar #52/#61 set: string-equality on section/kind alone
// would have passed even with the render path totally broken.
let container, root;
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); container = null; root = null; });

async function mountLiveOpsPanel(rows) {
  loadDailyActivityMock = vi.fn(async () => rows);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(LiveOpsPanel, { darRows: [], refreshDar: () => {} }));
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

describe('LiveOpsPanel — promotion-style render test', () => {
  it('renders the real Live Ops table (store name, hour-slot count) through the new standalone panel', async () => {
    const rows = [
      { loc: '3708', hour_slot: '06:00', product_sales: 1240.55, mean_sales: 1000 },
      { loc: '3708', hour_slot: '07:00', product_sales: 985.10, mean_sales: 900 },
    ];
    await mountLiveOpsPanel(rows);
    expect(container.textContent).toContain('Ardmore-Broadway');
    expect(container.textContent).toContain('stores');
    expect(container.textContent).toContain('hour-slots');
  });

  it('shows no export/print toolbar before any data has loaded (same hide-until-ready convention Signals used)', async () => {
    await mountLiveOpsPanel([]);
    expect(container.textContent).not.toContain('Print Report');
  });
});
