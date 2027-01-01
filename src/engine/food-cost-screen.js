// @ts-nocheck
// ── Rule out the noise before the food cost report calls an item out, and one list of what runs short nearly everywhere ──
// Stage 1 of the plan the owner approved 2026-12-31 ("Start stage 1"). Only the owner sees either one for now. Pure: no React, no fetch, no model.
//
// Measured on all stores, Aug to Nov 2026 (memory/food-cost-rule-outs-2027-01-01.md): about 7 in 10 items that are $100 or more off come back the
// same way the next month and about 1 in 20 swing back the way a miscount does. So most "recount this" advice was wrong, and the useful question is
// not "how big is it" but "is it different from what this store always does".
//   unsure     the count or the history is not all there (three past months), so it says so instead of flagging
//   everywhere short by $25 or more at 18 or more stores in 6 of the last 7 months: one problem for the owner, not a recount in every store
//   usual      $50 or more the same way in at least 2 of the last 3 months: nothing to recount
//              (both of these also need all 3 past months to run the same way as this one, and to be within $100 of the store's own average)
//   drinks     all soft drinks together are near the store's usual
//   closer     same way all 3 months and now $100 or more nearer to right than the store's own average: nothing to recount
//   ask        whatever is left, always worded as a question and never as a cause. When last month was off the other way by at least half as
//              much, the question is a recount: 1 in 3 of those swing again, against 1 in 10 of the other questions
// They are tested in that order.
// Old and new item numbers are read together (first five digits), and food, condiment and paper only.
import { normClass } from './eom-inventory.js';
import { classifyItemPattern } from './eom-item-pattern.js';
import { FOUNTAIN_ROLLUP_RE } from './eom-diagnosis.js';
import { crewName, casesText, family } from './eom-levels.js';
import { STORE_NAMES, unpadLoc } from '../constants.js';

export const SCREEN = { flag: 100, same: 50, near: 100, look: 3, everyStores: 18, everyDollars: 25, everyMonths: 6, everyOf: 7, right: 0.10 };
const CLOSED_STORES = new Set(['18213']);   // Lindsay's old number: its last month would read as a second store
const KINDS = new Set(['food', 'condiment', 'paper']);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const mon = p => MON[Number(String(p).slice(5, 7)) - 1] || p;
const $ = n => '$' + Math.abs(Math.round(n || 0)).toLocaleString();
const way = n => n < 0 ? 'short' : 'over';
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
// Three cup sizes all read "clear cups" on the short pages, which shows one at a time. A full list needs the size, and a few plainer names.
const PLAIN = [[/MCRIB ROLL/i, 'McRib rolls'], [/^LID.*FLAT/i, 'flat cold cup lids'], [/^LID 30 ?OZ/i, '30 oz cold cup lids'],
  [/LEMONADE CONC/i, 'lemonade concentrate'], [/LEMONADE SYRUP/i, 'lemonade syrup'], [/CRINKLE PICKLE/i, 'crinkle pickles'], [/10 ?PC NUGGET CRTN/i, '10-piece McNugget cartons'], [/20 ?PC MCNUGGET/i, '20-piece McNugget cartons'], [/^PIE ?CTN/i, 'baked pie cartons'], [/MEAL BNDLG CTN/i, 'meal bundle cartons'], [/BREAKFAST BASE/i, 'breakfast base'], [/KID FRY CARTON/i, 'kids fry cartons']];
export function itemName(descr, wrin) {
  const d = String(descr || ''); for (const [re, n] of PLAIN) if (re.test(d)) return n;
  const n = crewName(d, wrin), oz = /cups/.test(n) && d.match(/(\d+(?:\.\d+)?) ?OZ/i);
  return oz ? `${oz[1]} oz ${n}` : n;
}
const isDrink = d => FOUNTAIN_ROLLUP_RE.test(String(d || ''));

export function priorPeriods(period, n) {
  let [y, m] = String(period).split('-').map(Number); const out = [];
  for (let i = 0; i < n; i++) { m -= 1; if (!m) { m = 12; y -= 1; } out.unshift(`${y}-${String(m).padStart(2, '0')}`); }
  return out;
}

