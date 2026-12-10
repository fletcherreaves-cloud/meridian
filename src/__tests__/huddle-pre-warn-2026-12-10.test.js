// Task #125/#128 §3 (Pre-Warn, memory/plan-huddle-pre-warn-relay-2026-12-10.md) -- pure
// functions in src/engine/huddle-pre-warn.js, exercised directly against hand-built history
// arrays (the same shape snapshotFlagsForHistory()/appendFlagHistory() produce).
import { describe, it, expect } from 'vitest';
import {
  snapshotFlagsForHistory, appendFlagHistory, preWarnCandidates, preWarnFactsFor,
  huddleFlagHistoryKey, PRE_WARN_MIN_SAMPLE, PRE_WARN_MIN_EFFECT,
} from '../engine/huddle-pre-warn.js';

function flag(headline) { return { headline, detail: 'd', action: 'a' }; }

describe('huddleFlagHistoryKey', () => {
  it('is a distinct per-scope key from the narrative cache key', () => {
    expect(huddleFlagHistoryKey('store:3708')).toBe('huddle_flag_history_store:3708');
  });
});

describe('snapshotFlagsForHistory', () => {
  it('records only RED/AMBER stores, headline-only, deduped, capped at 3/store', () => {
    const stores = [
      { loc: '1', name: 'Red', severity: 'RED', flags: [flag('a'), flag('a'), flag('b'), flag('c'), flag('d')] },
      { loc: '2', name: 'Amber', severity: 'AMBER', flags: [flag('e')] },
      { loc: '3', name: 'Green', severity: 'GREEN', flags: [] },
    ];
    const snap = snapshotFlagsForHistory(stores, '2026-11-08');
    expect(snap.date).toBe('2026-11-08');
    expect(snap.weekday).toBe(0); // Sunday
    expect(snap.items).toEqual([
      { loc: '1', store: 'Red', headline: 'a' }, { loc: '1', store: 'Red', headline: 'b' },
      { loc: '1', store: 'Red', headline: 'c' }, { loc: '2', store: 'Amber', headline: 'e' },
    ]);
  });

  it('a clean day (no RED/AMBER stores) produces an empty items array, never thrown away', () => {
    const snap = snapshotFlagsForHistory([{ loc: '1', name: 'A', severity: 'GREEN', flags: [] }], '2026-11-08');
    expect(snap.items).toEqual([]);
  });

  it('handles an empty/missing stores array without throwing', () => {
    expect(snapshotFlagsForHistory(null, '2026-11-08').items).toEqual([]);
  });
});

describe('appendFlagHistory', () => {
  it('appends a new date, sorted ascending', () => {
    const h1 = appendFlagHistory([], { date: '2026-11-01', weekday: 0, items: [] });
    const h2 = appendFlagHistory(h1, { date: '2026-10-25', weekday: 0, items: [] });
    expect(h2.map(d => d.date)).toEqual(['2026-10-25', '2026-11-01']);
  });

  it('a same-day "Redo" replaces that date\'s record rather than duplicating it', () => {
    const h1 = appendFlagHistory([], { date: '2026-11-08', weekday: 0, items: [{ loc: '1', store: 'A', headline: 'x' }] });
    const h2 = appendFlagHistory(h1, { date: '2026-11-08', weekday: 0, items: [] });
    expect(h2).toHaveLength(1);
    expect(h2[0].items).toEqual([]);
  });

  it('trims to maxDays, dropping the oldest', () => {
    let h = [];
    for (let i = 1; i <= 5; i++) h = appendFlagHistory(h, { date: `2026-11-0${i}`, weekday: 0, items: [] });
    const trimmed = appendFlagHistory(h, { date: '2026-11-06', weekday: 0, items: [] }, { maxDays: 3 });
    expect(trimmed.map(d => d.date)).toEqual(['2026-11-04', '2026-11-05', '2026-11-06']);
  });
});

