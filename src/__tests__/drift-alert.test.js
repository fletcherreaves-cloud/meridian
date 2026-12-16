// @ts-nocheck
// Nightly drift alert (card req-1797442000001, 2026-12-16). Every test below goes through the REAL code the job runs:
// metric-source.js's own metricSeriesWithSource over ds rows, scripts/drift-alert.mjs's runComparison/publishDrift,
// and the real comment builder -- only Supabase and GitHub are replaced (an in-memory GitHub).
import { describe, it, expect } from 'vitest';
import { metricSeriesWithSource } from '../engine/metric-source.js';
import { runComparison, publishDrift, tableVsExport } from '../../scripts/drift-alert.mjs';
import {
  METRICS, METRIC_BY_KEY, closedBusinessDays, openBusinessDay, compareStoreDay, summarize, driftRows, driftMap,
  diffAgainstBaseline, parseBaselineFromBody, acceptedReason, classifyAppSource, describeDrift, largest, TOP_N,
} from '../../scripts/lib/drift-alert.mjs';

const D = s => new Date(s + 'T12:00:00Z');
const DAYS = ['2026-12-09', '2026-12-10', '2026-12-11'];
const WINDOW = { from: DAYS[0], to: DAYS[2], days: 3 };

// One store, three closed days. App: DAR rollup rows (qsrActSummaryRows). Report: the parsed export rows.
function fixture({ appSales = 10000, appGc = 900, reportSales = 10000, reportGc = 900, cash = -5 } = {}) {
  const ds = {
    qsrActSummaryRows: DAYS.map(d => ({ loc: '3708', date: D(d), sales: d === '2026-12-10' ? appSales : 10000, allNetSales: 10100, gc: d === '2026-12-10' ? appGc : 900 })),
    cashRows: DAYS.map(d => ({ loc: '3708', date: D(d), allNetSales: 10100 })),
    glimpseRows: DAYS.map(d => ({ loc: '3708', date: D(d), oepe: 150 })),
    ctrlRows: DAYS.map(d => ({ loc: '3708', date: D(d), cashOSAmt: cash })),
    opsRows: [], opsSalesRows: [],
  };
  const mk = rows => new Map(rows.map(r => [`3708|${r.d}`, { ...r, loc: '3708', date: D(r.d), _file: 'Operations Report test.xlsx' }]));
  const best = {
    ops_sales_daily: mk(DAYS.map(d => ({ d, productSales: d === '2026-12-10' ? reportSales : 10000, allNetSales: 10100, stwGc: d === '2026-12-10' ? reportGc : 900 }))),
    ops_rows: mk(DAYS.map(d => ({ d, oepe: 150 }))),
    ctrl_rows: mk(DAYS.map(d => ({ d, cashOSAmt: cash }))),
  };
  return { ds, best };
}
const run = f => runComparison({ ds: f.ds, best: f.best, days: DAYS, metricSeriesWithSource });

// An in-memory GitHub: just enough of the REST surface stream-reconciliation's helpers call.
function fakeGithub() {
  const issues = []; const comments = [];
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : null;
    const ok = (json, status = 200) => ({ ok: true, status, json: async () => json });
    if (/\/labels\/[^/]+$/.test(url) && method === 'GET') return { ok: false, status: 404, json: async () => ({}) };
    if (/\/labels$/.test(url) && method === 'POST') return ok({});
    if (/\/issues\?/.test(url) && method === 'GET') return ok(issues.map(i => ({ ...i })));
    if (/\/issues$/.test(url) && method === 'POST') { const i = { number: issues.length + 1, state: 'open', title: body.title, body: body.body }; issues.push(i); return ok(i, 201); }
    const m = url.match(/\/issues\/(\d+)(\/comments)?$/);
    if (m && m[2] && method === 'POST') { comments.push({ number: +m[1], body: body.body }); return ok({}, 201); }
    if (m && method === 'PATCH') { Object.assign(issues[+m[1] - 1], body); return ok({}); }
    throw new Error(`unexpected ${method} ${url}`);
  };
  return { issues, comments, gh: { token: 't', owner: 'o', repo: 'r', fetchImpl } };
}
const publish = (g, results, at = '2026-12-16T11:23:00Z') =>
  publishDrift({ results, summary: summarize(results), window: WINDOW, measuredAt: at, runUrl: 'https://example.test/run/1', accepted: results.filter(r => r.accepted && r.status !== 'match'), gh: g.gh });