/** rows = [{loc, period, wrin, cls, descr, dolDiff, variance, expUsage}] for every store. */
export function indexHistory(rows) {
  const items = new Map(), counts = {};
  for (const r of rows || []) {
    const loc = unpadLoc(String(r.loc)); if (CLOSED_STORES.has(loc)) continue;
    const c = counts[loc] || (counts[loc] = {}); c[r.period] = (c[r.period] || 0) + 1;
    const cls = normClass(r.cls); if (!KINDS.has(cls)) continue;
    const f = family(r.wrin), k = `${loc}|${f}`;
    let o = items.get(k); if (!o) items.set(k, o = { loc, fam: f, cls, descr: r.descr, seen: '', m: {} });
    if (r.period >= o.seen) { o.seen = r.period; o.descr = r.descr; o.cls = cls; }
    const m = o.m[r.period] || (o.m[r.period] = { d: 0, v: 0, e: 0 });
    m.d += Number(r.dolDiff) || 0; m.v += Number(r.variance) || 0; m.e += Number(r.expUsage) || 0;
  }
  // A month with fewer than half the store's usual number of items only half loaded: treat it as missing, never as "nothing was off".
  const thin = {};
  for (const loc in counts) {
    const n = Object.values(counts[loc]).sort((a, b) => a - b), usual = n[n.length >> 1];
    thin[loc] = new Set(Object.keys(counts[loc]).filter(p => counts[loc][p] < usual / 2));
  }
  const byFam = new Map();
  for (const o of items.values()) { if (!byFam.has(o.fam)) byFam.set(o.fam, []); byFam.get(o.fam).push(o); }
  return { items, byFam, thin };
}
const monthOf = (idx, o, p) => !o || !o.m[p] || (idx.thin[o.loc] && idx.thin[o.loc].has(p)) ? null : o.m[p];

/** Items short at nearly every store: Map(fam -> {stores (this month), months (of the last 7), running}). */
export function everywhereItems(idx, period) {
  const ps = [...priorPeriods(period, SCREEN.everyOf - 1), period], out = new Map();
  for (const [fam, os] of idx.byFam) {
    const n = ps.map(p => os.filter(o => { const m = monthOf(idx, o, p); return m && m.d <= -SCREEN.everyDollars; }).length);
    const hit = n.filter(x => x >= SCREEN.everyStores).length;
    if (hit < SCREEN.everyMonths) continue;
    let running = 0; for (let i = n.length - 1; i >= 0 && n[i] >= SCREEN.everyStores; i--) running++;
    out.set(fam, { stores: n[n.length - 1], months: hit, running });
  }
  return out;
}

/**
 * Sort one store's items. `open` = item numbers not counted yet; `tooEarly` = most of the count is not in.
 * `partial` = the month is not over, so "usual" (full months) is only a guide.
 */
