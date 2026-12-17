// @ts-nocheck
// Card req-1797474900009: every OEPE figure is graded against the target of its OWN window.
// Synthetic fixtures only (store 9001); 2027 values mirror the card's shape, not any real store.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { oepeTarget, gradeOepe, gradeOepeResult, oepeWindowForSlice, OEPE_WINDOWS, OEPE_WINDOW_TARGETS_FROM } from '../engine/oepe-windows.js';
import { mergeTargetsForDate } from '../engine/targets-by-date.js';
import { DAILY_YEARLY_TARGETS_FROM } from '../engine/target-resolver.js';

const ROW = { tOepePk1: 120, tOepePk2: 140, tOepePk3: 165, tOepe: 145, tOepeDay: 137.2, tBonusOepe: 145 };
const ds = { allYearlyTargets: { 2027: { '9001': ROW, '9002': { ...ROW, tOepeDay: null } } }, allMonthlyTargets: {} };
const JAN = '2027-01-12';
const WINDOWS = ['pk1', 'pk2', 'pk3', 'peaks3', 'day', 'bonus'];
const EXPECT = { pk1: 120, pk2: 140, pk3: 165, peaks3: 145, day: 137.2, bonus: 145 };

describe('each window reads its own 2027 target', () => {
  for (const w of WINDOWS) {
    it(`${w} (${OEPE_WINDOWS[w].label}) -> ${EXPECT[w]}`, () => {
      const t = oepeTarget({ ds, loc: '9001', ymd: JAN, window: w });
      expect(t.value).toBe(EXPECT[w]);
      expect(t.windowLabel).toBe(OEPE_WINDOWS[w].label);
      expect(t.graded).toBe(true);
    });
  }
});

describe('a peak result is never graded against another window (DONE WHEN 2)', () => {
  it('a result at 130s: ok for 11am-2pm (140), NOT ok for 7-9am (120), whatever the other windows say', () => {
    expect(gradeOepeResult({ ds, loc: '9001', ymd: JAN, window: 'pk1', actual: 130 }).ok).toBe(false);
    expect(gradeOepeResult({ ds, loc: '9001', ymd: JAN, window: 'pk2', actual: 130 }).ok).toBe(true);
    // 125s passes the 3-peak (145) and total-day (137.2) targets but must fail 7-9am (120).
    expect(gradeOepeResult({ ds, loc: '9001', ymd: JAN, window: 'pk1', actual: 125 }).ok).toBe(false);
    expect(gradeOepeResult({ ds, loc: '9001', ymd: JAN, window: 'peaks3', actual: 125 }).ok).toBe(true);
    expect(gradeOepeResult({ ds, loc: '9001', ymd: JAN, window: 'day', actual: 125 }).ok).toBe(true);
  });
  it('every peak target differs from every other window target for the same store/date', () => {
    for (const a of ['pk1', 'pk2', 'pk3']) for (const b of WINDOWS) {
      if (a === b) continue;
      expect(oepeTarget({ ds, loc: '9001', ymd: JAN, window: a }).value).not.toBe(oepeTarget({ ds, loc: '9001', ymd: JAN, window: b }).value);
    }
  });
  it('slices map to their own peak window', () => {
    expect(['breakfast', 'lunch', 'dinner'].map(oepeWindowForSlice)).toEqual(['pk1', 'pk2', 'pk3']);
    expect(oepeWindowForSlice('overnight')).toBeNull();
  });
  it('before 2027 a single peak is ungraded, not graded against the 3-peak or total-day value', () => {
    const t = oepeTarget({ ds, loc: '9001', ymd: '2026-12-10', window: 'pk2', legacy: 140 });
    expect(t.value).toBeNull(); expect(t.graded).toBe(false);
    expect(gradeOepe(100, t)).toBeNull();
  });
  it('before 2027 total day and 3 peaks keep the legacy flat target (today\'s behavior)', () => {
    expect(oepeTarget({ ds, loc: '9001', ymd: '2026-12-10', window: 'day', legacy: 150 }).value).toBe(150);
    expect(oepeTarget({ ds, loc: '9001', ymd: '2026-12-10', window: 'peaks3', legacy: 150 }).value).toBe(150);
  });
  it('a blank 2027 total-day cell stays blank: no grade, no fallback to the 3-peak value', () => {
    const t = oepeTarget({ ds, loc: '9002', ymd: JAN, window: 'day', legacy: 150 });
    expect(t.value).toBeNull(); expect(t.graded).toBe(false);
  });
});

describe('flat merged tOepe is the total-day target from 2027 (every total-day screen)', () => {
  it('2027: tOepe = total-day, 3-peak value kept under tOepe3Peaks, per-peak fields untouched', () => {
    const m = mergeTargetsForDate(ds, '9001', JAN, { tOepe: 140 });
    expect(m.tOepe).toBe(137.2); expect(m.tOepe3Peaks).toBe(145); expect(m.tOepePk2).toBe(140);
  });
  it('2027 blank total-day: tOepe is null, never the default', () => {
    expect(mergeTargetsForDate(ds, '9002', JAN, { tOepe: 140 }).tOepe).toBeNull();
  });
  it('2026 dates are unchanged', () => {
    const ds26 = { allYearlyTargets: { 2026: { '9001': { tOepe: 150 } } } };
    const m = mergeTargetsForDate(ds26, '9001', '2026-12-10', { tOepe: 140 });
    expect(m.tOepe).toBe(150); expect(m.tOepe3Peaks).toBeUndefined();
  });
  it('cut-over date matches the Daily tab cut-over', () => {
    expect(OEPE_WINDOW_TARGETS_FROM).toBe(DAILY_YEARLY_TARGETS_FROM);
  });
});

// Call-site guards: the engine being right is not enough if a screen is wired to the wrong target.
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
describe('screens are wired to their own window', () => {
  it('Store Analytics peak cards and peak gaps never read the flat tOepe', () => {
    const sa = src('../views/store-analytics.js');
    const card = sa.slice(sa.indexOf('const SliceCard'), sa.indexOf('// Inline OEPE revenue opportunity'));
    expect(card).toContain('oepeTarget(');
    expect(card).not.toMatch(/\bt\.tOepe\b/);
    const gaps = sa.slice(sa.indexOf('const sliceGaps'), sa.indexOf('const sliceGaps') + 900);
    expect(gaps).toContain('oepeWindowForSlice(sl)');
    expect(gaps).not.toMatch(/\bt\.tOepe\b/);
  });
  it('Speed of Service: front counter has no target field (never R2P), hours are never colored', () => {
    const d = src('../views/dt-speedofservice.js');
    expect(d).toMatch(/const TARGET_FIELD = \{[^}]*fc: null/);
    expect(d).not.toMatch(/fc:\s*'tR2p'/);
    expect(d).toMatch(/UNGRADED_STATIONS = \{ fc: true \}/);
    expect(d).not.toMatch(/dtColor\(r\.avg, bands\./); // hour rows
    expect(d).toMatch(/oepeTarget\(\{ ds: _tgtCtx\.ds, loc, ymd: _tgtCtx\.ymd, window: 'day'/);
  });
});