// Builds a history of `weeks` Sundays (the flagged weekday) plus 2 unflagged mid-week days per
// week, for one (loc, headline) pair -- the minimal real shape a genuine weekly pattern takes.
function buildHistory({ weeks, flaggedWeeks, loc = '3708', store = 'Ardmore-Broadway', headline = '19 drawer opens' }) {
  const out = [];
  const sundays = ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25', '2026-11-01', '2026-11-08'].slice(-weeks);
  sundays.forEach((date, i) => {
    const flagged = flaggedWeeks.includes(i);
    out.push({ date, weekday: 0, items: flagged ? [{ loc, store, headline }] : [] });
  });
  const midweek = ['2026-10-06', '2026-10-13', '2026-10-20', '2026-10-27', '2026-11-03'].slice(0, weeks * 2);
  for (const d of midweek) out.push({ date: d, weekday: 2, items: [] });
  return out;
}

describe('preWarnCandidates (task #125 §3, confidence threshold = Scanner\'s own guardrails)', () => {
  it('a real, severe same-weekday pattern (4/4 Sundays, low baseline) clears both guardrails', () => {
    const history = buildHistory({ weeks: 5, flaggedWeeks: [0, 1, 2, 3] }); // last (today, index 4) excluded by `today`
    const out = preWarnCandidates(history, { today: '2026-11-08' });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ loc: '3708', store: 'Ardmore-Broadway', headline: '19 drawer opens', n: 4, k: 4 });
    expect(out[0].effect).toBeGreaterThanOrEqual(PRE_WARN_MIN_EFFECT);
    expect(out[0].fdrSig).toBe(true);
  });

  it('fewer than PRE_WARN_MIN_SAMPLE same-weekday occurrences never fires, no matter how severe', () => {
    const history = buildHistory({ weeks: 4, flaggedWeeks: [0, 1, 2] }); // only 3 qualifying Sundays before today
    expect(PRE_WARN_MIN_SAMPLE).toBe(4);
    const out = preWarnCandidates(history, { today: '2026-11-08' });
    expect(out).toHaveLength(0);
  });

  it('a weekday rate no better than baseline never fires (effect-size floor)', () => {
    // Flagged every day, every weekday -- a real condition, but NOT a Sunday-specific pattern.
    const history = buildHistory({ weeks: 5, flaggedWeeks: [0, 1, 2, 3] }).map(d => ({ ...d, items: [{ loc: '3708', store: 'A', headline: 'x' }] }));
    const out = preWarnCandidates(history, { today: '2026-11-08' });
    expect(out).toHaveLength(0); // effect ~= 0, well under the 0.35 floor
  });

  it('never tests against today\'s own entry, even if already present in history (same-day Redo)', () => {
    const history = buildHistory({ weeks: 5, flaggedWeeks: [0, 1, 2, 3] });
    history.push({ date: '2026-11-08', weekday: 0, items: [{ loc: '3708', store: 'Ardmore-Broadway', headline: '19 drawer opens' }] });
    const out = preWarnCandidates(history, { today: '2026-11-08' });
    // Still exactly 4/4 on the PRIOR Sundays -- today's own presence must not count as a 5th data point.
    expect(out[0].n).toBe(4);
  });

  it('an empty or all-clean history never fires', () => {
    expect(preWarnCandidates([], { today: '2026-11-08' })).toEqual([]);
    expect(preWarnCandidates(buildHistory({ weeks: 5, flaggedWeeks: [] }), { today: '2026-11-08' })).toEqual([]);
  });
});

describe('preWarnFactsFor', () => {
  it('shapes candidates into a pre-computed, factual sentence, capped at 2', () => {
    const candidates = [1, 2, 3].map(n => ({
      store: 'Store' + n, headline: 'h', weekdayName: 'Sunday', n: 4, k: 4, rate: 1, baseline: 0.25,
    }));
    const out = preWarnFactsFor(candidates);
    expect(out).toHaveLength(2);
    expect(out[0].note).toContain('Store1');
    expect(out[0].note).toContain('4 of the last 4 Sundays');
    expect(out[0].note).toContain('100%');
    expect(out[0].note).toContain('25%');
  });

  it('an empty candidate list produces an empty fact list', () => {
    expect(preWarnFactsFor([])).toEqual([]);
  });
});
