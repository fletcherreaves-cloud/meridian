// @ts-nocheck
// qsrsoft-mcp-pull.mjs runs when yesterday is missing even inside its 24h cadence, and uses
// Central business dates (4am cutover). Measured 2026-12-15/16: the GitHub tick landed ~18h late,
// the 24h gate skipped, and Dec 15 never reached the speed tables until a hand-run.
// (The DAR re-upload half of the original fix shipped as v6.187, #2509.)
import { describe, it, expect } from 'vitest';

const { shouldSkipRun, yesterdayMissingPure, lateStoresPure, pullDatesPure } = await import('../../scripts/qsrsoft-mcp-pull.mjs');
const { centralBusinessDateISO, centralLastClosedBusinessDateISO } = await import('../../scripts/lib/count-window.mjs');

describe('qsrsoft-mcp-pull: yesterday missing overrides the 24h gate', () => {
  const stub = rows => ({ from: () => ({ select: () => Promise.resolve({ data: rows, error: null }) }) });
  const recent = new Date(Date.now() - 2 * 3600e3);

  it('runs inside the cadence window when yesterday is missing', async () => {
    expect((await shouldSkipRun(stub([]), recent)).skip).toBe(true);
    const r = await shouldSkipRun(stub([]), recent, { yesterdayMissing: true });
    expect(r).toMatchObject({ skip: false, reason: 'yesterday-missing' });
  });

  it('a pause still wins', async () => {
    const r = await shouldSkipRun(stub([{ key: 'qsrsoft-mcp-pull.yml', cadence_minutes: null, paused: true, paused_reason: 'x' }]), recent, { yesterdayMissing: true });
    expect(r).toMatchObject({ skip: true, reason: 'paused' });
  });

  it('a late store is chased at every hourly tick, and a pause still wins (2026-12-23)', async () => {
    const at = h => new Date(Date.now() - h * 3600e3);
    const late = { lateStores: ['0031357'] };
    expect((await shouldSkipRun(stub([]), at(0.5), late)).skip).toBe(true);
    expect(await shouldSkipRun(stub([]), at(59 / 60), late)).toMatchObject({ skip: false, reason: 'late-stores' });
    expect((await shouldSkipRun(stub([]), at(5), { lateStores: [] })).skip).toBe(true);
    expect((await shouldSkipRun(stub([{ key: 'qsrsoft-mcp-pull.yml', cadence_minutes: null, paused: true, paused_reason: 'x' }]), at(5), late)).skip).toBe(true);
  });
  it('a late-store run asks for that one day, not the whole week', async () => {
    const src = (await import('node:fs')).readFileSync('scripts/qsrsoft-mcp-pull.mjs', 'utf8');
    expect(src).toContain("pullDatesPure(lastClosedISO, gate.reason === 'late-stores' ? 1 : DAYS_BACK)");
  });
  it('lateStoresPure: missing from either table, compared with the day before', () => {
    expect(lateStoresPure([{ last: ['a', 'b'], prior: ['a', 'b'] }, { last: ['a'], prior: ['a', 'b'] }])).toEqual(['b']);
    expect(lateStoresPure([{ last: ['a', 'new'], prior: ['a'] }])).toEqual([]);
  });

  it('yesterdayMissingPure', () => {
    expect(yesterdayMissingPure({ a: '2026-12-15', b: '2026-12-15' }, '2026-12-15')).toBe(false);
    expect(yesterdayMissingPure({ a: '2026-12-15', b: '2026-12-14' }, '2026-12-15')).toBe(true);
    expect(yesterdayMissingPure({ a: null, b: '2026-12-15' }, '2026-12-15')).toBe(true);
  });

  it('pull window starts at the last closed Central business day', () => {
    expect(pullDatesPure('2026-12-15', 3)).toEqual(['2026-12-15', '2026-12-14', '2026-12-13']);
  });
});

describe('Central business date (4am cutover)', () => {
  it.each([
    ['2026-12-16T04:54:00Z', '2026-12-15', '2026-12-14'], // 10:54 PM CST Dec 15: the late tick
    ['2026-12-16T09:59:00Z', '2026-12-15', '2026-12-14'], // 3:59 AM CST
    ['2026-12-16T10:01:00Z', '2026-12-16', '2026-12-15'], // 4:01 AM CST
    ['2026-07-01T08:59:00Z', '2026-06-30', '2026-06-29'], // 3:59 AM CDT
    ['2026-07-01T09:01:00Z', '2026-07-01', '2026-06-30'],
    ['2026-03-08T09:30:00Z', '2026-03-08', '2026-03-07'], // DST start, 4:30 AM CDT
    ['2026-03-08T08:30:00Z', '2026-03-07', '2026-03-06'], // 2:30 AM local
    ['2026-11-01T09:30:00Z', '2026-10-31', '2026-10-30'], // DST end, 3:30 AM CST
    ['2027-01-01T05:00:00Z', '2026-12-31', '2026-12-30'],
  ])('%s', (iso, bd, closed) => {
    expect(centralBusinessDateISO(new Date(iso))).toBe(bd);
    expect(centralLastClosedBusinessDateISO(new Date(iso))).toBe(closed);
  });
});
