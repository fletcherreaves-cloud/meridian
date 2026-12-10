// @ts-nocheck
// Real tests for scripts/lib/stream-reconciliation.mjs (pure match-rate/baseline-diff math)
// and scripts/stream-reconciliation.mjs's runPair() orchestration, per CLAUDE.md's "would this
// verification still pass if the change were reverted?" standing rule — these exercise the
// actual comparison + baseline-diff logic against synthetic fixtures, and runPair()'s own
// GitHub-issue lifecycle with a mocked fetchImpl (same pattern
// src/__tests__/scheduled-pull-watchdog.test.js uses for its own checkStream()), not just the
// pieces in isolation.
import { describe, it, expect, vi } from 'vitest';
import {
  normalizeLoc, joinByLocDate, fieldMatchRate, reconcilePair, classifyBand,
  diffField, diffPairAgainstBaseline, buildBaselineBlock, parseBaselineFromBody,
  buildIssueBody, DOLLAR_TOLERANCE, COUNT_TOLERANCE,
} from '../../scripts/lib/stream-reconciliation.mjs';
import { aggregateLifelenzDarDaily, PAIRS } from '../../scripts/lib/reconciliation-pairs.mjs';
import { runPair, ISSUE_LABEL } from '../../scripts/stream-reconciliation.mjs';

describe('normalizeLoc', () => {
  it('zero-pads a bare store number to 7 chars', () => {
    expect(normalizeLoc('3708')).toBe('0003708');
  });
  it('is a no-op on an already-padded loc', () => {
    expect(normalizeLoc('0003708')).toBe('0003708');
  });
  it('strips non-digits defensively', () => {
    expect(normalizeLoc('#3708 ')).toBe('0003708');
  });
});

describe('joinByLocDate', () => {
  it('keeps only (loc,date) pairs present on both sides', () => {
    const a = [{ loc: '0003708', date: '2026-12-01', x: 1 }, { loc: '0003708', date: '2026-12-02', x: 2 }];
    const b = [{ loc: '3708', date: '2026-12-01', y: 10 }]; // unpadded loc, only day 1 covered
    const joined = joinByLocDate(a, b);
    expect(joined).toHaveLength(1);
    expect(joined[0]).toMatchObject({ loc: '0003708', date: '2026-12-01' });
  });
  it('returns nothing when there is no overlap at all', () => {
    const a = [{ loc: '0003708', date: '2026-12-01', x: 1 }];
    const b = [{ loc: '0003708', date: '2026-11-01', y: 1 }];
    expect(joinByLocDate(a, b)).toHaveLength(0);
  });
});

describe('fieldMatchRate', () => {
  const joined = [
    { loc: '1', date: 'd1', a: { amt: 100.00 }, b: { amt: 100.00 } }, // exact
    { loc: '2', date: 'd2', a: { amt: 50.01 }, b: { amt: 50.00 } },   // within 2-cent tolerance
    { loc: '3', date: 'd3', a: { amt: 200.00 }, b: { amt: 150.00 } }, // real mismatch
    { loc: '4', date: 'd4', a: { amt: null }, b: { amt: 10 } },       // missing on one side — excluded from n
  ];
  it('counts only rows where both sides have a value, matches within tolerance', () => {
    const r = fieldMatchRate(joined, 'amt', 'amt', DOLLAR_TOLERANCE);
    expect(r.n).toBe(3); // the null row is excluded
    expect(r.matched).toBe(2);
    expect(r.pct).toBeCloseTo((2 / 3) * 100, 5);
  });
  it('reports null pct (not 0, not NaN) when there is no usable data at all', () => {
    const r = fieldMatchRate([], 'amt', 'amt', DOLLAR_TOLERANCE);
    expect(r.n).toBe(0);
    expect(r.pct).toBeNull();
  });
  it('a tight count tolerance treats a 1-off as a mismatch', () => {
    const j = [{ loc: '1', date: 'd1', a: { cnt: 17 }, b: { cnt: 16 } }];
    const r = fieldMatchRate(j, 'cnt', 'cnt', COUNT_TOLERANCE);
    expect(r.matched).toBe(0);
  });
});

