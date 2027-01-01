// Ruling out the noise in the food cost report, and the owner's list of what runs short nearly everywhere (src/engine/food-cost-screen.js).
import { describe, it, expect } from 'vitest';
import { indexHistory, everywhereItems, screenStore, districtShortList, priorPeriods, itemName } from '../engine/food-cost-screen.js';
import { runDiagnosis, formatDiagnosisReport } from '../engine/eom-diagnosis.js';

const P = '2026-12', LOCS = Array.from({ length: 20 }, (_, i) => String(1001 + i)), MS = [...priorPeriods(P, 6), P];
// one item at one store: dollars for Jun..Dec (null = no row)
const item = (loc, wrin, descr, d, o = {}) => MS.map((period, n) => d[n] == null ? null : { loc, period, wrin: (o.wrinAt && o.wrinAt(period)) || wrin, descr, cls: o.cls || 'Food', dolDiff: d[n], variance: o.v ? o.v[n] : d[n], expUsage: o.e ?? 1000, rawWaste: 1, compWaste: 0 }).filter(Boolean);
// enough ordinary rows that no month looks half loaded
const filler = loc => Array.from({ length: 10 }, (_, k) => item(loc, `9000${k}-001`, `ITEM ${k}`, MS.map(() => 1))).flat();
const run = (rows, loc = '1001', extra = {}) => { const all = [...LOCS.flatMap(filler), ...rows], idx = indexHistory(all), variance = all.filter(r => r.loc === loc && r.period === P);
  return { idx, variance, s: screenStore({ loc, period: P, variance, idx, every: everywhereItems(idx, P), ...extra }) }; };
const kinds = s => Object.fromEntries(s.items.map(i => [i.fam, i.kind + (i.pattern ? '/' + i.pattern : '')]));