describe('DONE WHEN 1: a seeded store-day off by more than the tolerance produces a comment naming it', () => {
  it('names the store, date, metric, both values and the source the app used', async () => {
    const results = run(fixture({ appSales: 10050, reportSales: 10000 }));
    const g = fakeGithub();
    const out = await publish(g, results);
    expect(out.commented).toBe(true);
    expect(g.comments).toHaveLength(1);
    const c = g.comments[0].body;
    expect(c).toContain('3708');
    expect(c).toContain('2026-12-10');
    expect(c).toContain('Product Net Sales');
    expect(c).toContain('$10,050.00');   // what the app showed
    expect(c).toContain('$10,000.00');   // what the report says
    expect(c).toContain('qsrActSummaryRows.sales');   // which source the app used that day
  });
  it('the seeded drift is the ONLY difference: the other two days and the other metrics stay clean', () => {
    const results = run(fixture({ appSales: 10050 }));
    const drift = driftRows(results);
    expect(drift.map(r => `${r.date}|${r.metric}`)).toEqual(['2026-12-10|productSales']);
  });
  it('reverting the comparison (everything "matches") makes the same scenario post nothing, so the test above would fail', async () => {
    const results = run(fixture({ appSales: 10050 })).map(r => ({ ...r, status: 'match' }));   // what a reverted/neutered compare would yield
    const g = fakeGithub();
    expect((await publish(g, results)).commented).toBe(false);
  });
});

describe('the match rule: dollars within $1, guest count exact, OEPE within 1 second', () => {
  const m = k => METRIC_BY_KEY[k];
  const e = v => ({ value: v, source: 'qsrActSummaryRows', field: 'x' });
  it('dollars', () => {
    expect(compareStoreDay(m('productSales'), e(10000.99), 10000).status).toBe('match');
    expect(compareStoreDay(m('productSales'), e(10001.01), 10000).status).toBe('differs');
    expect(compareStoreDay(m('cashOverShort'), e(-5.9), -5).status).toBe('match');
    expect(compareStoreDay(m('cashOverShort'), e(-6.1), -5).status).toBe('differs');
  });
  it('guest count is exact', () => {
    expect(compareStoreDay(m('guestCount'), e(900), 900).status).toBe('match');
    expect(compareStoreDay(m('guestCount'), e(901), 900).status).toBe('differs');
  });
  it('OEPE within one second', () => {
    expect(compareStoreDay(m('oepeNoPark'), e(150.9), 150).status).toBe('match');
    expect(compareStoreDay(m('oepeNoPark'), e(151.2), 150).status).toBe('differs');
  });
  it('no report value (or a blank OEPE cell parsed as 0) means nothing to compare', () => {
    expect(compareStoreDay(m('oepeNoPark'), e(150), 0)).toBeNull();
    expect(compareStoreDay(m('guestCount'), e(900), null)).toBeNull();
  });
  it('the app showing nothing where the report has a number is a difference, not a skip', () => {
    const r = compareStoreDay(m('guestCount'), null, 900);
    expect(r.status).toBe('app-blank');
    expect(r.appValue).toBeNull();
  });
});