describe('reconcilePair', () => {
  const fields = [{ key: 'amt', label: 'Amount', aKey: 'amt', bKey: 'amt', tolerance: DOLLAR_TOLERANCE }];
  it('flags insufficient-data below MIN_OVERLAP_ROWS, independent of match quality', () => {
    const joined = [{ loc: '1', date: 'd1', a: { amt: 1 }, b: { amt: 1 } }]; // perfect match, but n=1
    const r = reconcilePair(joined, fields);
    expect(r.overlapRows).toBe(1);
    expect(r.status).toBe('insufficient-data');
  });
  it('status is ok once overlap clears the threshold', () => {
    const joined = Array.from({ length: 25 }, (_, i) => ({ loc: '1', date: `d${i}`, a: { amt: 1 }, b: { amt: 1 } }));
    expect(reconcilePair(joined, fields).status).toBe('ok');
  });
});

describe('classifyBand', () => {
  it('buckets per BAND_BREAKPOINTS (50/80/95)', () => {
    expect(classifyBand(null)).toBeNull();
    expect(classifyBand(10)).toBe('poor');
    expect(classifyBand(60)).toBe('partial');
    expect(classifyBand(85)).toBe('good');
    expect(classifyBand(99)).toBe('exact');
  });
});

describe('diffField — the "worth a human\'s attention" decision', () => {
  it('a brand-new field (no prior baseline) is never flagged', () => {
    const d = diffField('k', 'Label', { pct: 97 }, null);
    expect(d.flagged).toBe(false);
    expect(d.reason).toBe('new-baseline');
  });
  it('a small wobble within the same band is not flagged (the whole point: no weekly noise)', () => {
    // 96 and 98 are both 'exact' (>=95) — a 2pt wobble, well under the 10pt move threshold.
    expect(diffField('k', 'Label', { pct: 98 }, { pct: 96 }).flagged).toBe(false);
  });
  it('a >=10pt swing inside the same band is flagged even without a band cross', () => {
    expect(diffField('k', 'Label', { pct: 96 }, { pct: 99 }).flagged).toBe(false); // still 'exact' both ends, delta -3
    const d2 = diffField('k', 'Label', { pct: 60 }, { pct: 72 }); // both 'partial' (50-80), delta -12
    expect(d2.flagged).toBe(true);
    expect(d2.reason).toBe('pct-moved');
  });
  it('crossing a match-quality band is flagged even if the point swing is small', () => {
    const d = diffField('k', 'Label', { pct: 79 }, { pct: 81 }); // 81 'good' -> 79 'partial', delta only 2pts
    expect(d.flagged).toBe(true);
    expect(d.reason).toBe('band-crossed');
  });
  it('no usable current data is reported, not silently flagged', () => {
    expect(diffField('k', 'Label', { pct: null }, { pct: 90 }).reason).toBe('no-data');
  });
});

describe('diffPairAgainstBaseline', () => {
  it('flags the pair when any field is flagged', () => {
    const current = { status: 'ok', perField: { a: { pct: 60 }, b: { pct: 99 } } };
    const previous = { status: 'ok', perField: { a: { pct: 72 }, b: { pct: 99 } } };
    const d = diffPairAgainstBaseline(current, previous);
    expect(d.flagged).toBe(true);
    expect(d.flaggedFields.map(f => f.key)).toEqual(['a']);
  });
  it('flags a status transition (e.g. insufficient-data -> ok) even with no field baseline yet', () => {
    const current = { status: 'ok', perField: { a: { pct: 99 } } };
    const previous = { status: 'insufficient-data', perField: {} };
    const d = diffPairAgainstBaseline(current, previous);
    expect(d.statusChanged).toBe(true);
    expect(d.flagged).toBe(true);
  });
  it('does not flag when nothing changed meaningfully and there is no previous baseline at all (first run)', () => {
    const current = { status: 'ok', perField: { a: { pct: 97 } } };
    const d = diffPairAgainstBaseline(current, null);
    expect(d.statusChanged).toBe(false);
    expect(d.flagged).toBe(false);
  });
});