export function screenStore({ loc, period, variance, idx, every, open = new Set(), tooEarly = false, partial = false, caseSz = {}, transfers = [] }) {
  const l = unpadLoc(String(loc)), prior = priorPeriods(period, SCREEN.look);
  const seen = new Map(), groups = new Map();
  for (const v of variance || []) { const k = String(v.wrin), p = seen.get(k); if (!p || Math.abs(v.dolDiff || 0) > Math.abs(p.dolDiff || 0)) seen.set(k, v); }
  for (const v of seen.values()) { if (!KINDS.has(normClass(v.cls))) continue; const f = family(v.wrin); if (!groups.has(f)) groups.set(f, []); groups.get(f).push(v); }

  const all = [];
  for (const [fam, rows] of groups) {
    const big = [...rows].sort((a, b) => Math.abs(b.dolDiff || 0) - Math.abs(a.dolDiff || 0))[0];
    const now = rows.reduce((t, v) => t + (Number(v.dolDiff) || 0), 0), units = rows.reduce((t, v) => t + (Number(v.variance) || 0), 0);
    const h = idx.items.get(`${l}|${fam}`), past = prior.map(p => { const m = monthOf(idx, h, p); return m ? m.d : null; }), known = past.filter(d => d != null);
    all.push({ fam, wrins: rows.map(v => String(v.wrin)), wrin: String(big.wrin), descr: big.descr, name: itemName(big.descr, big.wrin), cls: normClass(big.cls), row: big, now, units, past, prior, known: known.length,
      usual: known.length ? mean(known) : null, last: past[past.length - 1],
      noWaste: rows.reduce((t, v) => t + (Number(v.rawWaste) || 0) + (Number(v.compWaste) || 0), 0) < 0.01 });
  }
  const items = all.filter(i => Math.abs(i.now) >= SCREEN.flag);
  const histLine = i => i.past.map((d, n) => `${mon(i.prior[n])} ${d == null ? 'not loaded' : `${$(d)} ${way(d)}`}`).join(', ');

  for (const i of items) {
    const s = Math.sign(i.now), sameWay = i.past.filter(d => d != null && Math.sign(d) === s && Math.abs(d) >= SCREEN.same).length, allSame = i.past.every(d => d != null && Math.sign(d) === s);
    const off = i.usual == null ? null : Math.abs(i.now - i.usual), near = off != null && off < SCREEN.near;
    const ev = every.get(i.fam);
    i.everywhere = ev && i.now < 0 ? ev : null;
    if (tooEarly) { i.kind = 'unsure'; i.why = 'Most of this count is not in yet.'; continue; }
    if (i.wrins.some(w => open.has(w))) { i.kind = 'unsure'; i.why = 'This item has not been counted for month-end yet.'; continue; }
    if (i.known < SCREEN.look) { i.kind = 'unsure'; i.newHere = true; i.why = `Only ${i.known} of the last ${SCREEN.look} months ${i.known === 1 ? 'is' : 'are'} on file, so there is no fair comparison yet.`; continue; }
    if (i.everywhere && allSame && near) { i.kind = 'everywhere'; i.why = `Short at ${ev.stores} stores this month, ${ev.months} of the last ${SCREEN.everyOf} months. This store usually runs about ${$(i.usual)} ${way(i.usual)}.`; continue; }
    if (sameWay >= 2 && allSame && near) { i.kind = 'usual'; i.why = `Usually about ${$(i.usual)} ${way(i.usual)} here (${histLine(i)}).`; continue; }
    i.kind = 'ask'; i.sameWay = sameWay; i.allSame = allSame;
  }

  // Soft drinks are read as one number (owner rule, 2026-08-31): one flavor short and another over is usually a swapped box, not a loss.
  const drinks = all.filter(i => isDrink(i.descr)), asked = items.filter(i => i.kind === 'ask' && isDrink(i.descr));
  if (asked.length && drinks.length > 1) {
    const now = drinks.reduce((t, i) => t + i.now, 0), was = prior.map((p, n) => drinks.reduce((t, i) => t + (i.past[n] || 0), 0)), usual = mean(was);
    if (Math.abs(now - usual) < SCREEN.near) for (const i of asked) { i.kind = 'drinks'; i.why = `All soft drinks together are ${$(now)} ${way(now)}, close to this store's usual (${$(usual)} ${way(usual)}). One flavor short and another over is usually a swapped box.`; }
  }

  for (const i of items.filter(x => x.kind === 'ask')) {
    const s = Math.sign(i.now), further = Math.abs(i.now) - Math.abs(i.usual);
    if (Math.sign(i.last) === -s && Math.abs(i.last) >= Math.abs(i.now) / 2) i.pattern = 'recount';
    else if (i.sameWay >= 2 && i.allSame && further <= -SCREEN.near) { i.kind = 'closer'; i.why = `Closer to right than usual, which is about ${$(i.usual)} ${way(i.usual)} (${histLine(i)}).`; }
    else i.pattern = i.sameWay < 2 ? 'new' : further >= SCREEN.near ? 'further' : 'mixed';
  }

  for (const i of items.filter(x => x.kind === 'ask')) {
    const size = casesText(i.units, caseSz[i.wrin] || i.wrins.map(w => caseSz[w]).find(Boolean)), usual = `${$(i.usual)} ${way(i.usual)}`;
    i.title = `${cap(i.name)}: ${$(i.now)} ${way(i.now)}${size ? ` (${size})` : ''}`;
    i.why = histLine(i);
    i.ask = i.pattern === 'recount' ? `Last month was ${$(i.last)} ${way(i.last)} and this month is ${$(i.now)} ${way(i.now)}. Can someone count it again before we trust either month?`
      : i.pattern === 'further' ? `It usually runs about ${$(i.usual)} ${way(i.now)} here, and this month is further out. What was different this month?`
      : i.pattern === 'mixed' ? `It does not run the same way every month here (about ${usual} on average). What was different this month?`
        : Math.abs(i.usual) < SCREEN.same ? `It has been close to right (usually about ${usual}). Can someone look for it and count it again?`
          : `It does not usually run this way (about ${usual}). Can someone look for it and count it again?`;
    if (i.everywhere && i.pattern === 'further') i.ask += ` Most stores run short on it, but this one is further from its own usual.`;
    const short = i.now < 0, cs = Number(caseSz[i.wrin]) || 0;
    const t = transfers.filter(x => i.wrins.includes(String(x.wrin)) && /^o/i.test(x.dir || '') !== short && Math.abs(Number(x.units) || 0) >= Math.max(0.5 * Math.abs(i.units), cs || 1)).sort((a, b) => Math.abs(b.units) - Math.abs(a.units))[0];
    if (t) { const d = String(t.dt || '').slice(5, 10).split('-').map(Number); i.ask += ` A transfer ${short ? 'in from' : 'out to'} ${STORE_NAMES[unpadLoc(String(t.counterpartyNsn || ''))] || 'another store'}${d[0] ? ` on ${MON[d[0] - 1]} ${d[1]}` : ''} was about that size. Did it really move, and did both stores enter it?`; }
    const n = cs ? Math.abs(i.units) / cs : 0;
    if (n >= 1 && Math.abs(n - Math.round(n)) <= 0.05) i.ask += ` It is almost exactly ${Math.round(n)} case${Math.round(n) === 1 ? '' : 's'}. Was a case missed or counted twice?`;
    if (short && i.noWaste && i.cls !== 'paper') i.ask += ' No waste was written down. Was any thrown out?';
    i.chips = classifyItemPattern([...i.past.map((d, k) => d == null ? null : { period: prior[k], dol: d }).filter(Boolean), { period, dol: i.now }], { tolerance: SCREEN.same }).chips.map(c => c.id);
  }
  const by = (a, b) => Math.abs(b.now - (b.usual || 0)) - Math.abs(a.now - (a.usual || 0)), size = (a, b) => Math.abs(b.now) - Math.abs(a.now);
  const pick = (k, f) => items.filter(i => i.kind === k).sort(f);
  const ask = pick('ask', by), unsure = pick('unsure', size), aside = ['everywhere', 'usual', 'closer', 'drinks'].flatMap(k => pick(k, size));
  const s = { loc: l, period, partial, start: items.length, ask, unsure, aside, quiet: new Set([...aside, ...unsure].flatMap(i => i.wrins)), items };
  return { ...s, lines: screenLines(s) };
}

