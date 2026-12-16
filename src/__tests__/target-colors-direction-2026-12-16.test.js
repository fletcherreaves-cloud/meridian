// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797474900002 -- "Colors by direction: beating the target is green."
// tolStatus used Math.abs(cur - off), so a store far BETTER than its target went yellow, then red.
// These tests drive the real consumers (UnifiedTargetsPanel, the At-A-Glance Tolerance Status tile,
// buildStore's morning-brief findings), not just tolStatus, so reverting a caller's wiring fails here.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.window = globalThis.window || {};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { AtAGlance } from '../views/at-a-glance.js';
import { UnifiedTargetsPanel } from '../views/store-dash.js';
import { DEFAULT_TARGETS, DEF_SETTINGS } from '../constants.js';
import { TOL_METRICS, TOL_ROLLUP_METRICS, tolStatus, tolDirectionFor } from '../engine/tolerance-status.js';
const { buildStore } = await import('../engine/pipeline.js');

const NOOP = () => {};
const baseAAGProps = {
  settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
  dateRange: { s: new Date(2026, 7, 1), e: new Date(2026, 7, 16), label: 'MTD' },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
};

const loc = Object.keys(DEFAULT_TARGETS).find(l => DEFAULT_TARGETS[l].tOepe > 0 && DEFAULT_TARGETS[l].tLabor > 0 && DEFAULT_TARGETS[l].tKvst > 0 && DEFAULT_TARGETS[l].tCrewLabor > 0);
const T = DEFAULT_TARGETS[loc];

function dsWith({ oepe, labor, kvst, crewLabor }) {
  const rows = (f) => [3, 5, 8].map(n => ({ loc, date: new Date(Date.now() - n * 86400000), ...f }));
  return {
    loaded: true,
    qsrActSummaryRows: [{ loc, date: new Date(Date.now() - 10 * 86400000), sales: 1000, gc: 100 }],
    opsRows: rows({ oepe, kvst }),
    ctrlRows: rows({ laborPct: labor }),
    laborRows: rows({ crewLaborPct: crewLabor }),
  };
}

describe('tolStatus direction (every metric that can call it)', () => {
  it('step 0: the symmetric 3-arg call (no direction) still behaves as before for unclassified callers', () => {
    expect(tolStatus(105, 130, 10)).toBe('red');
    expect(tolStatus(125, 130, 10)).toBe('green');
  });

  it('tolDirectionFor classifies every rollup metric and returns null for unknown ids', () => {
    for (const m of TOL_ROLLUP_METRICS) expect(tolDirectionFor(m.id)).toBe(m.lowerBetter ? 'lower' : 'higher');
    expect(tolDirectionFor('nope')).toBeNull();
    expect(tolDirectionFor('oepe')).toBe('lower');
    expect(tolDirectionFor('tpph')).toBe('higher');
  });

  for (const m of TOL_ROLLUP_METRICS) {
    it(`${m.id}: better-than-target green at any distance, wrong-direction miss goes yellow then red`, () => {
      const off = 100 * m.tol + 1, tol = m.tol, dir = tolDirectionFor(m.id);
      const good = dir === 'lower' ? -1 : 1;     // sign of "better"
      const at = (k) => off + good * k * tol;
      expect(tolStatus(at(0), off, tol, dir)).toBe('green');
      expect(tolStatus(at(1), off, tol, dir)).toBe('green');
      expect(tolStatus(at(2.5), off, tol, dir)).toBe('green');
      expect(tolStatus(at(50), off, tol, dir)).toBe('green');
      expect(tolStatus(at(-0.5), off, tol, dir)).toBe('green');   // worse but inside tol
      expect(tolStatus(at(-1.5), off, tol, dir)).toBe('yellow');
      expect(tolStatus(at(-2.5), off, tol, dir)).toBe('red');
      expect(tolStatus(null, off, tol, dir)).toBeNull();
    });
  }
});