describe('decision 2: independence is recorded, and a settled-table read-back is never a clean pass', () => {
  it('cash over/short read from ctrl_rows by the app is "not independent", not a pass', () => {
    const results = run(fixture({ cash: -5 }));
    const cash = results.filter(r => r.metric === 'cashOverShort');
    expect(cash.length).toBe(3);
    expect(cash.every(r => r.independent === false)).toBe(true);
    const s = summarize(results).cashOverShort;
    expect(s.cleanPass).toBe(0);
    expect(s.notIndependent).toBe(3);
  });
  it('an independent match (DAR rollup) IS a clean pass', () => {
    const s = summarize(run(fixture())).productSales;
    expect(s.cleanPass).toBe(3);
    expect(s.notIndependent).toBe(0);
  });
  it('a DAR day the loader already reconciled to ops_sales_daily is not independent either', () => {
    const f = fixture();
    f.ds.qsrActSummaryRows[1].reconciled = { src: 'ops_sales_daily' };
    const r = run(f).find(x => x.date === '2026-12-10' && x.metric === 'productSales');
    expect(r.independent).toBe(false);
    expect(r.appSource).toContain('reconciled to ops_sales_daily');
    expect(summarize(run(f)).productSales.cleanPass).toBe(2);
  });
  it('a day reconciled to the sales ledger is still an independent comparison', () => {
    expect(classifyAppSource({ source: 'qsrActSummaryRows', field: 'sales' }, 'sales_ledger_daily').independent).toBe(true);
  });
  it('every settled-table source is classified not independent', () => {
    for (const s of ['opsSalesRows', 'ctrlRows', 'opsRows']) expect(classifyAppSource({ source: s, field: 'x' }).independent).toBe(false);
  });
  it('a not-independent day that still differs is reported as a difference with the tag', () => {
    const f = fixture({ cash: -5 });
    f.best.ctrl_rows.get('3708|2026-12-10').cashOSAmt = -50;
    const r = driftRows(run(f)).find(x => x.metric === 'cashOverShort');
    expect(describeDrift(r)).toContain('not independent');
  });
});

describe('DONE WHEN 2: a run with no differences posts nothing; an unchanged result is never repeated', () => {
  it('no differences, first run: no comment (the baseline is still written)', async () => {
    const g = fakeGithub();
    const out = await publish(g, run(fixture()));
    expect(out.commented).toBe(false);
    expect(g.comments).toHaveLength(0);
    expect(g.issues).toHaveLength(1);
    expect(parseBaselineFromBody(g.issues[0].body).drifts).toEqual({});
  });
  it('the same drift on the next night is not commented again', async () => {
    const g = fakeGithub();
    const results = run(fixture({ appSales: 10050 }));
    await publish(g, results, '2026-12-16T11:23:00Z');
    await publish(g, results, '2026-12-17T11:23:00Z');
    expect(g.comments).toHaveLength(1);
    expect(g.issues).toHaveLength(1);
  });
  it('a NEW store-day commented, then an old one clearing is commented, then a clean run is silent', async () => {
    const g = fakeGithub();
    await publish(g, run(fixture({ appSales: 10050 })));                         // night 1: first run, 1 difference
    const two = fixture({ appSales: 10050 });
    two.ds.qsrActSummaryRows[2].gc = 950;                                         // a second store-day drifts (12-11 guest count)
    await publish(g, run(two));                                                   // night 2: one new
    expect(g.comments).toHaveLength(2);
    expect(g.comments[1].body).toContain('New since last run');
    expect(g.comments[1].body).toContain('2026-12-11');
    await publish(g, run(fixture({ appSales: 10050 })));                          // night 3: the guest-count one cleared
    expect(g.comments).toHaveLength(3);
    expect(g.comments[2].body).toContain('Cleared since last run');
    await publish(g, run(fixture()));                                             // night 4: the last one cleared
    expect(g.comments).toHaveLength(4);
    await publish(g, run(fixture()));                                             // night 5: all clean, nothing changed
    expect(g.comments).toHaveLength(4);
  });
  it('a value change on a still-differing store-day updates the baseline but posts nothing', async () => {
    const g = fakeGithub();
    await publish(g, run(fixture({ appSales: 10050 })));
    await publish(g, run(fixture({ appSales: 10060 })));
    expect(g.comments).toHaveLength(1);
    expect(parseBaselineFromBody(g.issues[0].body).drifts['3708|2026-12-10|productSales']).toEqual([10060, 10000]);
  });
  it('a difference that rolls out of the window is dropped silently, not reported as cleared', () => {
    const prev = { drifts: { '3708|2026-11-01|productSales': [1, 2] } };
    const d = diffAgainstBaseline({}, prev, WINDOW);
    expect(d.cleared).toEqual([]);
  });
});

