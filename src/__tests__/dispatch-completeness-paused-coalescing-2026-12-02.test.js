// @vitest-environment node
// Dispatch 2026-12-02: two bugs in scripts/check-data-completeness.mjs's checkStream(), both
// found while chasing why the Incidents tab showed 102 open rows.
//
// Bug 1 — no paused-stream suppression. qsr_service_stats/qsr_daily_activity's own pulls are
// under the QSRSoft Operator Security Notice compliance pause (CLAUDE.md, 2026-11-16) — every
// day since has NO rows for either stream, by design, not by outage. checkStream() had no idea
// and dutifully wrote a "missing" incident for every store × every paused day — confirmed live:
// ~95 of the Incidents tab's 102 rows were exactly this single compliance-pause wave, burying
// the handful of genuinely old incidents underneath. Fixed by reusing
// scripts/lib/scheduled-pull-registry.mjs's existing `paused` flag (the same one
// stream-freshness.js's own freshness checklist already trusts) to skip NEW-incident generation
// for a paused stream — the recovery pass (closeRecoveredIncidents) still runs regardless, since
// an incident opened before the pause can still legitimately close.
//
// Bug 2 — date_start creep duplicates an ongoing incident instead of extending it. An outage
// whose FRONT keeps getting backfilled one day at a time (real pattern measured for store
// 0044689/"Lindsay": 60+ incident rows, each one day later than the last) shifts the computed
// gap's date_start forward every run. The upsert key is (tenant_id,loc,stream,date_start), so a
// shifted date_start never matches the existing row and a brand-new one gets inserted instead of
// extending it — the stale row (whose tail can never fully backfill while the outage continues)
// stays 'open' forever, and the incident count grows without bound. Fixed by checking, for any
// newly-computed gap whose exact date_start has no match, whether an OPEN incident for the same
// (loc,stream) touches or overlaps it (within 1 day either direction) — if so, that's the SAME
// ongoing outage with a shifted start, and the existing row is UPDATEd in place (re-dated) rather
// than duplicated.
//
// Both bugs live entirely inside checkStream()'s own Supabase query/update/upsert orchestration —
// there is no separable pure-logic half to test around the wire calls (unlike, say,
// eom-notification-resend.test.js's buildResendRow(), which is deliberately tested WITHOUT faking
// Supabase because the business logic under test doesn't need it). This is the same situation
// dispatch-218-fetchall-retry.test.js was in (testing fetchAll's own pagination/retry logic, which
// IS the wire orchestration) — so, like that file, this fakes the @supabase/supabase-js wire
// protocol directly, with a small in-memory table store standing in for
// data_completeness_incidents/qsr_service_stats across the sequence of selects/updates/upserts a
// single checkStream() call makes.
import { describe, it, expect, vi, beforeEach } from 'vitest';

// --- in-memory fake Postgrest, scoped to exactly what checkStream()/closeRecoveredIncidents()
// call: select (with eq/neq/in/gte/lte filters, order is a no-op — fixtures are small enough
// that paging/ordering never changes which rows match), update, and upsert (onConflict-keyed,
// upserting in place). Each test reseeds `tables` directly; no need to clear it in beforeEach
// since every test constructs its own table contents from scratch.
let tables = {};
function pick(row, colsStr) {
  if (!colsStr) return { ...row };
  const cols = colsStr.split(',').map(s => s.trim());
  const out = {};
  for (const c of cols) out[c] = row[c];
  return out;
}
function makeBuilder(table) {
  const filters = [];
  let selectCols = null;
  let mode = 'select';
  let patch = null;
  const b = {
    select(cols) { selectCols = cols; return b; },
    eq(col, val) { filters.push(r => r[col] === val); return b; },
    neq(col, val) { filters.push(r => r[col] !== val); return b; },
    in(col, arr) { const set = new Set(arr); filters.push(r => set.has(r[col])); return b; },
    gte(col, val) { filters.push(r => r[col] >= val); return b; },
    lte(col, val) { filters.push(r => r[col] <= val); return b; },
    order() { return b; },
    range(from, to) {
      const rows = (tables[table] || []).filter(r => filters.every(f => f(r)));
      return Promise.resolve({ data: rows.slice(from, to + 1).map(r => pick(r, selectCols)), error: null });
    },
    update(p) { mode = 'update'; patch = p; return b; },
    upsert(rows, opts) {
      tables[table] = tables[table] || [];
      const keyCols = (opts?.onConflict || '').split(',').map(s => s.trim()).filter(c => c !== 'tenant_id');
      for (const row of rows) {
        const idx = tables[table].findIndex(r => keyCols.every(k => r[k] === row[k]));
        if (idx >= 0) tables[table][idx] = { ...tables[table][idx], ...row };
        else tables[table].push({ ...row });
      }
      return Promise.resolve({ error: null });
    },
    then(resolve) {
      if (mode === 'update') {
        for (const r of (tables[table] || [])) {
          if (filters.every(f => f(r))) Object.assign(r, patch);
        }
        return resolve({ error: null });
      }
      const rows = (tables[table] || []).filter(r => filters.every(f => f(r)));
      resolve({ data: rows.map(r => pick(r, selectCols)), error: null });
    },
  };
  return b;
}
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (table) => makeBuilder(table) }),
}));

