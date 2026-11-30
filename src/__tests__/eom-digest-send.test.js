// @ts-nocheck
// Dispatch #215 Task 3 — unit tests for scripts/eom-digest-send.mjs's pure adapter,
// classStatusesFromStatusAndLog(). The rest of this script (bootstrapLiveOrg/buildStoreRows/
// main) queries Supabase through the supabase-js client directly, which this repo's existing
// tests do not mock (no test anywhere mocks fetchFobSnapshotForStore's own supabase.from() call
// either — see qsrsoft-onhand-pull.mjs) since faithfully simulating supabase-js's wire protocol
// is itself a source of false confidence. Those paths were instead verified with a REAL live run
// against production Supabase during this dispatch's own build (27/27 stores loaded, live org
// bootstrap confirmed, all 7 real patches + district rolled up correctly) — see the PR body for
// the full transcript. This file covers the one piece that's genuinely pure.
//
// No dummy env vars needed: eom-digest-send.mjs's module-scope `supabase` const goes through
// safeCreateClient (scripts/lib/safe-supabase-client.mjs), which never throws regardless of
// what's in process.env at import time — see that helper's own header for the real CI incident
// (env-var leakage across test files sharing a Vitest worker) this closes.
import { describe, it, expect } from 'vitest';
import { classStatusesFromStatusAndLog, classStatusesFromOnHand } from '../../scripts/eom-digest-send.mjs';
import { computeCountProgress } from '../engine/eom-inventory.js';

describe('classStatusesFromStatusAndLog', () => {
  it('a class marked done on eom_count_status reads complete regardless of the log pct', () => {
    const status = { food_done: true, condiment_done: false, paper_done: false, nonproduct_done: false };
    const log = { food_pct: 0.6, condiment_pct: 0.4, paper_pct: 0, nonproduct_pct: 0 };
    const out = classStatusesFromStatusAndLog(status, log);
    expect(out.food.status).toBe('complete');
    expect(out.condiment.status).toBe('in_progress'); // not done, but pct > 0
    expect(out.paper.status).toBe('not_started');
  });

  it('a class present only in the log (no status row) still reads its pct-derived status', () => {
    const out = classStatusesFromStatusAndLog(null, { food_pct: 0.3, condiment_pct: 0, paper_pct: null, nonproduct_pct: null });
    expect(out.food.status).toBe('in_progress');
    expect(out.food.pct).toBe(0.3);
    expect(out.condiment.status).toBe('not_started');
  });

  it('a class present only in status (no log row) still reads done/not-started from the boolean', () => {
    const out = classStatusesFromStatusAndLog({ food_done: true, condiment_done: false, paper_done: false, nonproduct_done: false }, null);
    expect(out.food.status).toBe('complete');
    expect(out.condiment.status).toBe('not_started');
  });

  it('a class absent from BOTH sources reads not_applicable, never fabricated as not_started', () => {
    const out = classStatusesFromStatusAndLog({}, {});
    expect(out.food.status).toBe('not_applicable');
    expect(out.nonproduct.status).toBe('not_applicable');
  });

  it('neither status nor log at all -> every class not_applicable, not a crash', () => {
    const out = classStatusesFromStatusAndLog(null, null);
    for (const k of ['food', 'condiment', 'paper', 'nonproduct']) expect(out[k].status).toBe('not_applicable');
  });
});

// Found live 2026-11-30: eom_count_status/eom_count_progress_log (classStatusesFromStatusAndLog's
// own inputs) are written EXCLUSIVELY by qsrsoft-onhand-pull.mjs, the automated QSRSoft
// credential-login pull paused for compliance since 2026-11-16 -- measured directly against
// production, every one of 28 stores' rows for period 2026-11 were frozen at a single
// updated_at of 2026-11-17, reading 0%/not_started for every class regardless of real counting
// activity. This script would have mailed supervisors a false "nobody's started counting"
// digest the next time its hour/window gates lined up. classStatusesFromOnHand() is the live
// replacement, built from computeCountProgress()'s own byClass breakdown -- the SAME engine
// eom-dashboard.js's real Scoreboard uses, so this script can never disagree with it.
describe('classStatusesFromOnHand (dispatch 2026-11-30, live replacement for the frozen tables)', () => {
  const period = '2026-11';
  const asOf = new Date('2026-11-30T12:00:00Z');

  it('a partially-counted class reads in_progress with the real live pct, not a frozen 0%', () => {
    const onHand = [
      { loc: '3708', wrin: 'F1', cls: 'Food', lastCounted: '2026-11-29' },
      { loc: '3708', wrin: 'F2', cls: 'Food', lastCounted: null },
    ];
    const prog = computeCountProgress(onHand, { period, asOf });
    const out = classStatusesFromOnHand(prog);
    expect(out.food.status).toBe('in_progress');
    expect(out.food.pct).toBeCloseTo(0.5, 5);
  });

  it('a fully-counted class reads complete', () => {
    const onHand = [
      { loc: '3708', wrin: 'C1', cls: 'Condiment', lastCounted: '2026-11-29' },
      { loc: '3708', wrin: 'C2', cls: 'Condiment', lastCounted: '2026-11-30' },
    ];
    const prog = computeCountProgress(onHand, { period, asOf });
    const out = classStatusesFromOnHand(prog);
    expect(out.condiment.status).toBe('complete');
    expect(out.condiment.pct).toBe(1);
  });

  it('an untouched class reads not_started, not fabricated as complete', () => {
    const onHand = [{ loc: '3708', wrin: 'P1', cls: 'Paper', lastCounted: null }];
    const prog = computeCountProgress(onHand, { period, asOf });
    const out = classStatusesFromOnHand(prog);
    expect(out.paper.status).toBe('not_started');
    expect(out.paper.pct).toBe(0);
  });

  it('a class with zero items for this store reads not_applicable, same semantics as the stale-table version', () => {
    const onHand = [{ loc: '3708', wrin: 'F1', cls: 'Food', lastCounted: '2026-11-29' }];
    const prog = computeCountProgress(onHand, { period, asOf });
    const out = classStatusesFromOnHand(prog);
    expect(out.nonproduct.status).toBe('not_applicable');
  });

  it('no on-hand rows at all -> every class not_applicable, not a crash', () => {
    const prog = computeCountProgress([], { period, asOf });
    const out = classStatusesFromOnHand(prog);
    for (const k of ['food', 'condiment', 'paper', 'nonproduct']) expect(out[k].status).toBe('not_applicable');
  });

  it('null prog (no on-hand data this period) -> every class not_applicable, not a crash', () => {
    const out = classStatusesFromOnHand(null);
    for (const k of ['food', 'condiment', 'paper', 'nonproduct']) expect(out[k].status).toBe('not_applicable');
  });
});
