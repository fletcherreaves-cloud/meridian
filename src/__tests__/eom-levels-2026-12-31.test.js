// @vitest-environment happy-dom
// One food cost report, four depths (owner, 2026-12-31). Engine rules, the screen, and the message/shared link that reuse the same text.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { buildEomLevels, sortItems, crewName, casesText, packHistory, unpackHistory, plainText, levelForAltitude, START_MAX } from '../engine/eom-levels.js';
import { runDiagnosis, formatDiagnosisReport } from '../engine/eom-diagnosis.js';
import { buildEomReport } from '../engine/eom-report-build.js';
import { diagnoseIncompleteCount } from '../engine/eom-inventory.js';
import { EomLevels, levelText, pagesText, pagesToCopy } from '../views/eom-levels-view.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const P = '2026-12', PRIOR = ['2026-09', '2026-10', '2026-11'], LAST_DAY = new Date(2026, 11, 31, 19, 0);
const v = (wrin, descr, dolDiff, over = {}) => ({ wrin, descr, cls: 'Food', dolDiff, variance: dolDiff / 2, rawWaste: 1, compWaste: 0, ...over });
const hist = (map) => ({ periods: PRIOR, rows: Object.entries(map).flatMap(([wrin, a]) => a.map((d, n) => d == null ? null : { wrin, period: PRIOR[n], dolDiff: d }).filter(Boolean)) });
const FRIES = v('00004-849', 'FRIES/440 NATURAL F16/6', -602), QP = v('00006-465', '4:1 100% Beef Patty', -1002, { variance: -822, rawWaste: 0 });
const HIST = { '00004-849': [-552, -998, -683], '00006-465': [-91, -189, -99], '00019-008': [401, 497, 462], '06294-045': [-240, -260, null], '06294-072': [null, null, -136], '08549-026': [-27, 44, -19], '10537-004': [-37, 61, 181] };
const ROWS = [FRIES, QP, v('00019-008', 'COKE/BULK', 405), v('06294-072', 'MCDN ICM RDFAT VAN WHEY', -285), v('08549-026', 'APPLE SLICES/1.2 OZ/PROMO PKG', 182), v('08549-020', 'APPLE SLICES/1.2 OZ (Obsolete 2 days left)', -140), v('10537-004', 'BREADED CHICKEN BREAST STRIP', -226)];
const diag = (variance = ROWS, data = {}) => runDiagnosis({ store: '11657', storeName: 'Test Store', period: P, asOf: LAST_DAY, data: { variance, ...data } });
const fob = (pct, tgt = 0.0445, components = []) => ({ pct, tgt, dollars: pct * 365000, components });
const build = (o = {}, rows) => buildEomLevels(diag(rows), { fob: fob(0.0466), history: hist(HIST), caseSz: { '00006-465': 60 }, asOf: LAST_DAY, ...o });
const kind = (w, rows = ROWS, h = hist(HIST)) => sortItems(rows, { period: P, history: h }).items.find(i => i.wrins.includes(w)).kind;

describe('sorting items by their own past months', () => {
  it('tells every-month from new', () => { expect(kind('00004-849')).toBe('every-month'); expect(kind('00006-465')).toBe('new'); });
  it('an every-month item that gets clearly worse is new again', () => { expect(kind('00004-849', [v('00004-849', 'FRIES/', -1600)])).toBe('new'); });
  it('follows an item across a number change, so ice cream mix is not called new', () => { expect(kind('06294-072')).toBe('every-month'); });
  it('reads an old and a new number of one product together', () => {
    const S = sortItems(ROWS, { period: P, history: hist(HIST) });
    expect(S.pairs).toEqual([{ name: 'apple slices', cls: 'food', over: 182, short: -140, net: 42 }]);
    expect(kind('08549-020')).toBe('small');
  });
  it("knows last month's wrong count coming back", () => { expect(kind('10537-004')).toBe('came-back'); });
  it('soft drinks are never a single-item finding', () => { expect(kind('00019-008')).toBe('drink'); });
});

