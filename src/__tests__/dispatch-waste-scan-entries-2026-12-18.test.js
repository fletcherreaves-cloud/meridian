// @ts-nocheck
// District Waste Scan fed from qsr_waste_entries_manual (manual Waste export, by time), with the frozen qsr_waste only as a fallback for
// store-days the export does not cover. Synthetic, real-SHAPED rows (loader output shapes); no owner values.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
const __fake = {};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from(table) { const cfg = __fake[table]; let r = null;
    const q = { select() { return q; }, eq() { return q; }, gte() { return q; }, lte() { return q; }, range(f, t) { r = [f, t]; return q; },
      then(res, rej) { const rows = (cfg && cfg.rows) || []; return Promise.resolve({ data: r ? rows.slice(r[0], r[1] + 1) : rows, error: null }).then(res, rej); } };
    return q; }, storage: { from: () => ({}) } }),
}));
import { mergeWasteForScan } from '../engine/manual-inventory-detail.js';
import { scanWaste } from '../engine/eom-waste-scan.js';

const PS = '2026-11-01', PE = '2026-11-30';
// loadQsrWasteEntries shape
const ent = (loc, dt, hhmm, type, who, amount, extra = {}) => ({ loc, dt, enteredAt: `${extra.cal || dt}T${hhmm}:00`, type, submittedBy: who, source: 'BOS', amount, periodStart: PS, periodEnd: PE });
const typicalDays = (loc, who) => ['02', '03', '04', '05', '06', '09', '10'].map(d => ent(loc, `2026-11-${d}`, '10:00', 'raw', who, 20));

describe('mergeWasteForScan: entries -> the engine shape', () => {
  it('busn_dt -> dt, time of entered_at -> tm, wtype -> type, submitted_by -> manager, edited false; promo is not waste', () => {
    const out = mergeWasteForScan([
      ent('0003708', '2026-11-05', '13:45', 'completed', 'Pat Q - e1', 4.5),
      ent('3708', '2026-11-05', '09:00', 'promo', 'Pat Q - e1', 9),
    ], []);
    expect(out).toEqual([{ loc: '3708', dt: '2026-11-05', tm: '13:45:00', type: 'completed', amount: 4.5, manager: 'Pat Q - e1', source: 'BOS', edited: false, origin: 'export' }]);
  });
});

describe('the scan flags something real from new-shape rows', () => {
  it('a manager-day outlier is flagged, and a session is one BUSINESS day (an after-midnight entry joins the previous day)', () => {
    const rows = [
      ...typicalDays('3708', 'Lee R - e2'), ...typicalDays('3708', 'Pat Q - e1'),
      // one session: 22:00 on the 11th and 01:30 on the 12th (business day the 11th) -> $150 + $150 together
      ent('3708', '2026-11-11', '22:00', 'raw', 'Pat Q - e1', 150),
      ent('3708', '2026-11-11', '01:30', 'raw', 'Pat Q - e1', 150, { cal: '2026-11-12' }),
    ];
    const res = scanWaste(mergeWasteForScan(rows, []), { period: '2026-11' });
    const st = res.stores.find(s => s.loc === '3708');
    expect(st).toBeTruthy();
    const f = st.flags.find(x => x.kind === 'session');
    expect(f).toBeTruthy();
    expect(Math.round(f.dollars)).toBe(300);                       // both entries in ONE session
    expect(f.label).toMatch(/2026-11-11/);                          // keyed on the business date, not the calendar date
    expect(st.flags.some(x => x.kind === 'concentration')).toBe(true); // Pat owns most of the store's waste
  });
  it('without any rows from the new table (the old behaviour: frozen pull only, empty after Nov 14) the scan finds nothing', () => {
    expect(scanWaste(mergeWasteForScan([], []), { period: '2026-12' }).nFlags).toBe(0);
  });
});

describe('fallback to the frozen qsr_waste: new table wins, never double counted', () => {
  const frozen = (loc, dt, amount, mgr = 'e9') => ({ loc, dt, tm: '10:00:00', type: 'raw', amount, manager: mgr, edited: false });
  it('drops frozen rows on any store-day inside an export range, keeps the ones outside it and stores the export does not have', () => {
    const entries = [
      { ...ent('0003708', '2026-11-12', '10:00', 'raw', 'Pat Q - e1', 10), periodStart: '2026-11-10', periodEnd: '2026-11-30' },
      { ...ent('0003708', '2026-11-14', '10:00', 'raw', 'Pat Q - e1', 12), periodStart: '2026-11-10', periodEnd: '2026-11-30' },
    ];
    const old = [
      frozen('3708', '2026-11-05', 100),   // before the export range -> kept
      frozen('3708', '2026-11-11', 77),    // inside the range, a day with NO entries (zero-waste day) -> still covered, dropped
      frozen('3708', '2026-11-12', 55),    // same store-day the export has -> dropped (no double count)
      frozen('0006972', '2026-11-12', 40), // a store the export does not have -> kept (padded loc matches unpadded)
    ];
    const out = mergeWasteForScan(entries, old);
    expect(out.reduce((s, r) => s + r.amount, 0)).toBe(10 + 12 + 100 + 40);
    expect(out.filter(r => r.loc === '3708' && r.dt === '2026-11-12')).toHaveLength(1);
    expect(out.find(r => r.dt === '2026-11-11')).toBeUndefined();
    expect(out.some(r => r.loc === '6972' && r.amount === 40)).toBe(true);
  });
  it('the scan total for a store equals the merged sum (no store-day counted twice)', () => {
    const entries = typicalDays('3708', 'Lee R - e2');
    const old = [...typicalDays('3708', 'Lee R - e2').map(e => ({ loc: '3708', dt: e.dt, tm: '10:00:00', type: 'raw', amount: e.amount, manager: 'e2', edited: false }))];
    const res = scanWaste(mergeWasteForScan(entries, old).concat([{ loc: '3708', dt: '2026-11-20', amount: 1, manager: 'x', type: 'raw' }]), { period: '2026-11' });
    const merged = mergeWasteForScan(entries, old);
    expect(merged).toHaveLength(entries.length);
    expect(res.stores.every(s => s.total <= 20 * entries.length + 1)).toBe(true);
  });
});