describe('baseline block round-trip through a GitHub issue body', () => {
  it('builds and parses back the same measurement', () => {
    const result = { overlapRows: 135, status: 'ok', perField: { promoAmt: { label: 'Promo $', pct: 97.3, n: 135 } } };
    const block = buildBaselineBlock('glimpseVsOpsCash', '2026-12-10T00:00:00.000Z', result);
    const parsed = parseBaselineFromBody(`some human text\n\n${block}\n\nmore text`);
    expect(parsed.pairKey).toBe('glimpseVsOpsCash');
    expect(parsed.status).toBe('ok');
    expect(parsed.perField.promoAmt).toEqual({ pct: 97.3, n: 135 });
  });
  it('returns null when the body has no baseline block at all (e.g. a human-edited issue)', () => {
    expect(parseBaselineFromBody('just a comment, no marker')).toBeNull();
  });
  it('buildIssueBody embeds a parseable baseline alongside the human-readable table', () => {
    const result = { overlapRows: 10, status: 'insufficient-data', perField: {} };
    const body = buildIssueBody('p', 'Pair Label', '2026-12-10T00:00:00.000Z', result);
    expect(body).toContain('Pair Label');
    expect(body).toContain('insufficient-data');
    expect(parseBaselineFromBody(body)).not.toBeNull();
  });
});

describe('aggregateLifelenzDarDaily — sums hourly rows to one per (loc,date), never averages an average', () => {
  it('sums real values and treats an all-missing day as null, not 0', () => {
    const hourly = [
      { loc: '0003708', date: '2026-12-01', netSales: 100 },
      { loc: '0003708', date: '2026-12-01', netSales: 50 },
      { loc: '0003708', date: '2026-12-02', netSales: null }, // missing_actuals hour
    ];
    const daily = aggregateLifelenzDarDaily(hourly);
    const d1 = daily.find(r => r.date === '2026-12-01');
    const d2 = daily.find(r => r.date === '2026-12-02');
    expect(d1.netSales).toBe(150);
    expect(d2.netSales).toBeNull(); // not 0 — a real-but-missing day should not read as a $0 sales day
  });
});

describe('PAIRS config — the exact wiring, sanity-checked', () => {
  it('covers exactly the 4 pairs named in the PR scope (3 emailed-vs-API trios + LifeLenz-vs-DAR)', () => {
    expect(PAIRS.map(p => p.key).sort()).toEqual([
      'cashSheetDailyVsOpsCash', 'glimpseVsOpsCash', 'lifelenzDarVsQsrDar', 'salesLedgerVsOpsSalesMix',
    ].sort());
  });
  it('every pair declares at least one field to reconcile', () => {
    for (const p of PAIRS) expect(p.fields.length).toBeGreaterThan(0);
  });
});

// ── runPair() — the orchestration layer, with Supabase reads and GitHub calls both mocked ───
function makeFetchImpl({ existingIssue = null } = {}) {
  const calls = [];
  const impl = vi.fn(async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    if (url.includes('/labels/')) return { ok: true, json: async () => ({}) };
    if (url.match(/\/issues\?state=all/)) return { ok: true, json: async () => (existingIssue ? [existingIssue] : []) };
    if (url.match(/\/issues$/) && (opts.method || 'GET') === 'POST') return { ok: true, status: 201, json: async () => ({ number: 7, body: '' }) };
    if (url.match(/\/issues\/\d+\/comments$/)) return { ok: true, status: 201, json: async () => ({}) };
    if (url.match(/\/issues\/\d+$/)) return { ok: true, status: 200, json: async () => ({}) };
    return { ok: true, json: async () => ({}) };
  });
  return { impl, calls };
}