describe('decision 4: accepted differences and the first-comment shape', () => {
  it('the known store-days are accepted, others are not', () => {
    expect(acceptedReason('5985', '2026-11-12')).toBeTruthy();
    expect(acceptedReason('44689', '2026-11-16')).toBeTruthy();
    expect(acceptedReason('44689', '2026-11-17')).toBeNull();
    expect(acceptedReason('3708', '2026-11-12')).toBeNull();
  });
  it('an accepted store-day never counts as a difference or alerts', async () => {
    const f = fixture({ appSales: 10050 });
    f.ds.qsrActSummaryRows.forEach(r => { r.loc = '5985'; }); f.ds.cashRows.forEach(r => { r.loc = '5985'; }); f.ds.glimpseRows.forEach(r => { r.loc = '5985'; }); f.ds.ctrlRows.forEach(r => { r.loc = '5985'; });
    for (const t of Object.values(f.best)) for (const [k, v] of [...t]) { t.delete(k); t.set(k.replace('3708', '5985'), v); }
    // 5985 is accepted only Nov 11-13; move the days there
    const days = ['2026-11-11', '2026-11-12', '2026-11-13'];
    const remap = (arr) => arr.forEach((r, i) => { r.date = D(days[i]); });
    remap(f.ds.qsrActSummaryRows); remap(f.ds.cashRows); remap(f.ds.glimpseRows); remap(f.ds.ctrlRows);
    for (const t of Object.values(f.best)) { const rows = [...t.values()]; t.clear(); rows.forEach((v, i) => t.set(`5985|${days[i]}`, v)); }
    const results = runComparison({ ds: f.ds, best: f.best, days, metricSeriesWithSource });
    expect(results.some(r => r.accepted)).toBe(true);
    expect(driftRows(results)).toEqual([]);
    const g = fakeGithub();
    const out = await publishDrift({ results, summary: summarize(results), window: { from: days[0], to: days[2], days: 3 }, measuredAt: 'x', accepted: [], gh: g.gh });
    expect(out.commented).toBe(false);
  });
  it('the first comment has per-metric counts and at most the 20 largest differences, with every one in the collapsed full list', async () => {
    const f = fixture();
    // 30 drifting store-days (one store per loc) of increasing size
    const many = []; const bestSales = new Map(); const bestOps = new Map(); const bestCtrl = new Map();
    const rows = [];
    for (let i = 1; i <= 30; i++) {
      const loc = String(1000 + i);
      rows.push({ loc, date: D('2026-12-10'), sales: 10000 + i * 10, allNetSales: 10100, gc: 900 });
      bestSales.set(`${loc}|2026-12-10`, { productSales: 10000 });
    }
    const ds = { qsrActSummaryRows: rows, cashRows: [], glimpseRows: [], ctrlRows: [], opsRows: [], opsSalesRows: [] };
    const results = runComparison({ ds, best: { ops_sales_daily: bestSales, ops_rows: bestOps, ctrl_rows: bestCtrl }, days: ['2026-12-10'], metricSeriesWithSource });
    const drift = driftRows(results).filter(r => r.metric === 'productSales');
    expect(drift).toHaveLength(30);
    const g = fakeGithub();
    await publishDrift({ results, summary: summarize(results), window: { from: '2026-12-10', to: '2026-12-10', days: 1 }, measuredAt: 'x', runUrl: 'https://example.test/run/9', accepted: [], gh: g.gh });
    const c = g.comments[0].body;
    expect(c).toContain('| Product Net Sales |');
    expect(c).toContain('First run');
    const top = c.split('<details>')[0];
    expect((top.match(/^- store /gm) || []).length).toBe(TOP_N);
    expect(top).toContain('store 1030');          // the largest is in the top 20
    expect(top).not.toContain('store 1001 ');     // the smallest is not
    expect((c.split('<details>')[1].match(/^- store /gm) || []).length).toBe(30);   // full list holds all
    expect(c).toContain('https://example.test/run/9');
    expect(largest(drift)).toHaveLength(TOP_N);
  });
});

