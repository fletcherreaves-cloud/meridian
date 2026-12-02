// @ts-nocheck
// scripts/lib/pull-schedule-config.mjs — owner request 2026-12-02 ("dynamically change the
// pull frequency of any and all data... including the ability to pause any streams"). GitHub
// Actions cron can't be live-edited, so this is the self-gating half of that feature: a script
// calls isDueToRun() near the top of its run and no-ops the rest if it isn't due yet or is
// paused. These tests cover the pure decision function + the Supabase loader's safe-default
// behavior; see memory/project-pull-frequency-control-2026-12-02.md for the full design.
import { describe, it, expect, vi } from 'vitest';
import { loadPullScheduleConfig, isDueToRun } from '../../scripts/lib/pull-schedule-config.mjs';

describe('isDueToRun — pure decision math', () => {
  const NOW = new Date('2026-12-02T15:00:00Z');

  it('never run before -> always due, regardless of cadence', () => {
    const r = isDueToRun(undefined, 60, null, NOW);
    expect(r.due).toBe(true);
    expect(r.reason).toBe('never-run');
  });

  it('no override row at all -> uses the caller-supplied default cadence', () => {
    const lastRun = new Date(NOW.getTime() - 30 * 60000).toISOString(); // 30 min ago
    const r = isDueToRun(undefined, 60, lastRun, NOW); // default cadence 60 min, only 30 elapsed
    expect(r.due).toBe(false);
    expect(r.cadenceMinutes).toBe(60);
  });

  it('a DB cadence override wins over the caller default', () => {
    const lastRun = new Date(NOW.getTime() - 20 * 60000).toISOString(); // 20 min ago
    const r = isDueToRun({ cadenceMinutes: 15 }, 60, lastRun, NOW); // overridden to 15 min
    expect(r.due).toBe(true);
    expect(r.cadenceMinutes).toBe(15);
  });

  it('paused always wins, no matter how long it has been', () => {
    const lastRun = new Date(NOW.getTime() - 1000 * 60 * 60 * 24 * 30).toISOString(); // 30 days ago
    const r = isDueToRun({ paused: true, pausedReason: 'owner paused for the holiday' }, 60, lastRun, NOW);
    expect(r.due).toBe(false);
    expect(r.reason).toBe('paused');
    expect(r.pausedReason).toBe('owner paused for the holiday');
  });

  it('exactly at the cadence boundary is due (>= with a small scheduler-jitter slack)', () => {
    const lastRun = new Date(NOW.getTime() - 60 * 60000).toISOString(); // exactly 60 min ago
    const r = isDueToRun(undefined, 60, lastRun, NOW);
    expect(r.due).toBe(true);
  });

  it('a few seconds short of the cadence is still due -- the scheduler-jitter slack', () => {
    const lastRun = new Date(NOW.getTime() - 58 * 60000).toISOString(); // 58 min ago, 2 min short
    const r = isDueToRun(undefined, 60, lastRun, NOW);
    expect(r.due).toBe(true); // within the 2.5-min slack
  });

  it('well short of the cadence is not due', () => {
    const lastRun = new Date(NOW.getTime() - 10 * 60000).toISOString(); // 10 min ago
    const r = isDueToRun(undefined, 60, lastRun, NOW);
    expect(r.due).toBe(false);
    expect(r.reason).toBe('not-due-yet');
  });

  it('an unparseable lastRunIso reads as due, not a thrown error', () => {
    const r = isDueToRun(undefined, 60, 'not-a-real-date', NOW);
    expect(r.due).toBe(true);
    expect(r.reason).toBe('unreadable-last-run');
  });

  it('cadenceMinutes null on the config row (explicit "use default") behaves like no override', () => {
    const lastRun = new Date(NOW.getTime() - 30 * 60000).toISOString();
    const r = isDueToRun({ cadenceMinutes: null, paused: false }, 60, lastRun, NOW);
    expect(r.cadenceMinutes).toBe(60);
    expect(r.due).toBe(false);
  });
});

describe('loadPullScheduleConfig — safe-default Supabase read', () => {
  it('no supabase client -> {} (never throws)', async () => {
    expect(await loadPullScheduleConfig(null)).toEqual({});
  });

  it('maps rows to {[key]: {cadenceMinutes, paused, pausedReason}}', async () => {
    const rows = [
      { key: 'lifelenzDar', cadence_minutes: 15, paused: false, paused_reason: null },
      { key: 'dar', cadence_minutes: null, paused: true, paused_reason: 'QSRSoft compliance pause' },
    ];
    const supabase = { from: () => ({ select: () => Promise.resolve({ data: rows, error: null }) }) };
    const out = await loadPullScheduleConfig(supabase);
    expect(out.lifelenzDar).toEqual({ cadenceMinutes: 15, paused: false, pausedReason: null });
    expect(out.dar).toEqual({ cadenceMinutes: null, paused: true, pausedReason: 'QSRSoft compliance pause' });
  });

  it('a query error degrades to {} rather than throwing -- e.g. the table not created yet', async () => {
    const supabase = { from: () => ({ select: () => Promise.resolve({ data: null, error: { message: 'relation "pull_schedule_config" does not exist' } }) }) };
    expect(await loadPullScheduleConfig(supabase)).toEqual({});
  });

  it('empty table -> {}', async () => {
    const supabase = { from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }) };
    expect(await loadPullScheduleConfig(supabase)).toEqual({});
  });
});