const PAIR = {
  key: 'testPair', label: 'Test Pair', grain: 'daily',
  fields: [{ key: 'amt', label: 'Amount', aKey: 'amt', bKey: 'amt', tolerance: DOLLAR_TOLERANCE }],
  shapeA: (r) => ({ loc: r.loc, date: r.date, amt: r.amt }),
  shapeB: (r) => ({ loc: r.loc, date: r.date, amt: r.amt }),
};
const GOOD_ROWS_A = Array.from({ length: 25 }, (_, i) => ({ loc: '0003708', date: `2026-11-${10 + i}`, amt: 100 }));
const GOOD_ROWS_B = Array.from({ length: 25 }, (_, i) => ({ loc: '0003708', date: `2026-11-${10 + i}`, amt: 100 }));
const DRIFTED_ROWS_B = Array.from({ length: 25 }, (_, i) => ({ loc: '0003708', date: `2026-11-${10 + i}`, amt: 40 })); // way off tolerance

describe('runPair()', () => {
  it('first run with no existing issue creates a baseline (no drift comment — nothing to compare against)', async () => {
    const { impl, calls } = makeFetchImpl({ existingIssue: null });
    const fetchRows = vi.fn(async (_pair, side) => (side === 'A' ? GOOD_ROWS_A : GOOD_ROWS_B));
    const r = await runPair(PAIR, { fetchRows, token: 't', owner: 'o', repo: 'r', fetchImpl: impl });
    expect(r.action).toBe('baseline-created');
    expect(calls.some(c => c.method === 'POST' && c.url.match(/\/issues$/))).toBe(true);
    expect(calls.some(c => c.url.match(/\/comments$/))).toBe(false); // no comment on a first-ever baseline
  });

  it('a stable re-run against a matching stored baseline updates the body but posts no comment', async () => {
    const result = { overlapRows: 25, status: 'ok', perField: { amt: { label: 'Amount', pct: 100, n: 25 } } };
    const existingIssue = { number: 7, state: 'open', title: '📊 Stream reconciliation baseline: Test Pair', body: `pre\n\n<!-- RECONCILE_BASELINE\n${JSON.stringify({ pairKey: 'testPair', measuredAt: 'x', ...result })}\n-->` };
    const { impl, calls } = makeFetchImpl({ existingIssue });
    const fetchRows = vi.fn(async (_pair, side) => (side === 'A' ? GOOD_ROWS_A : GOOD_ROWS_B));
    const r = await runPair(PAIR, { fetchRows, token: 't', owner: 'o', repo: 'r', fetchImpl: impl });
    expect(r.action).toBe('baseline-updated');
    expect(calls.some(c => c.method === 'PATCH')).toBe(true);
    expect(calls.some(c => c.url.match(/\/comments$/))).toBe(false);
  });

  it('a real drift from the stored baseline posts exactly one escalation comment', async () => {
    const result = { overlapRows: 25, status: 'ok', perField: { amt: { label: 'Amount', pct: 100, n: 25 } } };
    const existingIssue = { number: 7, state: 'open', title: '📊 Stream reconciliation baseline: Test Pair', body: `pre\n\n<!-- RECONCILE_BASELINE\n${JSON.stringify({ pairKey: 'testPair', measuredAt: 'x', ...result })}\n-->` };
    const { impl, calls } = makeFetchImpl({ existingIssue });
    const fetchRows = vi.fn(async (_pair, side) => (side === 'A' ? GOOD_ROWS_A : DRIFTED_ROWS_B));
    const r = await runPair(PAIR, { fetchRows, token: 't', owner: 'o', repo: 'r', fetchImpl: impl });
    expect(r.action).toBe('drift-flagged');
    const commentCalls = calls.filter(c => c.url.match(/\/comments$/));
    expect(commentCalls).toHaveLength(1);
  });

  it('too little overlap reads as insufficient-data and never crashes or false-flags on a first run', async () => {
    const { impl } = makeFetchImpl({ existingIssue: null });
    const fetchRows = vi.fn(async () => [{ loc: '0003708', date: '2026-12-01', amt: 1 }]); // n=1, below MIN_OVERLAP_ROWS
    const r = await runPair(PAIR, { fetchRows, token: 't', owner: 'o', repo: 'r', fetchImpl: impl });
    expect(r.result.status).toBe('insufficient-data');
    expect(r.action).toBe('baseline-created');
  });
});