// scheduled-pull-registry.mjs's real PULL_REGISTRY has opsService/dar both paused:true today —
// mocked here instead of relying on that live content, so this test keeps meaning whatever the
// registry's own paused state happens to be later.
let mockRegistry = {};
vi.mock('../../scripts/lib/scheduled-pull-registry.mjs', () => ({
  get PULL_REGISTRY() { return mockRegistry; },
}));

beforeEach(() => {
  tables = {};
  mockRegistry = {};
  vi.resetModules();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fake-service-role-key');
});

const STREAM = { name: 'qsr_service_stats', table: 'qsr_service_stats', locCol: 'loc', dateCol: 'dt', pausedKey: 'opsService' };

describe('checkStream — paused-stream suppression', () => {
  it('a stream whose pausedKey resolves to paused:true writes zero new incidents, for a window with no rows at all', async () => {
    mockRegistry.opsService = { paused: true, pausedReason: 'test_compliance_pause' };
    tables.qsr_service_stats = []; // every store missing every day — would normally be a flood of incidents
    tables.data_completeness_incidents = [];
    const { checkStream } = await import('../../scripts/check-data-completeness.mjs');
    const code = await checkStream(STREAM, '2026-01-01', '2026-01-03');
    expect(code).toBe(0);
    expect(tables.data_completeness_incidents).toHaveLength(0);
  });

  it('still runs the recovery pass while paused — a prior incident that is now fully backfilled gets closed', async () => {
    mockRegistry.opsService = { paused: true, pausedReason: 'test_compliance_pause' };
    tables.qsr_service_stats = [
      { loc: '0003708', dt: '2026-01-01' },
      { loc: '0003708', dt: '2026-01-02' },
      { loc: '0003708', dt: '2026-01-03' },
    ];
    tables.data_completeness_incidents = [
      { loc: '0003708', stream: 'qsr_service_stats', date_start: '2026-01-01', date_end: '2026-01-02', classification: 'unclassified', cause: 'unknown', recovery_status: 'open' },
    ];
    const { checkStream } = await import('../../scripts/check-data-completeness.mjs');
    await checkStream(STREAM, '2026-01-01', '2026-01-03');
    const inc = tables.data_completeness_incidents.find(r => r.loc === '0003708');
    expect(inc.recovery_status).toBe('backfilled');
  });
});