describe('Start here', () => {
  it('lists only what a recount can change, each item once, three at most', () => {
    const lv = build();
    expect(lv.actions.map(a => a.wrin)).toEqual(['00006-465']);
    const many = Array.from({ length: 9 }, (_, i) => v(`9000${i}-000`, `THING ${i}`, -300 - i));
    const m = build({}, many);
    expect(m.actions).toHaveLength(START_MAX);
    expect(new Set(m.actions.map(a => a.wrin)).size).toBe(START_MAX);
  });
  it('says what, where and when it is done, in cases first', () => {
    const a = build().actions[0];
    expect(a.title).toBe('Quarter patties: 13 and a half cases less than expected ($1,002)');
    expect(a.what).toBe('Recount quarter patties. In November it was $99 short.');
    expect(a.where).toMatch(/freezer.*No waste was written down\. Was any thrown out\?/);
    expect(a.done).toMatch(/new count is entered/);
    expect(build().start).toContain('## Start here (before you close tonight)');
  });
  it('points at a transfer big enough to explain it', () => {
    const t = { wrin: '00006-465', dir: 'In', units: 720, counterpartyNsn: '24471', dt: '2026-12-06', lineAmt: 877 };
    expect(build({ transfers: [t] }).actions[0].where).toMatch(/transfer in from .+ on December 6 was 12 cases\. Check that it really moved/);
    expect(build({ transfers: [{ ...t, units: 30 }] }).actions[0].where).not.toMatch(/transfer/);
    expect(build({ transfers: [{ ...t, dir: 'Out' }] }).actions[0].where).not.toMatch(/transfer/);
  });
  it('leads with the result, above or below target', () => {
    expect(build({ fob: fob(0.0358, 0.038) }).headline).toMatch(/^You beat your target\. Food Over Base is 3\.58% against a 3\.80% target, about \$803 better\.$/);
    const o = build({ fob: fob(0.0466, 0.0445, [{ key: 'statv', label: 'Stat Variance', deltaPp: 0.3 }, { key: 'raw', label: 'Raw', deltaPp: 0.1 }]) });
    expect(o.headline).toMatch(/^You are 0\.21 points over your target/);
    expect(o.wayBack).toMatch(/does not match the count: 0\.30 points/);
  });
  it('an unfinished count comes first and no single item is called out yet', () => {
    const onHand = ROWS.map(r => ({ wrin: r.wrin, descr: r.descr, cls: 'Food', onHandAmt: 100, totalUnits: 10, lastCounted: null }));
    const more = Array.from({ length: 6 }, (_, i) => ({ wrin: `8000${i}-000`, descr: `ITEM ${i}`, cls: 'Food', onHandAmt: 50, totalUnits: 5, lastCounted: null }));
    const lv = build({ incomplete: diagnoseIncompleteCount([...onHand, ...more], { period: P, asOf: LAST_DAY }) });
    expect(lv.headline).toMatch(/^The count isn't finished yet/);
    expect(lv.actions).toHaveLength(1);
    expect(lv.actions[0].title).toBe('Count the 13 items still open');
    expect(lv.good).toBe('');
  });
  it('toys are one line with no dollars', () => {
    const inc = { uncounted: [{ wrin: '1', cls: 'Non Product', state: 'never', valueAtRisk: 90 }, { wrin: '2', cls: 'Non Product', state: 'never', valueAtRisk: 20 }] };
    expect(build({ incomplete: inc }).start).toMatch(/Non-Product: 2 items left to count\.\n/);
  });
  it('never uses the old wording', () => {
    for (const t of [build().glance, build().start, build().patterns]) expect(t).not.toMatch(/CRITICAL|SHORT \$|OVER \$|Investigate|Impossible|\dpp|rabbits|WRIN/);
  });
  it('without past months it says so and does not pretend to know', () => {
    const lv = build({ history: null });
    expect(lv.start).toMatch(/Past months could not be loaded/);
    expect(lv.patterns).toMatch(/Past months are not loaded/);
  });
});

describe('Patterns', () => {
  const t = build().patterns;
  it('shows the months side by side and who has each new item', () => {
    expect(t).toContain('| Fries | -$552 | -$998 | -$683 | -$602 |');
    expect(t).toMatch(/Quarter patties \| -\$91 \| -\$189 \| -\$99 \| -\$1,002 \| On the store list/);
    expect(t).toMatch(/Ice cream mix \| -\$240 \| -\$260 \| -\$136 \| -\$285/);
    expect(t).toMatch(/November's count coming back[\s\S]*Breaded chicken strips: \$181 over in November, \$226 short now/);
  });
});

describe('helpers', () => {
  it('crew names and cases', () => {
    expect(crewName('SWEETENER FOR BREWED TEA')).toBe('tea sweetener');
    expect(crewName('SOMETHING/ODD 12 OZ (New)')).toBe('something odd');
    expect([casesText(-270, 60), casesText(60, 60), casesText(30, 60), casesText(5, 60), casesText(5, null)]).toEqual(['4 and a half cases', '1 case', 'half a case', '', '']);
  });
  it('a shared link carries past months and rebuilds the same page', () => {
    const h = hist(HIST), levels = { ...packHistory({ periods: [...PRIOR, P], rows: h.rows }, P), caseSz: { '00006-465': 60 } };
    expect(unpackHistory(JSON.parse(JSON.stringify(levels))).rows).toHaveLength(h.rows.length);
    const o = { loc: '11657', name: 'Test Store', period: P, asOf: LAST_DAY, variance: ROWS, components: { sales: 365000, fob: 17009 }, targets: { tFOBTarget: 0.0445 } };
    expect(buildEomReport({ ...o, levels }).recapMd).toBe(build().start.replace('4.66%', '4.66%'));
    expect(buildEomReport(o).recapMd).toMatch(/Recount Candidates/);   // a link sent before this keeps the recap it was sent with
  });
  it('email text has no markdown marks', () => { expect(plainText(build().start + build().patterns)).not.toMatch(/\*\*|^#|^\|/m); });
  it('each role opens at its own depth', () => { expect(['store', 'patch', 'district'].map(levelForAltitude)).toEqual(['glance', 'patterns', 'everything']); });
});

describe('names: the full report keeps them, the short pages never use them', () => {
  const waste = Array.from({ length: 12 }, (_, i) => ({ dt: `2026-12-${String(i + 1).padStart(2, '0')}`, tm: '21:00', amount: i === 9 ? 400 : 10, manager: i % 4 ? 'Pat Q' : 'Sam R', type: 'raw' }));
  const rawItems = [{ wrin: '00006-465', descr: '4:1 100% Beef Patty', counts: [{ dt: '2026-12-31', difference: -400, manager: 'Pat Q' }] }];
  const res = diag(ROWS, { waste, rawItems });
  it('who counted and who logged waste show in Everything only', () => {
    expect(formatDiagnosisReport(res, { mode: 'full', asOf: LAST_DAY })).toMatch(/Pat Q/);   // owner, 2026-12-31: keep names
    const l = buildEomLevels(res, { fob: fob(0.0466), history: hist(HIST), asOf: LAST_DAY });
    const short = plainText([l.glance, l.start, l.patterns].map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    expect(short.length).toBeGreaterThan(200);
    expect(short).not.toMatch(/Pat Q|Sam R/);
  });
});

describe('the count list and the systemic line agree', () => {
  it('toys worth under $25 are in both', () => {
    const onHand = Array.from({ length: 9 }, (_, i) => ({ wrin: `7000${i}-000`, descr: `TOY ${i}`, cls: 'Non Product', onHandAmt: i < 5 ? 60 : 4, totalUnits: 3, lastCounted: null }));
    const r = diag([], { onHand }), inc = diagnoseIncompleteCount(onHand, { period: P, asOf: LAST_DAY });
    expect(inc.uncounted.filter(u => u.state === 'never')).toHaveLength(9);
    expect(r.findings.find(f => f.checkId === 'incomplete-count').title).toMatch(/^9 items/);
  });
});

describe('the screen', () => {
  let root, el;
  afterEach(() => { act(() => root.unmount()); el.remove(); });
  const Wrap = ({ levels, start = 'glance', loading }) => { const [d, setD] = React.useState(start); return React.createElement(EomLevels, { levels, depth: d, onDepth: setD, loading }, 'FULL REPORT HERE'); };
  const show = (p) => { el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el); act(() => root.render(React.createElement(Wrap, p))); };
  const click = (t) => act(() => { [...el.querySelectorAll('button')].filter(b => b.textContent === t).pop().click(); });
  it('walks from the headline through one item at a time to the end', () => {
    show({ levels: build() });
    expect(el.textContent).toMatch(/0\.21 points over your target/);
    expect(el.textContent).not.toMatch(/FULL REPORT HERE|Quarter patties:/);
    click('Start here');
    expect(el.textContent).toMatch(/1 of 1Quarter patties: 13 and a half cases/);
    click('Next');
    expect(el.textContent).toMatch(/That's the list.*Nothing to do here/);
    click('Patterns'); expect(el.querySelector('table')).toBeTruthy();
    click('Everything'); expect(el.textContent).toMatch(/FULL REPORT HERE/);
  });
  it('waits for past months instead of showing a half answer, but the full report opens right away', () => {
    show({ levels: build({ history: null }), loading: true });
    expect(el.textContent).toMatch(/Checking past months/);
    click('Everything'); expect(el.textContent).toMatch(/FULL REPORT HERE/);
  });
  it('copy and print take every page opened, in order, and the one on screen', () => {
    const lv = build(), ids = (seen, d) => pagesText(lv, seen, d, 'THE FULL REPORT').map(p => p.id);
    expect(ids([], 'everything')).toEqual(['everything']);
    expect(ids(['start'], 'start')).toEqual(['start']);
    expect(ids(['patterns', 'glance'], 'start')).toEqual(['start', 'patterns']);   // Start here repeats Glance, so it covers it
    expect(ids(['glance'], 'patterns')).toEqual(['glance', 'patterns']);
    const t = pagesToCopy(pagesText(lv, ['glance', 'start'], 'everything', 'THE FULL REPORT'));
    expect(t).toMatch(/0\.21 points over your target[\s\S]*Quarter patties[\s\S]*THE FULL REPORT$/);
  });
  it('the Start here page carries the whole list, not just the item on screen, and all of Glance', () => {
    const lv = build(); for (const t of [lv.headline, lv.wayBack, lv.good].filter(Boolean)) expect(lv.start).toContain(t);
    for (const a of lv.actions) expect(lv.start).toContain(a.title);
  });
  it('copy and print use the depth that is open', () => {
    show({ levels: build() });
    const lv = build(); expect(levelText(lv, 'start')).toBe(lv.start); expect(levelText(lv, 'everything')).toBe(null);
  });
});
