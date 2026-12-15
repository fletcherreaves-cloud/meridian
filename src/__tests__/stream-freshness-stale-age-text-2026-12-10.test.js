// @vitest-environment happy-dom
// @ts-nocheck
// 2026-12-10 fix (owner report, live production screenshot: "Action required — LifeLenz DAR is
// 0 days old", flagged critical/red). Root cause: lifelenzDar is the one hour-cadence stream in
// STREAMS (cadenceHours:1, crit at just 4 hours stale per CRIT_GRACE_HOURS:3) -- every alert-text
// call site in at-a-glance.js read `f.staleDays` unconditionally, and Math.floor's day-level
// rounding reads "0 days" for ANY staleness under 24 hours, which is every single time this
// stream goes critical. staleAgeText() mirrors stream-health.js's own correct ageLabel()
// convention (hours under 24, days otherwise) instead of re-deriving a second formatter.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { staleAgeText, streamByKey, worstStream } from '../engine/stream-freshness.js';
import { AtAGlance } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('staleAgeText', () => {
  it('never reads "0 days" for an hour-cadence stream gone critical at just a few hours stale', () => {
    const asOf = new Date();
    const fiveHoursAgo = new Date(asOf.getTime() - 5 * 3600e3);
    // updatedAt, not dt -- dt is a day-granularity business-date column and cannot carry
    // hour-level freshness (2026-12-13 fix, see stream-freshness.js's lifelenzDar comment).
    const ds = { lifelenzDarRows: [{ loc: '3708', updatedAt: fiveHoursAgo.toISOString() }] };
    const f = streamByKey(ds, 'lifelenzDar', asOf);
    expect(f.severity).toBe('crit'); // 5h > cadenceHours(1) + CRIT_GRACE_HOURS(3) = 4h threshold
    expect(f.staleDays).toBe(0); // the exact value that produced the nonsensical "0 days old" text
    const text = staleAgeText(f);
    expect(text).not.toMatch(/^0 days?$/);
    expect(text).toMatch(/^\d+ hours?$/);
  });

  it('still reads "N days" for a genuinely day-stale daily-cadence stream', () => {
    const asOf = new Date();
    const nineDaysAgo = new Date(asOf.getTime() - 9 * 864e5);
    const ds = { salesLedgerRows: [{ loc: '3708', date: nineDaysAgo }] };
    const f = streamByKey(ds, 'salesLedger', asOf);
    expect(f.severity).toBe('crit');
    expect(staleAgeText(f)).toBe('9 days');
  });

  it('is the real worst-stream entry a worstStream() alert would format, picked from a mixed fixture', () => {
    const asOf = new Date();
    const ds = {
      qsrActSummaryRows: [{ loc: '3708', date: asOf }], // paused -- never the worst stream
      lifelenzDarRows: [{ loc: '3708', updatedAt: new Date(asOf.getTime() - 5 * 3600e3).toISOString() }],
    };
    const worst = worstStream(ds, asOf);
    expect(worst.key).toBe('lifelenzDar');
    expect(staleAgeText(worst)).toMatch(/^\d+ hours?$/);
  });

  it('handles the no-entry / no-staleHours edge cases without throwing', () => {
    expect(staleAgeText(null)).toBe('');
    expect(staleAgeText({ staleDays: 3, staleHours: null })).toBe('3 days');
    expect(staleAgeText({ staleDays: 1, staleHours: 20 })).toBe('1 day');
  });

  // 2026-12-15 (dispatch, production data check, owner report: "LifeLenz labor/schedule is
  // Infinity days old"). streamFreshness() returns staleDays:Infinity for a stream that IS
  // loaded into ds (an array) but never resolves a usable date off any row -- `Infinity > 0` is
  // true, so this function used to return the literal string "Infinity days" verbatim, unlike
  // stream-health.js's sibling ageLabel() which already special-cased this.
  it('never reads "Infinity days" for a stream with no usable date on any loaded row', () => {
    const asOf = new Date();
    // A real loaded array (not absent -- that's the "not loaded this session" case, which
    // streamFreshness skips entirely) whose only row's dateField is unparseable/missing.
    const ds = { schedRows: [{ loc: '3708', updatedAt: null }] };
    const f = streamByKey(ds, 'lifelenz', asOf);
    expect(f.staleDays).toBe(Infinity);
    expect(f.severity).toBe('crit'); // Infinity > any threshold -- confirms this is reachable, not theoretical
    const text = staleAgeText(f);
    expect(text).not.toMatch(/Infinity/i);
    expect(text).not.toBe('');
  });

  it('a full alert sentence built from an Infinity-staleDays entry reads sanely, not "is Infinity days old"', () => {
    const f = { label: 'LifeLenz labor/schedule', staleDays: Infinity, staleHours: Infinity, severity: 'crit' };
    const sentence = f.label + ' is ' + staleAgeText(f) + ' old — auto-sync may be down';
    expect(sentence).not.toMatch(/Infinity/i);
  });
});

describe('At-A-Glance alert text for a stale hour-cadence stream (real component, not just the engine)', () => {
  // Per dispatch16's "would this verification still pass if the wiring were reverted" rule --
  // the engine-level tests above would all still pass if at-a-glance.js's two alert-text call
  // sites had never been switched over to staleAgeText(). This renders the real component.
  let container, root;
  const NOOP = () => {};
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('shows "N hours old/stale", never "0 days old", when LifeLenz DAR is the worst (critical) stream', () => {
    const now = new Date();
    const ds = {
      loaded: true,
      // dar (qsrActSummaryRows) is compliance-paused -- never counted as the worst stream --
      // present only to clear the "no data loaded" gate with a real sales row.
      qsrActSummaryRows: [{ loc: '3708', date: now, sales: 1000 }],
      lifelenzDarRows: [{ loc: '3708', updatedAt: new Date(now.getTime() - 5 * 3600e3).toISOString() }],
    };
    const baseProps = {
      stores: [{ loc: '3708' }],
      settings: { weekStartDay: 3 },
      userEvents: [], lockedProjections: {},
      dateRange: { s: new Date(now.getTime() - 10 * 864e5), e: now },
      onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
      onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP,
    };
    act(() => { root.render(React.createElement(AtAGlance, { ...baseProps, ds })); });
    expect(container.textContent).toContain('LifeLenz DAR');
    expect(container.textContent).not.toMatch(/LifeLenz DAR is 0 days (old|stale)/);
    expect(container.textContent).toMatch(/LifeLenz DAR is \d+ hours? (old|stale)/);
  });
});