describe('checkStream — date_start-creep coalescing', () => {
  it('shifts an ongoing incident in place instead of duplicating it when its date_start creeps forward', async () => {
    mockRegistry.opsService = { paused: false };
    // Window 01-01..01-06. 01-01..01-03 now have rows (the front backfilled); 01-04..01-06 are
    // still missing (the outage continues, grew by one day since the last run).
    tables.qsr_service_stats = [
      { loc: '0044689', dt: '2026-01-01' },
      { loc: '0044689', dt: '2026-01-02' },
      { loc: '0044689', dt: '2026-01-03' },
    ];
    // Prior run wrote this from when the gap was 01-03..01-05 (before 01-03 backfilled and
    // 01-06 went missing).
    tables.data_completeness_incidents = [
      { loc: '0044689', stream: 'qsr_service_stats', date_start: '2026-01-03', date_end: '2026-01-05', classification: 'unclassified', cause: 'unknown', recovery_status: 'open' },
    ];
    const { checkStream } = await import('../../scripts/check-data-completeness.mjs');
    await checkStream(STREAM, '2026-01-01', '2026-01-06');

    const rowsForLoc = tables.data_completeness_incidents.filter(r => r.loc === '0044689');
    expect(rowsForLoc).toHaveLength(1); // re-dated in place, never duplicated
    expect(rowsForLoc[0].date_start).toBe('2026-01-04');
    expect(rowsForLoc[0].date_end).toBe('2026-01-06');
    expect(rowsForLoc[0].recovery_status).toBe('open');
  });

  it('still inserts a genuinely new, non-adjacent gap as its own row', async () => {
    mockRegistry.opsService = { paused: false };
    tables.qsr_service_stats = [
      // 0044689: same creeping-gap shape as above
      { loc: '0044689', dt: '2026-01-01' }, { loc: '0044689', dt: '2026-01-02' }, { loc: '0044689', dt: '2026-01-03' },
      // 0005183: fully present except a brand-new, isolated gap on 01-05 with no prior incident
      { loc: '0005183', dt: '2026-01-01' }, { loc: '0005183', dt: '2026-01-02' }, { loc: '0005183', dt: '2026-01-03' },
      { loc: '0005183', dt: '2026-01-04' }, { loc: '0005183', dt: '2026-01-06' },
    ];
    tables.data_completeness_incidents = [
      { loc: '0044689', stream: 'qsr_service_stats', date_start: '2026-01-03', date_end: '2026-01-05', classification: 'unclassified', cause: 'unknown', recovery_status: 'open' },
    ];
    const { checkStream } = await import('../../scripts/check-data-completeness.mjs');
    await checkStream(STREAM, '2026-01-01', '2026-01-06');

    const shifted = tables.data_completeness_incidents.filter(r => r.loc === '0044689');
    expect(shifted).toHaveLength(1);
    expect(shifted[0].date_start).toBe('2026-01-04');

    const fresh = tables.data_completeness_incidents.filter(r => r.loc === '0005183');
    expect(fresh).toHaveLength(1);
    expect(fresh[0].date_start).toBe('2026-01-05');
    expect(fresh[0].date_end).toBe('2026-01-05');
  });

  it('an exact repeat of an already-open incident (no creep) upserts unchanged, not shifted or duplicated', async () => {
    mockRegistry.opsService = { paused: false };
    tables.qsr_service_stats = [
      { loc: '0044689', dt: '2026-01-01' }, { loc: '0044689', dt: '2026-01-02' },
      // 01-03..01-05 still missing, exactly matching the existing incident's own range
    ];
    tables.data_completeness_incidents = [
      { loc: '0044689', stream: 'qsr_service_stats', date_start: '2026-01-03', date_end: '2026-01-05', classification: 'legitimate', cause: 'weather', recovery_status: 'open' },
    ];
    const { checkStream } = await import('../../scripts/check-data-completeness.mjs');
    await checkStream(STREAM, '2026-01-01', '2026-01-05');

    const rowsForLoc = tables.data_completeness_incidents.filter(r => r.loc === '0044689');
    expect(rowsForLoc).toHaveLength(1);
    expect(rowsForLoc[0].date_start).toBe('2026-01-03');
    expect(rowsForLoc[0].date_end).toBe('2026-01-05');
    // A human's prior classification/cause survives the re-upsert untouched.
    expect(rowsForLoc[0].classification).toBe('legitimate');
    expect(rowsForLoc[0].cause).toBe('weather');
  });
});

describe('groupConsecutive', () => {
  it('groups a run of consecutive dates into one [start,end] pair', async () => {
    const { groupConsecutive } = await import('../../scripts/check-data-completeness.mjs');
    expect(groupConsecutive(['2026-01-04', '2026-01-05', '2026-01-06'])).toEqual([['2026-01-04', '2026-01-06']]);
  });

  it('splits a non-consecutive set into separate runs', async () => {
    const { groupConsecutive } = await import('../../scripts/check-data-completeness.mjs');
    expect(groupConsecutive(['2026-01-01', '2026-01-02', '2026-01-10'])).toEqual([['2026-01-01', '2026-01-02'], ['2026-01-10', '2026-01-10']]);
  });
});
