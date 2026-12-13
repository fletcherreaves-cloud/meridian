// @ts-nocheck
// Rowan pitch tier-A ("finish the timing-config rollout that already exists twice") —
// loadWeeklyDigestConfig()/saveWeeklyDigestConfig() (src/lib/supabase.js), the missing browser-
// side read/write pair for the SAME org_config key ('weekly_digest_config') that
// scripts/weekly-cycle-digest-send.mjs already reads/writes on the send side. Same shape/mocking
// technique as eom-digest-config.test.js (this repo's existing precedent for exercising the real
// src/lib/supabase.js functions against a fake supabase-js client).
import { describe, it, expect, vi, beforeEach } from 'vitest';

let _mockRow = null;      // org_config row for key 'weekly_digest_config', or null (no row saved yet)
let _mockErrorOnce = null;
let _lastUpsert = null;   // { table, row, opts }

vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key');

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table) => ({
      select: () => {
        const chain = {
          eq: () => chain,
          maybeSingle: () => {
            if (_mockErrorOnce) { const err = _mockErrorOnce; _mockErrorOnce = null; return Promise.resolve({ data: null, error: err }); }
            return Promise.resolve({ data: _mockRow, error: null });
          },
        };
        return chain;
      },
      upsert: (row, opts) => { _lastUpsert = { table, row, opts }; return Promise.resolve({ data: row, error: null }); },
    }),
  }),
}));

const { loadWeeklyDigestConfig, saveWeeklyDigestConfig, DEFAULT_WEEKLY_DIGEST_CONFIG } = await import('../lib/supabase.js');

beforeEach(() => { _mockRow = null; _mockErrorOnce = null; _lastUpsert = null; });

describe('loadWeeklyDigestConfig', () => {
  it('returns the default (23 UTC / ~6pm CDT) when no row exists yet — same default the send script itself falls back to', async () => {
    const cfg = await loadWeeklyDigestConfig();
    expect(cfg).toEqual(DEFAULT_WEEKLY_DIGEST_CONFIG);
    expect(cfg.sendHourUtc).toBe(23);
  });

  it('round-trips a real saved row', async () => {
    _mockRow = { data: { sendHourUtc: 14 } };
    const cfg = await loadWeeklyDigestConfig();
    expect(cfg).toEqual({ sendHourUtc: 14 });
  });

  it('falls back to the default hour if the stored row is missing it', async () => {
    _mockRow = { data: {} };
    const cfg = await loadWeeklyDigestConfig();
    expect(cfg.sendHourUtc).toBe(DEFAULT_WEEKLY_DIGEST_CONFIG.sendHourUtc);
  });

  it('falls back to the default entirely on a Supabase error, never throws', async () => {
    _mockErrorOnce = { message: 'connection reset' };
    const cfg = await loadWeeklyDigestConfig();
    expect(cfg).toEqual(DEFAULT_WEEKLY_DIGEST_CONFIG);
  });
});

describe('saveWeeklyDigestConfig', () => {
  it('upserts to org_config under key weekly_digest_config, onConflict key,tenant_id — separate row from eom_digest_config', async () => {
    const r = await saveWeeklyDigestConfig({ sendHourUtc: 8 });
    expect(r.saved).toBe(true);
    expect(_lastUpsert.table).toBe('org_config');
    expect(_lastUpsert.opts).toEqual({ onConflict: 'key,tenant_id' });
    expect(_lastUpsert.row.key).toBe('weekly_digest_config');
    expect(_lastUpsert.row.data).toEqual({ sendHourUtc: 8 });
  });

  it('a subsequent load reflects the just-saved row (full round-trip through both functions)', async () => {
    await saveWeeklyDigestConfig({ sendHourUtc: 20 });
    _mockRow = { data: _lastUpsert.row.data };
    const cfg = await loadWeeklyDigestConfig();
    expect(cfg).toEqual({ sendHourUtc: 20 });
  });

  it('substitutes the default hour when given a non-integer value', async () => {
    await saveWeeklyDigestConfig({ sendHourUtc: null });
    expect(_lastUpsert.row.data.sendHourUtc).toBe(DEFAULT_WEEKLY_DIGEST_CONFIG.sendHourUtc);
  });
});
