// @ts-nocheck
// Owner request (2026-11-29): "can we wire that up to process more frequently on 3 days of eom
// like before" -- referring to how qsrsoft-onhand-pull.mjs's now-paused automated pull used to
// accelerate to every 30 min, 8a-10p CT, during the last 3 calendar days of the month
// (scripts/lib/count-window.mjs's inCountWindow()/inCtBusinessHours()). That script is paused
// for QSRSoft compliance; scripts/qsrsoft-email-parse.mjs is not (it only reads Supabase Storage
// -> writes Supabase tables, zero QSRSoft access), so accelerating IT is unconstrained.
//
// .github/workflows/qsrsoft-email-parse.yml adds a new unrestricted '*/30 * * * *' cron
// alongside the two existing baseline ticks (1pm/4pm CDT), and passes the literal firing cron
// string as SCHEDULE_CRON so shouldRunNow() can tell the new dense tick apart from the trusted
// baseline ticks without any DST-sensitive hour-matching of its own.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Same two import-time hazards as dispatch-onhand-variance-local-watcher-ingest-2026-11-28.test.js:
// the module's top-level guard calls process.exit(1) with no Supabase env vars set, and its
// module-scope createClient(...) throws for real on Node 20 unless mocked.
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({}) }) }));

describe('shouldRunNow — dense EOM-acceleration cron gate', () => {
  let m;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    m = await import('../../scripts/qsrsoft-email-parse.mjs');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  // 2026-11 has 30 days, so the last-3-days EOM window is the 28th/29th/30th.
  const IN_WINDOW_BUSINESS_HOURS = new Date('2026-11-29T18:00:00Z');  // CST noon CT — in window, in hours
  const IN_WINDOW_OFF_HOURS      = new Date('2026-11-29T05:00:00Z');  // CST ~11pm CT prior day — in window, outside hours
  const OUT_OF_WINDOW             = new Date('2026-11-15T18:00:00Z'); // not in the last-3-days window at all

  it('always runs when SCHEDULE_CRON is unset (workflow_dispatch, manual, or a local/CLI run)', async () => {
    const { shouldRunNow } = await m;
    expect(shouldRunNow({}, OUT_OF_WINDOW)).toBe(true);
    expect(shouldRunNow({}, IN_WINDOW_OFF_HOURS)).toBe(true);
  });

  it('always runs on the two pre-existing baseline cron ticks, regardless of the EOM window', async () => {
    const { shouldRunNow } = await m;
    expect(shouldRunNow({ SCHEDULE_CRON: '0 18 * * *' }, OUT_OF_WINDOW)).toBe(true);
    expect(shouldRunNow({ SCHEDULE_CRON: '0 21 * * *' }, OUT_OF_WINDOW)).toBe(true);
  });

  it('a dense */30 tick runs during the EOM window within CT business hours', async () => {
    const { shouldRunNow, DENSE_CRON } = await m;
    expect(shouldRunNow({ SCHEDULE_CRON: DENSE_CRON }, IN_WINDOW_BUSINESS_HOURS)).toBe(true);
  });

  it('a dense */30 tick is skipped during the EOM window but outside CT business hours', async () => {
    const { shouldRunNow, DENSE_CRON } = await m;
    expect(shouldRunNow({ SCHEDULE_CRON: DENSE_CRON }, IN_WINDOW_OFF_HOURS)).toBe(false);
  });

  it('a dense */30 tick is skipped entirely outside the EOM window, even in business hours', async () => {
    const { shouldRunNow, DENSE_CRON } = await m;
    expect(shouldRunNow({ SCHEDULE_CRON: DENSE_CRON }, OUT_OF_WINDOW)).toBe(false);
  });
});