describe('through the real loader', () => {
  it('loadQsrWasteEntries rows (with the export range) feed the merge and the scan', async () => {
    vi.resetModules(); vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake');
    const db = r => ({ loc: '0003708', entered_at: `${r.dt}T${r.hhmm}:00`, wtype: r.type, submitted_by: r.who, source: 'BOS', line_seq: 1, busn_dt: r.dt, amount: r.amount, period_start: PS, period_end: PE, updated_at: 'x' });
    __fake.qsr_waste_entries_manual = { rows: [
      ...['02', '03', '04', '05', '06', '09', '10'].map(d => db({ dt: `2026-11-${d}`, hhmm: '10:00', type: 'raw', who: 'Lee R - e2', amount: 20 })),
      db({ dt: '2026-11-11', hhmm: '10:00', type: 'raw', who: 'Lee R - e2', amount: 200 }),
    ] };
    const L = await import('../lib/supabase.js');
    const entries = await L.loadQsrWasteEntries({ period: '2026-11' });
    expect(entries[0]).toMatchObject({ loc: '3708', periodStart: PS, periodEnd: PE });
    const res = scanWaste(mergeWasteForScan(entries, []), { period: '2026-11' });
    expect(res.stores[0].flags.some(f => f.kind === 'session' && Math.round(f.dollars) === 200)).toBe(true);
    vi.unstubAllEnvs();
  });
});

// Panel wiring. A loader-only test passes even when the dashboard never calls the loader (the first cut of this change destructured
// ten results from an eight-entry Promise.all, so the entries never reached the scan). Read the load effect itself: every destructured
// name must have a matching entry at the same position, and the waste loaders must be called with the selected period.
describe('EOM dashboard load effect actually calls the waste loaders', () => {
  const src = readFileSync(new URL('../views/eom-dashboard.js', import.meta.url), 'utf8');
  const m = src.match(/const \[([^\]]+)\] = await Promise\.all\(\[([\s\S]*?)\n      \]\);/);
  const names = m[1].split(',').map(x => x.trim());
  const entries = m[2].split('\n').map(l => l.trim()).filter(l => /^load\w+\(/.test(l));
  it('the destructuring and the Promise.all have the same length', () => { expect(entries.length).toBe(names.length); });
  it('wasteEntries (we) is loadQsrWasteEntries({period}) and wastePeriods (wp) is loadQsrWastePeriods({period}), each caught to []', () => {
    expect(entries[names.indexOf('we')]).toMatch(/^loadQsrWasteEntries\(\{ period: p \}\)\.catch\(\(\) => \[\]\),?$/);
    expect(entries[names.indexOf('wp')]).toMatch(/^loadQsrWastePeriods\(\{ period: p \}\)\.catch\(\(\) => \[\]\),?$/);
  });
  it('the results are stored and the scan reads the merged rows', () => {
    expect(src).toMatch(/setWasteEntries\(we \|\| \[\]\)/);
    expect(src).toMatch(/mergeWasteForScan\(wasteEntries, waste\)/);
    expect(src).toMatch(/scanWasteRows\.filter\(x => scoped\.has/);
  });
});

describe('uniform / same-$ rule is off for export rows only', () => {
  const sameAmount = (loc, mk) => ['02', '03', '04', '05', '06'].map(d => mk(loc, `2026-11-${d}`, 5.26));
  const asEntry = (loc, dt, amt) => ent(loc, dt, '10:00', 'raw', 'Lee R - e2', amt);
  const asFrozen = (loc, dt, amt) => ({ loc, dt, tm: '10:00:00', type: 'raw', amount: amt, manager: 'e2', edited: false });
  it('the same amount on 5 days from export rows gives NO uniform flag', () => {
    const res = scanWaste(mergeWasteForScan(sameAmount('3708', asEntry), []), { period: '2026-11' });
    expect(res.stores.flatMap(s => s.flags).some(f => f.kind === 'uniform')).toBe(false);
  });
  it('the same rows from the frozen qsr_waste source still flag', () => {
    const res = scanWaste(sameAmount('3708', asFrozen), { period: '2026-11' });
    expect(res.stores.flatMap(s => s.flags).some(f => f.kind === 'uniform')).toBe(true);
  });
  it('session, concentration and spike keep working on export rows (only uniform is off)', () => {
    const rows = [...typicalDays('3708', 'Lee R - e2'), ...typicalDays('3708', 'Pat Q - e1'), ent('3708', '2026-11-11', '10:00', 'raw', 'Pat Q - e1', 300)];
    const kinds = scanWaste(mergeWasteForScan(rows, []), { period: '2026-11' }).stores.flatMap(s => s.flags.map(f => f.kind));
    expect(kinds).toContain('session'); expect(kinds).toContain('concentration'); expect(kinds).not.toContain('uniform');
  });
});