describe('real consumers (card DONE WHEN 1 and 2)', () => {
  let container, root;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  async function unifiedRow(ds, label) {
    await act(async () => { root.render(React.createElement(UnifiedTargetsPanel, { stores: [], ds, settings: {}, onClose: NOOP, embedded: true })); });
    const select = container.querySelector('select');
    await act(async () => { select.value = loc; select.dispatchEvent(new Event('change', { bubbles: true })); });
    return [...container.querySelectorAll('tr')].find(r => r.textContent.includes(label));
  }

  it('Unified Targets: 25 s UNDER OEPE target and 1 pt UNDER labor target are On Target', async () => {
    const ds = dsWith({ oepe: T.tOepe - 25, labor: T.tLabor - 0.01, kvst: T.tKvst, crewLabor: T.tCrewLabor });
    expect((await unifiedRow(ds, 'OEPE (seconds)')).textContent).toContain('On Target');
    expect((await unifiedRow(ds, 'Labor %')).textContent).toContain('On Target');
    expect((await unifiedRow(ds, 'OEPE (seconds)')).textContent).not.toMatch(/Off Track|Watch/);
  });

  it('Unified Targets: 25 s OVER OEPE target is still Off Track', async () => {
    const ds = dsWith({ oepe: T.tOepe + 25, labor: T.tLabor, kvst: T.tKvst, crewLabor: T.tCrewLabor });
    expect((await unifiedRow(ds, 'OEPE (seconds)')).textContent).toContain('Off Track');
  });

  it('Home tile (At-A-Glance Tolerance Status): a store far better than target on OEPE/labor/KVS is all-clear; over target is counted red', async () => {
    const better = dsWith({ oepe: T.tOepe - 25, labor: T.tLabor - 0.01, kvst: T.tKvst - 25, crewLabor: T.tCrewLabor - 0.05 });
    await act(async () => { root.render(React.createElement(AtAGlance, { ...baseAAGProps, ds: better, stores: [{ loc }] })); });
    expect(container.textContent).toContain('Tolerance Status');
    expect(container.textContent).toMatch(/within tolerance on all/);

    act(() => { root.unmount(); }); container.remove();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    const worse = dsWith({ oepe: T.tOepe + 25, labor: T.tLabor, kvst: T.tKvst, crewLabor: T.tCrewLabor });
    await act(async () => { root.render(React.createElement(AtAGlance, { ...baseAAGProps, ds: worse, stores: [{ loc }] })); });
    expect(container.textContent).not.toMatch(/within tolerance on all/);
    const row = [...container.querySelectorAll('div')].find(d => d.textContent.trim() === 'OEPE (seconds)');
    expect(row.parentElement.textContent).toMatch(/1 red/);
  });
});

describe('morning brief findings (buildStore -> buildBrief)', () => {
  const settings = { ...DEF_SETTINGS, targets: {}, weeksBack: 6 };
  const tolRules = (s) => s.findings.filter(f => /^tol/.test(f.rule));

  it('a store 25 s under its KVS target and well under crew labor target raises no tolerance finding; the OEPE/labor rules raise no watch/crit', () => {
    const s = buildStore(loc, dsWith({ oepe: T.tOepe - 25, labor: T.tLabor - 0.01, kvst: T.tKvst - 25, crewLabor: T.tCrewLabor - 0.05 }), settings);
    expect(tolRules(s)).toEqual([]);
    expect(s.findings.filter(f => ['oepe', 'labor'].includes(f.rule) && f.t !== 'ok')).toEqual([]);
  });

  it('a store 25 s over its KVS target still raises a critical tolKvst finding', () => {
    const s = buildStore(loc, dsWith({ oepe: T.tOepe, labor: T.tLabor, kvst: T.tKvst + 25, crewLabor: T.tCrewLabor }), settings);
    const hit = s.findings.find(f => f.rule === 'tolKvst');
    expect(hit && hit.t).toBe('crit');
  });
});