const ASIDE = [['everywhere', 'Short almost everywhere'], ['usual', 'Runs this way here'], ['closer', 'Closer to right than usual'], ['drinks', 'Soft drinks, read together']];
/** The screened part of the full report, as markdown lines. */
export function screenLines(s) {
  const L = [`## Worth a question: ${s.ask.length} of ${s.start} items at $${SCREEN.flag} or more`, ''];
  if (s.partial) L.push('_The month is not over. "Usual" is a full month, so read these as early signs._', '');
  if (!s.ask.length) L.push(s.unsure.length ? 'Nothing to ask yet. Some items are waiting on a count or on history.' : 'Nothing to ask. Everything this size is how the store always runs.', '');
  s.ask.forEach((i, n) => L.push(`**${n + 1}. ${i.title}**`, '', `- ${i.ask}`, `- _Past months: ${i.why}. Item ${i.wrins.join(' + ')}._`, ''));
  if (s.unsure.length) L.push(`## Not sure yet: ${s.unsure.length}`, '', ...s.unsure.map(i => `- **${cap(i.name)}** (${$(i.now)} ${way(i.now)}): ${i.why}`), '');
  if (s.aside.length) {
    L.push(`## Set aside, and why: ${s.aside.length}`, '', 'Nothing here needs a recount.', '');
    for (const [k, label] of ASIDE) { const g = s.aside.filter(i => i.kind === k); if (g.length) L.push(`### ${label} (${g.length})`, '', ...g.map(i => `- **${cap(i.name)}** (${$(i.now)} ${way(i.now)}): ${i.why}`), ''); }
  }
  return L;
}

export const DISTRICT_GROUPS = [
  { id: 'none', label: 'No store or one store gets it right', hint: 'Check the recipe, yield or pack size first.' },
  { id: 'some', label: 'Some stores get it right', hint: 'The setup can work. Those stores can show the others.' },
  { id: 'most', label: 'Most stores get it right', hint: 'A small percent on a lot of product.' },
];
/** The owner's list. Right = within 10% of expected use over the last 7 months; a store needs 3 months on file to count. */
export function districtShortList(idx, period) {
  const ps = [...priorPeriods(period, SCREEN.everyOf - 1), period], out = [];
  for (const [fam, e] of everywhereItems(idx, period)) {
    const os = idx.byFam.get(fam), now = os.find(o => o.seen === period) || os[0];
    let dollars = 0, v = 0, x = 0; const st = [];
    for (const o of os) {
      const ms = ps.map(p => monthOf(idx, o, p)).filter(Boolean); if (!ms.length) continue;
      const sv = ms.reduce((t, m) => t + m.v, 0), se = ms.reduce((t, m) => t + m.e, 0);
      dollars += ms.reduce((t, m) => t + m.d, 0); v += sv; x += se;
      if (ms.length >= 3 && se > 1) st.push({ loc: o.loc, off: -sv / se });   // + = used more than expected
    }
    st.sort((a, b) => Math.abs(a.off) - Math.abs(b.off));
    const right = st.filter(s => Math.abs(s.off) <= SCREEN.right);
    out.push({ fam, name: cap(itemName(now.descr, fam)), descr: now.descr, cls: now.cls, stores: e.stores, months: e.months, running: e.running, perMonth: dollars / ps.length, over: x > 0 ? v / x * -1 : null,
      right: right.map(s => s.loc), of: st.length, best: st[0] || null, group: right.length <= 1 ? 'none' : right.length / st.length >= 0.7 ? 'most' : 'some' });
  }
  return out.sort((a, b) => a.perMonth - b.perMonth);
}