describe('window: the last 35 CLOSED business days, today never counted', () => {
  it('at 5:23am Central on Dec 16 the open day is Dec 16 and the last closed day is Dec 15', () => {
    const now = new Date('2026-12-16T11:23:00Z');   // 05:23 CST
    expect(openBusinessDay(now)).toBe('2026-12-16');
    const days = closedBusinessDays(now, 35);
    expect(days).toHaveLength(35);
    expect(days[34]).toBe('2026-12-15');
    expect(days[0]).toBe('2026-11-11');
    expect(days).not.toContain('2026-12-16');
  });
  it('at 2am Central the business day is still yesterday: that day is open and excluded', () => {
    const now = new Date('2026-12-16T08:00:00Z');   // 02:00 CST on Dec 16 -> business day Dec 15 is still open
    expect(openBusinessDay(now)).toBe('2026-12-15');
    expect(closedBusinessDays(now, 35).pop()).toBe('2026-12-14');
  });
  it('the cutover follows Central time, not UTC (the runner is UTC)', () => {
    // 03:30 UTC Dec 16 = 21:30 CST Dec 15: the open day is Dec 15, not Dec 16
    expect(openBusinessDay(new Date('2026-12-16T03:30:00Z'))).toBe('2026-12-15');
  });
  it('a report row outside the window is never compared', () => {
    const f = fixture();
    const results = runComparison({ ds: f.ds, best: f.best, days: ['2026-12-10'], metricSeriesWithSource });
    expect(new Set(results.map(r => r.date))).toEqual(new Set(['2026-12-10']));
  });
});

describe('settled tables are checked against the newest export with export-verify.diffExportAgainstStored', () => {
  it('a stored row that disagrees with the export is reported; matching tables are clean', () => {
    const f = fixture();
    f.ds.opsSalesRows = DAYS.map(d => ({ loc: '3708', date: D(d), productSales: 10000, allNetSales: 10100, stwGc: 900 }));
    f.ds.opsRows = DAYS.map(d => ({ loc: '3708', date: D(d), oepe: 150 }));
    const clean = tableVsExport({ ds: f.ds, best: f.best });
    expect(clean.ops_sales_daily.mismatches).toEqual([]);
    expect(clean.ops_rows.mismatches).toEqual([]);
    f.ds.opsSalesRows[1].productSales = 9000;   // a direct database edit
    const bad = tableVsExport({ ds: f.ds, best: f.best });
    expect(bad.ops_sales_daily.mismatches.map(m => `${m.loc}|${m.date}|${m.field}`)).toEqual(['3708|2026-12-10|productSales']);
  });
});

describe('every metric is wired to a real chain and a real settled field', () => {
  it('app keys exist in METRIC_SOURCES and every metric names one settled field', async () => {
    const { METRIC_SOURCES } = await import('../engine/metric-source.js');
    for (const m of METRICS) { expect(METRIC_SOURCES[m.app], m.app).toBeTruthy(); expect(m.settled.field).toBeTruthy(); }
  });
  it('OEPE compares the no-parked basis: the parser reads the report column "OEPE W/O Parked" into ops_rows.oepe', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync('src/parsers/index.js', 'utf8');
    expect(src).toMatch(/oepe:findCol\(h,'OEPE W\/O Parked'\)/);
    expect(src).toMatch(/park:findCol\(h,'DT Parked %'\)/);
    expect(METRIC_BY_KEY.oepeNoPark.settled).toEqual({ table: 'ops_rows', field: 'oepe' });
  });
});

describe('driftMap / baseline round trip', () => {
  it('survives the issue body', async () => {
    const g = fakeGithub();
    const results = run(fixture({ appSales: 10050 }));
    await publish(g, results);
    expect(parseBaselineFromBody(g.issues[0].body).drifts).toEqual(driftMap(results));
  });
});
