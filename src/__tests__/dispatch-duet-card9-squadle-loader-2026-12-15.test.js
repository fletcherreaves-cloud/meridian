// @ts-nocheck
// Duet "third check" card 9 (2026-12-15, v6.150), part (b): the red "1 page(s) failed to load across 1
// source(s): squadle_checklist_records ... UNDERSTATED" banner shown on every load. MEASURED (Management
// API, role `authenticated`, an unrestricted admin profile, the role's own statement_timeout=8s):
// squadle_checklist_records holds 701 rows / 73 MB; the 30-day window the loader asks for is 639 rows =
// 54 MB of compressed jsonb (~255 MB as JSON text, `data` averaging ~88 KB compressed per row). A
// 1,000-row page — one request, since 639 < 1,000 — failed with 57014 "canceling statement due to
// statement timeout" on every attempt, and the watermark never advanced because the stage never landed
// a row, so every load repeated the failure. 25 rows took 0.28 s, 100 rows 0.94 s, 300 rows 2.8 s.
// (Separate file from the status-text tests: this one mocks @supabase/supabase-js for the whole module.)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// ── The Squadle loader itself, through a mock Supabase that times out on big pages ──────────────
const __fake = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table) {
      const cfg = __fake[table];
      return { select(cols) { (cfg.selects = cfg.selects || []).push(cols); return this; }, gte() { return this; }, gt() { return this; }, order() { return this; },
        range(from, to) { return cfg.rangeHandler(from, to); } };
    },
  }),
}));
describe('loadSquadleChecklistRecords — light at startup, full bodies only on request (review B1/B2)', () => {
  let load, dataLoadErrors, clearDataLoadErrors;
  beforeEach(async () => {
    vi.resetModules();
    for (const k of Object.keys(__fake)) delete __fake[k];
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    ({ loadSquadleChecklistRecords: load, dataLoadErrors, clearDataLoadErrors } = await import('../lib/supabase.js'));
    clearDataLoadErrors();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
  const rows = n => Array.from({ length: n }, (_, i) => ({ loc: '0003708', squadle_location_id: 'L' + i, dt: '2026-12-10', shard: 's', created_on: 'x', data: { i }, updated_at: '2026-12-10T00:00:00Z' }));
  const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout' };
  // A table whose rows are so heavy that anything over `maxRows` per request exceeds the statement timeout.
  const heavyTable = (total, maxRows) => async (from, to) => {
    if (to - from + 1 > maxRows) return { data: null, error: TIMEOUT };
    return { data: rows(total).slice(from, to + 1), error: null };
  };

  it('B1: the STARTUP load never selects the heavy `data` body — a column list, not select(*)', async () => {
    const cfg = __fake.squadle_checklist_records = { rangeHandler: async (from, to) => ({ data: rows(30).slice(from, to + 1).map(({ data, ...light }) => light), error: null }) };
    const out = await load({});
    expect(cfg.selects.length).toBeGreaterThan(0);
    for (const cols of cfg.selects) { expect(cols).not.toBe('*'); expect(cols).not.toMatch(/\bdata\b/); }
    expect(out.length).toBe(30);
    expect(out[0].data).toBeUndefined();
    expect(out[0].date).toBeInstanceOf(Date);          // everything stream-freshness/the cache need is still there
    expect(out[0].updatedAt).toBeTruthy();
  });
  it('B1: { withData:true } (the panel only) selects * in 50-row pages', async () => {
    const sizes = [];
    const cfg = __fake.squadle_checklist_records = { rangeHandler: async (from, to) => { sizes.push(to - from + 1); return { data: rows(120).slice(from, to + 1), error: null }; } };
    const out = await load({ withData: true });
    expect(cfg.selects.every(c => c === '*')).toBe(true);
    expect(out.length).toBe(120);
    expect(Math.max(...sizes)).toBe(50);
    expect(out[0].data).toEqual({ i: 0 });
    expect(dataLoadErrors()).toEqual([]);
  });
  it('a full-body table that times out at ANY size above 25 rows still loads whole via the opt-in halving — nothing is recorded', async () => {
    __fake.squadle_checklist_records = { rangeHandler: heavyTable(130, 25) };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = load({ withData: true });
    await vi.runAllTimersAsync();
    const out = await p;
    expect(out.length).toBe(130);
    expect(dataLoadErrors()).toEqual([]);
  });
  it('B2: the halving is OPT-IN — the default (light) load of a table that times out re-asks the SAME page size, never smaller', async () => {
    const sizes = [];
    __fake.squadle_checklist_records = { rangeHandler: async (from, to) => { sizes.push(to - from + 1); return { data: null, error: TIMEOUT }; } };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = load({}); await vi.runAllTimersAsync(); await p;
    expect(new Set(sizes)).toEqual(new Set([1000]));          // no 500/250/... halves
    expect(sizes.length).toBe(9);                             // 3 page attempts x (1 + 2 retries): fetchAll's unchanged default
  });
  it('a real, persistent failure still surfaces — and then clears once a later load comes back whole', async () => {
    __fake.squadle_checklist_records = { rangeHandler: async () => ({ data: null, error: TIMEOUT }) };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let p = load({}); await vi.runAllTimersAsync(); await p;
    expect(dataLoadErrors().map(e => e.label)).toEqual(['squadle_checklist_records']);
    expect(dataLoadErrors()[0].plain).toBe('checklist');
    __fake.squadle_checklist_records = { rangeHandler: async (from, to) => ({ data: rows(10).slice(from, to + 1), error: null }) };
    p = load({}); await vi.runAllTimersAsync(); await p;
    expect(dataLoadErrors()).toEqual([]);
  });
});