describe('sorting one store', () => {
  it('close to its own usual is set aside; same way but far past usual stays as a question', () => {
    const { s } = run([...item('1001', '00004-849', 'FRIES/440 NATURAL F16/6', [0, 0, 0, -600, -650, -700, -740]), ...item('1001', '00006-465', '4:1 100% Beef Patty', [0, 0, 0, -400, -550, -700, -1337])]);
    expect(kinds(s)).toEqual({ '00004': 'usual', '00006': 'ask/further' });
    expect(s.ask[0].ask).toMatch(/usually runs about \$550 short here, and this month is further out/);
    expect(s.aside[0].why).toMatch(/Sep \$600 short, Oct \$650 short, Nov \$700 short/);
    expect([...s.quiet]).toEqual(['00004-849']);
  });
  it('last month off the other way asks for a recount, and is never set aside', () => {
    const { s } = run(item('1001', '00018-022', 'SHREDDED LETTUCE', [0, 0, 0, 5, -5, 300, -280]));
    expect(kinds(s)).toEqual({ '00018': 'ask/recount' }); expect([...s.quiet]).toEqual([]);
    expect(s.ask[0].ask).toMatch(/^Last month was \$300 over and this month is \$280 short\. Can someone count it again before we trust either month\?/);
    // under half as big last month is not a swing
    expect(kinds(run(item('1001', '00018-022', 'SHREDDED LETTUCE', [0, 0, 0, 5, -5, 139, -280])).s)).toEqual({ '00018': 'ask/new' });
  });
  it('closer to right than usual is set aside only when all three months ran the same way and it is $100 or more closer', () => {
    const k = d => kinds(run(item('1001', '00004-849', 'FRIES/440 NATURAL F16/6', [0, 0, 0, ...d])).s)['00004'];
    expect(k([-700, -750, -800, -600])).toBe('closer'); expect(k([-700, -750, -800, -651])).toBe('usual');
    expect(k([20, -750, -800, -300])).toBe('ask/mixed'); expect(k([-10, -20, -900, -200])).toBe('ask/new');
    expect(run(item('1001', '00004-849', 'FRIES/440 NATURAL F16/6', [0, 0, 0, -700, -750, -800, -600])).s.aside[0].why).toMatch(/Closer to right than usual, which is about \$750 short \(Sep \$700 short/);
  });
  it('two months of three the same way is not "always runs this way"', () => {
    const { s } = run(item('1001', '00407-958', 'Chicken McNuggets', [0, 0, 0, -273, -551, 9, -298]));
    expect(kinds(s)).toEqual({ '00407': 'ask/mixed' }); expect(s.ask[0].ask).toMatch(/does not run the same way every month here \(about \$272 short on average\)/);
  });
  it('a new number for the same product is read with the old one', () => {
    const { s } = run(item('1001', 'x', 'MCDN ICM RDFAT VAN WHEY', [0, 0, 0, -300, -310, -320, -330], { wrinAt: p => p === P ? '06294-072' : '06294-045' }));
    expect(kinds(s)).toEqual({ '06294': 'usual' });
  });
  it('says "not sure yet" for a half-loaded month, an uncounted item, and a count that is mostly not in', () => {
    const it1 = item('1001', '00004-849', 'FRIES/440 NATURAL F16/6', [0, 0, 0, null, -690, -700, -740]);
    expect(run(it1).s.unsure[0].why).toMatch(/Only 2 of the last 3 months are on file/);
    const ok = item('1001', '00006-465', '4:1 100% Beef Patty', [0, 0, 0, -10, -10, -10, -900]);
    expect(kinds(run(ok, '1001', { open: new Set(['00006-465']) }).s)).toEqual({ '00006': 'unsure' });
    expect(kinds(run(ok, '1001', { tooEarly: true }).s)).toEqual({ '00006': 'unsure' });
    // the store's October file came in with only this item: that month is missing, not clean
    const all = [...LOCS.flatMap(filler).filter(r => !(r.loc === '1001' && r.period === '2026-10')), ...ok], idx = indexHistory(all);
    expect(screenStore({ loc: '1001', period: P, variance: all.filter(r => r.loc === '1001' && r.period === P), idx, every: new Map() }).items[0].past).toEqual([-10, null, -10]);
  });
  it('soft drinks are read as one number, and a transfer or a round case is asked about, never stated', () => {
    const { s } = run([...item('1001', '00486-001', 'DR PEPPER /BIB', [0, 0, 0, 0, 0, 0, -400]), ...item('1001', '00019-001', 'COKE/BULK', [0, 0, 0, 0, 0, 0, 390])]);
    expect(kinds(s)).toEqual({ '00486': 'drinks', '00019': 'drinks' });
    const q = run(item('1001', '00006-465', '4:1 100% Beef Patty', [0, 0, 0, 0, 0, 0, -1000], { v: [0, 0, 0, 0, 0, 0, -400] }), '1001', { caseSz: { '00006-465': 200 }, transfers: [{ wrin: '00006-465', dir: 'IN', units: 400, dt: '2026-12-06', counterpartyNsn: '24471' }] }).s.ask[0].ask;
    expect(q).toMatch(/transfer in from .* on Dec 6 was about that size\. Did it really move/); expect(q).toMatch(/almost exactly 2 cases\. Was a case missed/);
  });
});

describe('short almost everywhere', () => {
  const rows = [
    ...LOCS.flatMap(l => item(l, '06294-072', 'MCDN ICM RDFAT VAN WHEY', MS.map(() => l === '1002' ? -700 : -300), { v: MS.map(() => -500) })),            // 50% over at all
    ...LOCS.flatMap((l, n) => item(l, '00507-009', 'BACON STRIP/THICK CUT APL WOOD', MS.map(() => -100), { v: MS.map(() => n < 5 ? -50 : -200) })),      // 5 stores right
    ...LOCS.flatMap(l => item(l, '00005-086', '100% PURE BEEF', MS.map(() => -400), { v: MS.map(() => -30) })),                                          // all right, big volume
    ...LOCS.slice(0, 17).flatMap(l => item(l, '00013-350', 'CHEESE/AMERICAN/SLICES', MS.map(() => -400))),                                               // 17 stores: not enough
    ...MS.map(period => ({ loc: '18213', period, wrin: '00013-350', descr: 'x', cls: 'Food', dolDiff: -400, variance: -1, expUsage: 9 })),                // closed store never counts
  ];
  it('three groups, by whether any store gets it right, with months, dollars and the best store', () => {
    const { idx } = run(rows), list = districtShortList(idx, P);
    expect(list.map(r => [r.name, r.group, r.stores, r.months, r.running, r.right.length, r.of])).toEqual([['Regular beef patties', 'most', 20, 7, 7, 20, 20], ['Ice cream mix', 'none', 20, 7, 7, 0, 20], ['Bacon', 'some', 20, 7, 7, 5, 20]]);
    expect(list[1].perMonth).toBeCloseTo(-(19 * 300 + 700)); expect(list[1].over).toBeCloseTo(0.5);
    expect(list[2].best).toMatchObject({ loc: '1001' });
  });
  it('comes off a store\'s list when the store is at its own usual, and stays when it is not', () => {
    expect(run(rows, '1002').s.aside.map(i => i.kind)).toContain('everywhere');
    const far = rows.map(r => r.loc === '1003' && r.period === P && r.wrin === '06294-072' ? { ...r, dolDiff: -900 } : r);
    const i = run(far, '1003').s.ask[0]; expect(i.fam).toBe('06294'); expect(i.ask).toMatch(/Most stores run short on it, but this one is further/);
  });
  it('cup sizes keep their size, so two sizes do not read as one item twice', () => {
    expect([itemName('26HOL/30OZCLRCPMCCAFE'), itemName('26HOL/22OZCLRCPMCCAFE')]).toEqual(['30 oz clear cups', '22 oz clear cups']);
  });
});

describe('the full report', () => {
  const rows = [...item('1001', '00004-849', 'FRIES/440 NATURAL F16/6', [0, 0, 0, 600, 650, 700, 740]), ...item('1001', '00006-465', '4:1 100% Beef Patty', [0, 0, 0, -10, -10, -10, -900])];
  const { s, variance } = run(rows), diag = screen => runDiagnosis({ store: '1001', storeName: 'Test', period: P, asOf: new Date('2026-12-31T20:00:00'), data: { variance, screen } });
  it('without a screen it is exactly what it was', () => {
    const r = diag(undefined), t = formatDiagnosisReport(r);
    expect(r.findings.some(f => f.data.wrin === '00004-849')).toBe(true); expect(t).toMatch(/Focus now/); expect(t).toMatch(/CRITICAL/); expect(t).not.toMatch(/Worth a question|Set aside/);
  });
  it('with one, set-aside items are never flagged, causes become questions, and every dollar still shows', () => {
    const r = diag(s), t = formatDiagnosisReport(r);
    expect(r.findings.some(f => f.data.wrin === '00004-849')).toBe(false); expect(r.findings.some(f => f.data.wrin === '00006-465')).toBe(true);
    expect(t).toMatch(/Worth a question: 1 of 2 items/); expect(t).toMatch(/Set aside, and why: 1/); expect(t).toMatch(/\*\*Fries\*\* \(\$740 over\)/);
    expect(t).not.toMatch(/Focus now|CRITICAL|Investigate|probably high|Decision guide/);
    expect(t).toMatch(/Reference — full detail[\s\S]*FRIES[\s\S]*\$740/);
    // the store message and the housekeeping text never change, even if a screened result reached them
    for (const mode of ['recap', 'followup']) expect(formatDiagnosisReport({ ...diag(undefined), screen: s }, { mode })).toBe(formatDiagnosisReport(diag(undefined), { mode }));
  });
});
