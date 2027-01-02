// @ts-nocheck
// ── Supervisor recap notes: one draft per supervisor after month-end (owner, 2027-01-01: "yes, build it in") ──
// The December notes were written by hand from the food cost report. This writes the same note from the same numbers, for the owner to read and
// change. It never sends anything. Pure: no React, no fetch, no model.
//
// The rules the December notes followed, kept here:
//   three things at most per store, each item once, biggest first, cases before dollars
//   every thing says what, what to do, and when it is done
//   only items that are DIFFERENT from what the store always does (screenStore), never what runs short everywhere
//   last month's miscount coming back is called a correction, not a loss
//   one true good thing, or none
//   no cash, no employee names, and toys are only ever "left to count"
import { crewName, casesText, family } from './eom-levels.js';
import { priorPeriods } from './food-cost-screen.js';
import { STORE_NAMES, unpadLoc } from '../constants.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = p => MONTHS[Number(String(p).slice(5, 7)) - 1] || p;
const nextMonth = p => MONTHS[Number(String(p).slice(5, 7)) % 12];
const $ = n => '$' + Math.abs(Math.round(n || 0)).toLocaleString();
const pc = f => (f * 100).toFixed(2) + '%';
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const list = a => a.length < 2 ? (a[0] || '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
const way = n => n < 0 ? 'short' : 'over';
// "Ada-Country Club" reads as Ada. Two stores in one town keep enough to tell them apart: Ardmore-Broadway, Ardmore-Cooper.
const town = n => String(n).split(/[-/]/)[0].trim();
const towns = Object.values(STORE_NAMES).reduce((m, n) => { m[town(n)] = (m[town(n)] || 0) + 1; return m; }, {});
const short = l => { const n = String(STORE_NAMES[unpadLoc(String(l))] || l); return /^OKC/i.test(n) || (towns[town(n)] > 1 && new Set(Object.values(STORE_NAMES).filter(x => town(x) === town(n))).size > 1) ? n.split('/')[0].trim() : town(n); };

export const RECAP = {
  max: 3,          // things per store
  condiments: 0.0035, meals: 0.0015, waste: 1 / 3,   // share of sales: up this much on last month / above the company / under this part of the company
  min: 50,         // closer than this to its usual is not worth a line
  newStore: 300,   // a store with no past months: name differences this big
  swap: 0.15, swapCases: 5,   // a neighbor is off the other way by about the same amount, and it is at least this many cases
};

// What to do about an item, by what it is. First match wins. [name, if short, done, if over, done]
const COUNT = ['Count it again, every place it is kept.', 'a second person gets the same count'];
const ADVICE = [
  [/^fries/i, 'Watch fry portions at lunch, and check that dropped fries are written down.', 'portions are checked on two lunches', 'Weigh a few large fries at lunch, and make sure no case is counted in two places.', 'we know whether boxes are going out light or cases are counted twice'],
  [/ice cream mix/i, 'Check that mix dumped at cleaning goes on the waste sheet.', 'the next cleaning shows on the sheet'],
  [/nuggets|patties|filets|strips|hash browns|sausage|bacon/i, 'Check that dropped and expired product is being written down.', 'a week of waste sheets shows it'],
  [/biscuits|McGriddles|egg|burrito/i, 'Check that what is thrown out after breakfast is written down.', 'a week of waste sheets shows it'],
  [/frappe|smoothie|cold foam|syrup|shake|sweetener|lemonade|coffee|espresso|tea/i, 'Look for a missed box, and check the pump or recipe card.', 'the box count and the pump are checked'],
  [/coke|pepper|sprite|hi-c|fanta|powerade/i, 'Check for boxes changed out early or hooked to the wrong line.', 'the lines and boxes are checked'],
  [/juice|milk/i, 'Look for a missed case, and check that expired product is written down.', 'the next count is close to right'],
  [/cups|lids/i, 'Count them again: back stock, the shelf and open sleeves, holiday and regular.', 'every size is counted again'],
  [/cartons|boxes|papers|bags/i, 'Look in the back stock and the paper area for cases that were missed.', 'the cases are found, or we know they are gone'],
];
function advice(name, over) {
  const a = ADVICE.find(x => x[0].test(name));
  if (over) return a && a[3] ? [a[3], a[4]] : COUNT;
  return a ? [a[1], a[2]] : ['Look for a missed case, and count it again.', 'it is counted again'];
}

const caseOf = (s, i) => Number((s.caseSz || {})[i.wrin]) || i.wrins.map(w => Number((s.caseSz || {})[w])).find(Boolean) || 0;
const size = (i, cs) => { const c = casesText(i.units, cs); return c ? `${way(i.now)} ${i.now > 0 ? 'by ' : ''}${c} (${$(i.now)})` : `${way(i.now)} ${$(i.now)}`; };
function compared(i) {
  const u = i.usual;
  if (u == null) return '';
  if (Math.sign(u) !== Math.sign(i.now) || Math.abs(u) < 50) return 'Usually close to right.';
  const r = i.now / u;
  return r >= 2.5 ? 'Usually much smaller.' : r >= 1.8 ? 'About double the usual.' : r >= 1.15 ? `Up from a usual ${$(u)}.` : 'About what it usually is.';
}

/**
 * @param stores [{ loc, sup, pct, tgt, prevPct, c, pc0, screen, caseSz, left:[{descr,wrin}], toys:number, tooEarly, transfers }]
 *   pct/tgt/prevPct are fractions of sales. c and pc0 are this and last month's { sales, comp, raw, cond, emp, statv } in dollars.
 *   screen = screenStore()'s result for the store, or null when past months are not loaded.
 * @returns [{ sup, subject, body, stores:[loc] }] in the order given by `order` (supervisor names), then the rest
 */
export function buildSupervisorRecaps(stores, { period, order = [], from = '' } = {}) {
  const all = (stores || []).filter(s => s.pct != null), byLoc = Object.fromEntries(all.map(s => [s.loc, s]));
  const tot = k => all.reduce((t, s) => t + (Number(s.c && s.c[k]) || 0), 0), sales = tot('sales') || 1;
  const co = { waste: (tot('comp') + tot('raw')) / sales, emp: tot('emp') / sales, cond: tot('cond') / sales };
  const month = monthName(period), before = monthName(priorPeriods(period, 1)[0]);
  const lowest = [...all].sort((a, b) => a.pct - b.pct)[0], best = [...all].filter(s => s.tgt).sort((a, b) => (a.pct - a.tgt) - (b.pct - b.tgt))[0];
  const swaps = findSwaps(all);

  const storeBlock = s => {
    const d = s.tgt ? Math.round((s.pct - s.tgt) * 1e4) : null, sl = Number(s.c && s.c.sales) || 0;
    const head = `${short(s.loc).toUpperCase()}: ${pc(s.pct)}${s.tgt ? `, target ${pc(s.tgt)} (${d === 0 ? 'on target' : `${(Math.abs(d) / 100).toFixed(2)} ${d < 0 ? 'under' : 'over'} target`})` : ''}`;
    if (s.tooEarly) return { head, good: '', items: [{ x: `Most of the count (${s.left.length} items) is not from month-end.`, todo: 'If there is a month-end count sheet, please send it. If not, the month stands on a count taken early.', done: 'we have the sheet, or know there is not one' }] };
    const drop = s.prevPct != null ? s.prevPct - s.pct : null;
    const good = s === lowest && all.length > 5 ? 'Lowest food cost in the company.' : s === best && d < 0 && all.length > 5 ? 'Furthest under target of any store in the company.'
      : drop != null && drop >= 0.001 ? `Down ${(drop * 100).toFixed(2)} from ${before}.` : d != null && d <= -50 ? 'More than half a point under target.' : d != null && d > 0 && sl && (s.pct - s.tgt) * sl < 100 ? `Only ${$((s.pct - s.tgt) * sl)} over for the month.` : '';

    const c = []; // candidates: { at: dollars it matters by, x, todo, done }
    // A store with no past months (just opened) has no "usual". Name its biggest differences and say so, instead of saying nothing.
    const isNew = !!(s.screen && s.screen.items.length && s.screen.items.every(i => i.known < 3));
    if (isNew) for (const i of s.screen.unsure.filter(i => i.newHere && !i.everywhere && Math.abs(i.now) >= RECAP.newStore)) {
      c.push({ at: Math.abs(i.now), x: `${cap(i.name)} ${size(i, caseOf(s, i))}.`, tail: 'It is too soon to know what is usual here.', todo: COUNT[0], done: COUNT[1], group: 1 });
    }
    for (const i of (s.screen && s.screen.ask) || []) {
      const cs = caseOf(s, i), nm = cap(i.name);
      const at = Math.min(Math.abs(i.now), Math.abs(i.now - (i.usual || 0))), sw = swaps.get(`${s.loc}|${i.fam}`);
      if (at < RECAP.min) continue;   // about what it always is
      if (sw) { c.push({ at, x: `${nm} ${size(i, cs)}. ${compared(i)}`, ...sw }); continue; }
      // Last month off the other way by about as much: the two months cancel, so last month's count was the wrong one.
      const r = i.last ? -i.last / i.now : 0;
      if (i.pattern === 'recount' && r >= 0.7 && r <= 1.4) { c.push({ at: at / 2, x: `${nm} show${/s$/i.test(i.name) ? '' : 's'} ${size(i, cs)}. This looks like a correction, not a ${i.now < 0 ? 'loss' : 'gain'}.`, todo: `${before} was ${$(i.last)} ${way(i.last)}, so that count was likely off by about the same amount. Nothing to find.`, done: '' }); continue; }
      if (i.pattern === 'recount') { c.push({ at, x: `${nm} ${size(i, cs)}, after being ${$(i.last)} ${way(i.last)} in ${before}.`, todo: `The two months do not fit together. ${COUNT[0]}`, done: COUNT[1] }); continue; }
      const [todo, done] = advice(i.name, i.now > 0);
      c.push({ at, x: `${nm} ${size(i, cs)}. ${compared(i)}`, todo: i.noWaste && i.now < 0 && i.cls !== 'paper' && /written down/.test(todo) ? `None of it is on the waste sheets. ${todo}` : todo, done, group: 1 });
    }
    if (sl) {
      const f = k => (Number(s.c[k]) || 0) / sl, was = k => s.pc0 && s.pc0.sales ? (Number(s.pc0[k]) || 0) / s.pc0.sales : null;
      const waste = f('comp') + f('raw'), cond = f('cond'), emp = f('emp');
      if (co.waste > 0 && waste < co.waste * RECAP.waste) c.push({ at: (co.waste - waste) * sl, x: `Almost no waste was written down: ${pc(waste)} of sales. The company is at ${pc(co.waste)}.`, todo: 'Waste that is not written down shows up as missing product instead. Write it down on every shift.', done: 'every shift has a waste entry' });
      if (was('cond') != null && cond - was('cond') >= RECAP.condiments) c.push({ at: (cond - was('cond')) * sl, x: `Condiments went from ${pc(was('cond'))} of sales in ${before} to ${pc(cond)}.`, todo: 'Watch sauce and packet handouts on two shifts.', done: 'handouts are by request or by the standard' });
      if (emp - co.emp >= RECAP.meals) c.push({ at: (emp - co.emp) * sl, x: `Meals are ${pc(emp)} of sales. The company is at ${pc(co.emp)}.`, todo: 'Check that employee and manager meals follow the meal policy.', done: 'a week of meals has been checked' });
    }
    c.sort((a, b) => b.at - a.at);
    // Two items with the same thing to do are one line, not two lines that say the same words.
    const m = [];
    for (const a of c) { const t = a.group && m.find(b => b.group === 1 && b.todo === a.todo); if (t) { t.x += ` ${a.x}`; t.group = 2; } else m.push(a); }
    const left = s.left || [], toys = s.toys || 0;
    const names = [...new Set(left.map(u => crewName(u.descr, u.wrin)))];
    const count = left.length || toys ? { x: left.length ? `${left.length === 1 ? `${cap(names[0])} ${/s$/i.test(names[0]) ? 'were' : 'was'} not counted.` : names.length <= 3 && left.length <= 3 ? `${cap(list(names))} were not counted.` : `${left.length} items were not counted, starting with ${list(names.slice(0, 2))}.`}${toys ? ` ${toys} ${toys === 1 ? 'toy or carton' : 'toys and cartons'} too.` : ''}`
      : `${toys} ${toys === 1 ? 'toy or carton was' : 'toys and cartons were'} not counted.`, todo: `Count ${left.length + toys === 1 && !/s$/i.test(names[0] || '') ? 'it' : 'them'} now so ${nextMonth(period)} starts right.`, done: left.length + toys === 1 ? 'there is a number' : 'each one has a number' } : null;
    const items = m.slice(0, RECAP.max - (count ? 1 : 0)).map(({ x, tail, todo, done }) => ({ x: tail ? `${x} ${tail}` : x, todo, done }));
    if (count) items.push(count);
    const over = d > 0 && sl ? (s.pct - s.tgt) * sl : 0;
    return { head, good, lead: over >= 200 ? `${$(over)} over for the month.` : '', items, noHistory: !s.screen };
  };

  const sups = [...new Set([...order, ...all.map(s => s.sup)])].filter(x => x && all.some(s => s.sup === x));
  return sups.map(sup => {
    const mine = all.filter(s => s.sup === sup).sort((a, b) => order.length ? 0 : short(a.loc).localeCompare(short(b.loc)));
    const graded = mine.filter(s => s.tgt), under = graded.filter(s => Math.round((s.pct - s.tgt) * 1e4) <= 0).length, n = graded.length, first = String(sup).trim().split(/\s+/)[0];
    const intro = !n ? '' : under === n ? ` ${n === 1 ? 'Your store' : n === 2 ? 'Both of your stores' : `All ${n} of your stores`} met target. Nice work.` : under ? ` ${under} of your ${n} stores met target.` : '';
    const L = [`Hi ${first},`, '', `${month} is in.${intro} Here is where each one landed and what to check, biggest first.`, ''];
    for (const s of mine) {
      const b = storeBlock(s);
      L.push(b.head); const line = [b.lead, b.good].filter(Boolean).join(' '); if (line) L.push(line);
      if (!b.items.length) L.push(b.noHistory ? 'Past months are not loaded, so no single items are listed.' : 'Nothing out of the ordinary to check.');
      b.items.forEach((i, k) => { L.push(`${k + 1}. ${i.x.trim()} ${i.todo}`.trim()); if (i.done) L.push(`   Done when: ${i.done}.`); });
      L.push('');
    }
    L.push('Please let me know what you find.', '', 'Thank you,'); if (from) L.push(from);
    return { sup, subject: `${month} food cost recap, ${first}`, body: L.join('\n'), stores: mine.map(s => s.loc) };
  });
}

// One store short, another over, by about the same amount. With a transfer between them on file the cases probably never moved; with none on
// file they may have moved without being entered. Either way it is one question for two stores, and neither should go looking for a loss.
export function findSwaps(stores) {
  const out = new Map(), items = [];
  for (const s of stores) for (const i of (s.screen && s.screen.ask) || []) {
    const cs = caseOf(s, i);
    if (cs) items.push({ s, i, cs, cases: Math.abs(i.units) / cs, dev: i.now - (i.usual || 0) });
  }
  for (const a of items.filter(x => x.i.now < 0)) {
    for (const t of a.s.transfers || []) {   // in from b, and b is over
      if (/^o/i.test(t.dir || '') || !a.i.wrins.includes(String(t.wrin)) || a.cases < 2) continue;
      const bl = unpadLoc(String(t.counterpartyNsn || '')), b = items.find(x => x.s.loc === bl && x.i.fam === a.i.fam && x.i.now > 0), moved = Math.abs(Number(t.units) || 0) / a.cs;
      if (!b || moved < 2 || Math.abs(b.cases - moved) > Math.max(1.5, moved * 0.25) || a.cases < moved * 0.6) continue;
      const d = String(t.dt || '').slice(5, 10).split('-').map(Number), when = d[0] ? ` on ${MONTHS[d[0] - 1]} ${d[1]}` : '', n = casesText(t.units, a.cs), done = 'both stores agree on how many cases moved';
      out.set(`${a.s.loc}|${a.i.fam}`, { todo: `A transfer in from ${short(bl)}${when} was ${n}, and ${short(bl)} is over by ${casesText(b.i.units, b.cs)}. It looks like those cases never moved, or not all of them did. Ask who received it.`, done });
      out.set(`${bl}|${a.i.fam}`, { todo: `A transfer out to ${short(a.s.loc)}${when} was ${n}, and ${short(a.s.loc)} is short by ${casesText(a.i.units, a.cs)}. It looks like those cases never left, or not all of them did. Ask who sent it.`, done });
    }
  }
  const linked = (a, b) => (a.s.transfers || []).some(t => family(t.wrin) === a.i.fam && unpadLoc(String(t.counterpartyNsn || '')) === b.s.loc);
  for (const a of items.filter(x => x.i.now < 0 && x.cases >= RECAP.swapCases && !out.has(`${x.s.loc}|${x.i.fam}`))) {
    const near = items.filter(b => b.i.fam === a.i.fam && b.i.now > 0 && b.s.state === a.s.state && !out.has(`${b.s.loc}|${b.i.fam}`)
      && Math.abs(b.cases - a.cases) <= RECAP.swap * a.cases && Math.abs(-b.dev - a.dev) <= 0.4 * Math.abs(a.dev) && Math.abs(a.dev) >= Math.abs(a.i.now) / 2 && Math.abs(b.dev) >= Math.abs(b.i.now) / 2 && !linked(a, b));
    if (near.length !== 1) continue;   // two possible neighbors is a coincidence, not a lead
    const b = near[0], done = 'the transfer is entered, or we know there was not one';
    out.set(`${a.s.loc}|${a.i.fam}`, { todo: `${short(b.s.loc)} is over by ${casesText(b.i.units, b.cs)} and no transfer between you is on file. Did some go to ${short(b.s.loc)}?`, done });
    out.set(`${b.s.loc}|${b.i.fam}`, { todo: `${short(a.s.loc)} is short by ${casesText(a.i.units, a.cs)} and no transfer between you is on file. Did some come from ${short(a.s.loc)}?`, done });
  }
  return out;
}

// A short mark for a draft, so an edited note can say the numbers have moved since.
export function draftMark(text) { let n = 5381; for (const ch of String(text)) n = ((n * 33) ^ ch.charCodeAt(0)) >>> 0; return n.toString(36); }
