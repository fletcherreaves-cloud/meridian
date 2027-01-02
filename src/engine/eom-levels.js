// @ts-nocheck
// ── One food cost report, four depths (owner, 2026-12-31: "make different levels of this report ... It may solve my concerns with overwhelming
// some people", then "we do already have a draft email that is highly abbreviated ... figure out how to make all of this play nicely with each other") ──
//   1 Glance      one line on where the store stands
//   2 Start here  three things at most, each once. This IS the store message, the shared link's summary and the GM's own screen.
//   3 Patterns    what runs short every month: coaching, not recounts (supervisor)
//   4 Everything  formatDiagnosisReport's full report, unchanged
// All four read the same runDiagnosis() result and the same FOB numbers, so they cannot disagree. Pure: no React, no fetch.
//
// How an item is sorted (measured on all 27 stores, Sep-Dec 2026):
//   every month  same direction in each of the last 3 months by $50 or more, and this month no more than 1.5x the largest of them
//   came back    last month was off by about as much the other way: last month's count was wrong and this month corrects it
//   new          $100 or more past the worst of the item's last 3 months
// An item whose number changed in the last 3 months is read together with its old number (same first five digits). Without that, ice cream
// mix (-045 became -072 in November) looks new at 20 stores when it has run short every month, and apple slices looks short at most of them.
import { normClass } from './eom-inventory.js';
import { FOUNTAIN_ROLLUP_RE } from './eom-diagnosis.js';
import { STORE_NAMES, unpadLoc } from '../constants.js';
import { businessDate } from '../utils/date.js';

export const START_MAX = 3;
const EVERY_MONTH_MIN = 50, EVERY_MONTH_GROWTH = 1.5, NEW_MIN = 100;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = p => MONTHS[Number(String(p).slice(5, 7)) - 1] || p;
const $ = n => '$' + Math.abs(Math.round(n || 0)).toLocaleString();
const signed = n => (Math.round(n || 0) < 0 ? '-' : '') + $(n);
const pc = n => (n * 100).toFixed(2) + '%';
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const list = a => a.length < 2 ? (a[0] || '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;

// ── What the crew calls it. First match wins; anything not listed is tidied from the vendor description. ──
const CREW = [
  [/4:1 .*BEEF/i, 'quarter patties'], [/^100% PURE BEEF/i, 'regular beef patties'], [/BEEF STEAK PATTY/i, 'steak patties'],
  [/CHICKEN MCNUGGETS/i, 'McNuggets'], [/^FRIES\//i, 'fries'], [/HASH BROWN/i, 'hash browns'], [/FISH FILET/i, 'fish filets'],
  [/MCCRISPY CHICKEN STRIPS/i, 'McCrispy strips'], [/MCCRISPY FILET/i, 'McCrispy filets'], [/BREADED CHICKEN BREAST STRIP/i, 'breaded chicken strips'],
  [/CHICKEN\/MCCKN/i, 'McChicken patties'], [/HOT N SPICY/i, 'Hot n Spicy patties'], [/CANADIAN BACON/i, 'Canadian bacon'], [/^BACON/i, 'bacon'],
  [/SAUSAGE PATTY/i, 'sausage patties'], [/SAUSAGE GRAVY/i, 'sausage gravy'], [/BURRITO M/i, 'burrito mix'], [/FOLDED EGG/i, 'folded eggs'],
  [/LIQUID EGG/i, 'liquid egg'], [/LARGE EGGS/i, 'shell eggs'], [/ICM|ICE CREAM MIX/i, 'ice cream mix'], [/MCDONALD.*SHAKE|SHAKE SYRUP|SHK SYR/i, 'shake syrup'],
  [/FRAPPE BASE\/CARAMEL/i, 'caramel frappe base'], [/FRAPPE BASE\/MOCHA/i, 'mocha frappe base'], [/COLD FOAM/i, 'cold foam'],
  [/SMOOTHIE BASE\/STRAW/i, 'strawberry banana smoothie base'], [/SMOOTHIE BASE\/MANGO/i, 'mango pineapple smoothie base'],
  [/SWEETENER FOR BREWED TEA/i, 'tea sweetener'], [/TEA\/ICED/i, 'iced tea packs'], [/ICE COFFEE/i, 'iced coffee packs'], [/COFFEE\/ESPRESSO/i, 'espresso beans'],
  [/COFFEE\/DECAF/i, 'decaf coffee packs'], [/COFFEE\/PREM/i, 'coffee packs'], [/WHIPPED TOPPING/i, 'whipped topping'], [/MILK\/WHITE|WHOLE MILK/i, 'whole milk'],
  [/APPLE SLICES/i, 'apple slices'], [/JUICE\/ORANGE|OJ ?100/i, 'orange juice'], [/LEMONADE/i, 'lemonade'], [/CHOCOLATE CHIP/i, 'chocolate chip cookies'],
  [/PIZZA SHAKER/i, 'cheesy pizza seasoning'], [/CHEESE\/AMERICAN/i, 'American cheese'], [/CHEDDAR JACK/i, 'shredded cheese'],
  [/SHREDDED LETTUCE/i, 'shredded lettuce'], [/SLIVERED ONIONS/i, 'slivered onions'], [/ONIONS DEHYDRATED/i, 'dried onions'], [/SLICED TOMATO/i, 'sliced tomatoes'],
  [/KETCHUP\/BULK/i, 'bulk ketchup'], [/MUSTARD\/BULK/i, 'bulk mustard'], [/MAYONNAISE/i, 'mayonnaise'], [/PICKLE/i, 'pickles'],
  [/HOT FUDGE/i, 'hot fudge'], [/DRIZZLE\/CARAMEL/i, 'caramel drizzle'], [/CHOC DRIZ/i, 'chocolate drizzle'], [/SYRUP\/CARAMEL/i, 'caramel syrup'],
  [/M\/M MINI/i, "M&M's topping"], [/OREO/i, 'Oreo topping'], [/DRAGONFRUIT/i, 'dried dragonfruit'], [/FREEZE DRIED STRAW/i, 'dried strawberries'],
  [/MCGRIDDLE/i, 'McGriddles cakes'], [/^BISCUIT/i, 'biscuits'], [/RED BULL ZERO/i, 'Red Bull Zero'], [/RED BULL/i, 'Red Bull'],
  [/BUN\/REG/i, 'regular buns'], [/QUARTER BUN/i, 'quarter buns'], [/POTATO ROLL/i, 'potato rolls'], [/PIE\/BAKED\/HOLIDAY/i, 'holiday pies'], [/APPLE PIE/i, 'apple pies'],
  [/SUNDAE/i, 'sundae lids'], [/MCFLURRY CUP/i, 'McFlurry cups'], [/10 ?PC CRTN/i, '10-piece nugget cartons'], [/SNACK ?WRAP/i, 'snack wrap papers'], [/SHAKER BAG/i, 'shaker bags'],
  [/BUNDLE BOX/i, 'bundle boxes'], [/^S FNTN/i, 'small fountain cups'], [/^M FNTN/i, 'medium fountain cups'], [/^L FNTN/i, 'large fountain cups'], [/HOT ?CUP/i, 'hot cups'], [/CLEAR CUP|CLRCP/i, 'clear cups'], [/CUP POLYPROPYLENE/i, 'plastic cups'],
  [/VEGETABLE OIL|FRYING OIL/i, 'fryer oil'], [/COOKIE TOTE/i, 'cookie totes'],
  [/COKE\/BULK/i, 'bulk Coke'], [/COKE\/DIET/i, 'Diet Coke'], [/DR ?PEPPER\/DIET/i, 'Diet Dr Pepper'], [/DR ?PEPPER/i, 'Dr Pepper'], [/SPRITE/i, 'Sprite'],
  [/HI ?C/i, 'Hi-C'], [/FANTA/i, 'Fanta'], [/POWERADE/i, 'Powerade'],
];
export function crewName(descr, wrin) {
  const d = String(descr || '').trim();
  for (const [re, n] of CREW) if (re.test(d)) return n;
  const t = d.replace(/\((obsolete|deactivated|new)[^)]*\)?/ig, '').replace(/\b\d[\w./]*\s?(oz|ct|ml|gal?|lb|in|inch|z)\b/ig, '').replace(/[/_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t ? (t === t.toUpperCase() ? t.toLowerCase() : t) : `item ${wrin || ''}`.trim();
}
const isRetired = d => /\((obsolete|deactivated)/i.test(String(d || ''));
const isDrink = d => FOUNTAIN_ROLLUP_RE.test(String(d || ''));
export const family = w => String(w || '').slice(0, 5);

// "4 and a half cases", "14 cases", "about 30 pieces". Under half a case reads better in dollars alone, so it returns ''.
export function casesText(units, caseSz) {
  const c = Math.abs(Number(units) || 0) / (Number(caseSz) || 0);
  if (!isFinite(c) || c < 0.4) return '';
  const r = Math.round(c * 2) / 2, whole = Math.floor(r);
  if (r === 0.5) return 'half a case';
  return r !== whole ? `${whole} and a half cases` : plural(whole, 'case');
}

const WHERE = {
  frozen: 'the walk-in freezer and the small freezer at the station', cold: 'the walk-in cooler and the reach-in at the station',
  dry: 'the stock room and the opened box at the station', cups: 'the stock room, the back-up shelf and the open sleeves up front',
};
const whereFor = (name, cls) => cls !== 'food' ? WHERE.cups
  : /patties|McNuggets|fries|hash|strips|filets|sausage pat|cookies|pies|biscuits|McGriddles|burrito|folded/i.test(name) ? WHERE.frozen
    : /bacon|egg|mix|milk|cheese|lettuce|onion|tomato|whipped|juice|smoothie|foam|apple slices|frappe/i.test(name) && !/dried/i.test(name) ? WHERE.cold : WHERE.dry;

/** The store's Food/Condiment/Paper items sorted into kinds. history = {rows, periods} (any order; only the 3 months before `period` are read) or null. */
export function sortItems(variance, { period, history = null } = {}) {
  const prior = history ? [...new Set((history.periods || []).filter(p => p < period))].sort().slice(-3) : [];
  const by = {}, fam = {};
  for (const r of (history && history.rows) || []) {
    if (!prior.includes(r.period)) continue;
    const d = Number(r.dolDiff) || 0;
    (by[r.wrin] || (by[r.wrin] = {}))[r.period] = d;
    const f = fam[family(r.wrin)] || (fam[family(r.wrin)] = {}); f[r.period] = (f[r.period] || 0) + d;
  }
  const seen = new Map();
  for (const v of variance || []) {
    const o = seen.get(String(v.wrin)); if (!o || Math.abs(v.dolDiff || 0) > Math.abs(o.dolDiff || 0)) seen.set(String(v.wrin), v);
  }
  const groups = {};
  for (const v of seen.values()) (groups[family(v.wrin)] || (groups[family(v.wrin)] = [])).push(v);
  const items = [], pairs = [];
  const put = (rows, past) => {
    const big = [...rows].sort((a, b) => Math.abs(b.dolDiff || 0) - Math.abs(a.dolDiff || 0))[0];
    const now = rows.reduce((t, v) => t + (Number(v.dolDiff) || 0), 0), s = Math.sign(now), a = Math.abs(now);
    const last = past[past.length - 1] || 0, worst = Math.max(0, ...past.map(d => d * s));
    const everyMonth = past.length === 3 && a >= EVERY_MONTH_MIN && past.every(d => Math.sign(d) === s && Math.abs(d) >= EVERY_MONTH_MIN) && a <= EVERY_MONTH_GROWTH * worst;
    const cameBack = past.length === 3 && a >= NEW_MIN && Math.sign(last) === -s && Math.abs(last) >= a / 2 && Math.abs(last) <= a * 2;
    const beyond = a - worst;
    const kind = isDrink(big.descr) ? 'drink' : everyMonth ? 'every-month' : cameBack ? 'came-back' : (a >= NEW_MIN && beyond >= NEW_MIN) ? (rows.every(v => isRetired(v.descr)) ? 'retired' : 'new') : 'small';
    const waste = rows.reduce((t, v) => t + (Number(v.rawWaste) || 0) + (Number(v.compWaste) || 0), 0);
    items.push({ wrin: big.wrin, wrins: rows.map(v => String(v.wrin)), descr: big.descr, name: crewName(big.descr, big.wrin), cls: normClass(big.cls), now, units: rows.reduce((t, v) => t + (Number(v.variance) || 0), 0), past, beyond, kind, noWaste: waste < 0.01, row: big });
  };
  for (const g of Object.values(groups)) {
    const moved = prior.length === 3 && g.some(v => prior.some(p => !(by[v.wrin] && p in by[v.wrin])));
    const f = fam[family(g[0].wrin)];
    if (moved && !isDrink(g[0].descr) && (g.length > 1 || f)) {
      put(g, prior.map(p => (f && f[p]) || 0));
      const over = g.filter(v => v.dolDiff > 0).reduce((t, v) => t + v.dolDiff, 0), short = g.filter(v => v.dolDiff < 0).reduce((t, v) => t + v.dolDiff, 0);
      if (over >= EVERY_MONTH_MIN && short <= -EVERY_MONTH_MIN) pairs.push({ name: items[items.length - 1].name, cls: normClass(g[0].cls), over, short, net: over + short });
    } else for (const v of g) put([v], prior.map(p => (by[v.wrin] && by[v.wrin][p]) || 0));
  }
  return { items, pairs, prior, hasHistory: !!history && prior.length === 3 };
}

const COMP = { comp: 'completed waste', raw: 'raw waste', cond: 'condiments', emp: 'employee meals', statv: 'product that does not match the count', unex: 'unexplained' };

// What is still waiting on a count: food and condiments with no month-end count, paper never counted, and toys and cartons never counted.
export function openItems(incomplete) {
  const unc = (incomplete && incomplete.uncounted) || [];
  const isFC = c => { const n = normClass(c); return n === 'food' || n === 'condiment'; }, isPaper = c => normClass(c) === 'paper';
  const byValue = (a, b) => (b.valueAtRisk || 0) - (a.valueAtRisk || 0);
  return { left: unc.filter(u => (isFC(u.cls) && (u.state === 'never' || u.state === 'early')) || (isPaper(u.cls) && u.state === 'never')).sort((a, b) => (isFC(b.cls) - isFC(a.cls)) || byValue(a, b)),
    toys: unc.filter(u => u.state === 'never' && !isFC(u.cls) && !isPaper(u.cls)) };
}

/**
 * @param result runDiagnosis() output
 * @param opts   diagOptsFor() output plus { caseSz: {wrin: units per case}, history, transfers, selfServeTower, asOf }
 */
export function buildEomLevels(result, { fob = null, incomplete = null, caseSz = {}, history = null, transfers = [], selfServeTower = false, asOf = new Date(), link = '' } = {}) {
  const period = result.period, month = monthName(period), store = result.storeName || result.store;
  const S = sortItems(result.variance, { period, history });
  const [y, m] = String(period).split('-').map(Number), last = `${period}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`, today = businessDate(asOf);
  const when = today === last ? 'before you close tonight' : today < last ? 'before month-end' : 'as soon as you can';

  // Where it stands.
  const { left, toys } = openItems(incomplete);
  const counted = !left.length, nearly = left.length <= 5;   // five or fewer left barely moves the month
  // Below three quarters counted the differences are mostly items nobody has reached yet, so no single item is called out.
  const total = (result.variance || []).length || 1, tooEarly = left.length / total > 0.25;
  let headline = '', tone = 'info', gap = null;
  if (fob && fob.pct != null && fob.tgt) {
    const sales = fob.dollars != null && fob.pct ? fob.dollars / fob.pct : null;
    gap = fob.pct - fob.tgt;
    const amt = sales ? Math.abs(gap) * sales : null, nums = `Food Over Base is ${pc(fob.pct)} against a ${pc(fob.tgt)} target`;
    const hit = Math.round(gap * 1e4) <= 0;
    tone = hit ? 'good' : 'warn';
    headline = !nearly ? `The count isn't finished yet. ${nums} so far, and it will move as items are counted.`
      : Math.round(gap * 1e4) === 0 ? `You are right on your target. ${nums}.`
        : hit ? `You beat your target. ${nums}${amt ? `, about ${$(amt)} better` : ''}.`
          : `You are ${(gap * 100).toFixed(2)} points over your target. ${nums}${amt ? `, about ${$(amt)}` : ''}.`;
    if (!nearly) tone = 'info';
  } else headline = nearly ? 'The count is in. Food Over Base is not ready for this month yet.' : "The count isn't finished yet.";
  const over = gap > 0 && nearly ? ((fob && fob.components) || []).filter(c => c.deltaPp != null && c.deltaPp > 0.005 && c.key !== 'unex').sort((a, b) => b.deltaPp - a.deltaPp)[0] : null;
  const wayBack = over ? `The biggest piece is ${COMP[over.key] || over.label}: ${over.deltaPp.toFixed(2)} points over its own target.` : '';

  // One true good thing, or nothing.
  let good = '';
  if (counted && S.hasHistory) {
    const better = S.items.filter(i => i.cls === 'food' && i.kind !== 'drink' && i.kind !== 'retired' && i.past[2] <= -NEW_MIN && i.now < 0 && i.now - i.past[2] >= 50 && Math.abs(i.now) <= 0.8 * Math.abs(i.past[2])).sort((a, b) => (b.now - b.past[2]) - (a.now - a.past[2]))[0];
    if (better) good = `${cap(better.name)} came in ${$(better.now - better.past[2])} closer than in ${monthName(S.prior[2])}.`;
  }
  if (!good && counted) good = 'Every food, condiment and paper item was counted.';

  // Start here: an unfinished count first, then the food items a recount can still change (food only, as in the store message since 2026-09-28).
  const actions = [];
  if (left.length) {
    actions.push({ kind: 'count', title: `Count the ${left.length === 1 ? 'last item' : `${left.length} items`} still open`,
      what: `Start with ${list(left.slice(0, 3).map(u => crewName(u.descr, u.wrin)))}.`, where: '', done: 'every item shows a new count', wrins: left.map(u => u.wrin) });
  }
  const open = new Set(left.map(u => String(u.wrin)));
  const recount = tooEarly ? [] : S.items.filter(i => i.cls === 'food' && i.kind === 'new' && !i.wrins.some(w => open.has(w))).sort((a, b) => b.beyond - a.beyond);
  const impossible = new Set((result.findings || []).filter(f => (f.checkId === 'negative-onhand' || f.checkId === 'negative-usage') && f.data && f.data.wrin).map(f => String(f.data.wrin)));
  for (const i of recount.slice(0, START_MAX - actions.length)) {
    const cs = casesText(i.units, caseSz[String(i.wrin)]), short = i.now < 0;
    const size = `${cs ? `${cs} ` : ''}${short ? 'less' : 'more'} ${short ? 'than expected' : 'on hand than expected'} (${$(i.now)})`;
    const t0 = transfers.filter(x => i.wrins.includes(String(x.wrin)) && /^o/i.test(x.dir || '') !== short && Math.abs(Number(x.units) || 0) >= Math.max(0.5 * Math.abs(i.units), Number(caseSz[String(i.wrin)]) || 1)).sort((a, b) => Math.abs(b.units) - Math.abs(a.units))[0];
    const look = [`Look in ${whereFor(i.name, i.cls)}.`];
    if (t0) {
      const dt = String(t0.dt || '').slice(5, 10).split('-').map(Number), other = STORE_NAMES[unpadLoc(String(t0.counterpartyNsn || ''))] || 'another store';
      look.push(`A transfer ${short ? 'in from' : 'out to'} ${other}${dt[0] ? ` on ${MONTHS[dt[0] - 1]} ${dt[1]}` : ''} was ${casesText(t0.units, caseSz[String(i.wrin)]) || $(t0.lineAmt)}. Check that it really moved.`);
    }
    if (short && i.noWaste) look.push('No waste was written down. Was any thrown out?');
    const last0 = S.hasHistory ? (i.past.every(p => Math.abs(p) < 1) ? 'This is the first month it shows up.' : `In ${monthName(S.prior[2])} it was ${$(i.past[2])} ${i.past[2] < 0 ? 'short' : 'over'}.`) : '';
    actions.push({ kind: 'recount', wrin: i.wrin, now: i.now, title: `${cap(i.name)}: ${size}`, what: i.wrins.some(w => impossible.has(w)) ? 'The count looks too high. Please recount.' : `Recount ${i.name}. ${last0}`.trim(),
      where: look.join(' '), done: 'the new count is entered, or the reason is written down' });
  }
  const onList = new Set(actions.filter(a => a.wrin).map(a => String(a.wrin)));

  // Not for tonight, so a store does not chase them.
  const every = S.items.filter(i => i.kind === 'every-month' && i.cls !== 'paper').sort((a, b) => Math.abs(b.now) - Math.abs(a.now));
  const everyShort = every.filter(i => i.now < 0), everyOver = every.filter(i => i.now > 0);
  const skip = [];
  if (!tooEarly && everyShort.length) skip.push(`${cap(list([...new Set(everyShort.map(i => i.name))].slice(0, 3)))} run short every month. That is a habit to work on together, not a recount.`);
  if (!tooEarly) for (const p of S.pairs.filter(p => p.cls === 'food' && Math.abs(p.net) < NEW_MIN).slice(0, 1)) skip.push(`${cap(p.name)}: one item number reads short and the other reads over. It is the same product, and together it is ${$(p.net)} ${p.net < 0 ? 'short' : 'over'}.`);

  // ── Text ──
  const glance = [`# ${store} · ${month} food cost`, '', `**${headline}**`, ...(wayBack ? ['', wayBack] : []), '',
    left.length ? `${plural(left.length, 'item')} still to count.` : actions.length ? `${plural(actions.length, 'thing')} to check ${when}.` : 'Nothing to recount.'].join('\n');

  const st = [`# ${store} · ${month} food cost`, '', `**${headline}**`];
  if (wayBack) st.push('', wayBack);
  if (good) st.push('', good);
  if (actions.length) {
    st.push('', `## Start here (${when})`, '');
    actions.forEach((a, n) => st.push(`**${n + 1}. ${a.title}**`, '', `- ${a.what}`, ...(a.where ? [`- ${a.where}`] : []), `- Done when ${a.done}.`, ''));
  } else st.push('', tone === 'good' ? 'Nothing to recount. Nice work.' : 'Nothing to recount. What is left is everyday habits, not the count.');
  if (tooEarly) st.push('', 'Single items are left out until the count is done, because most of the differences are items nobody has reached yet.');
  if (!S.hasHistory && recount.length) st.push('', 'Past months could not be loaded, so some of these may be items that run this way every month.');
  if (toys.length) st.push('', `Non-Product: ${plural(toys.length, 'item')} left to count.`);
  if (skip.length) st.push('', '## Nothing to do here', '', ...skip.map(s => `- ${s}`));
  if (link) st.push('', `More detail: ${link}`);
  const start = st.join('\n').replace(/\n{3,}/g, '\n\n');

  const pt = [`# ${store} · ${month} patterns to coach`, '', `**${headline}**`];
  if (!S.hasHistory) pt.push('', 'Past months are not loaded, so patterns cannot be shown yet.');
  else if (tooEarly) pt.push('', 'The count is not far enough along to compare with past months.');
  else {
    const heads = [...S.prior.map(p => monthName(p).slice(0, 3)), month.slice(0, 3)];
    const table = (rows, extra) => [`| Item | ${heads.join(' | ')} |${extra ? ` ${extra.head} |` : ''}`, `|---|${heads.map(() => '---').join('|')}|${extra ? '---|' : ''}`, ...rows.map(i => `| ${cap(i.name)} | ${[...i.past, i.now].map(signed).join(' | ')} |${extra ? ` ${extra.cell(i)} |` : ''}`)];
    const talk = i => { const r = i.row, yld = Number(r.yield) > 0 && r.yieldLo != null && Number(r.yield) < Number(r.yieldLo); return yld ? 'Portion size' : i.noWaste ? 'Writing down waste' : 'Portions and waste'; };
    if (everyShort.length) pt.push('', '## Short every month', '', 'Coach these. A recount will not fix them.', '', ...table(everyShort.slice(0, 8), { head: 'Start with', cell: talk }), ...(everyShort.length > 8 ? ['', `${plural(everyShort.length - 8, 'smaller item')} more in the full report.`] : []));
    const fresh = S.items.filter(i => i.kind === 'new').sort((a, b) => b.beyond - a.beyond);
    if (fresh.length) pt.push('', '## New or growing this month', '', ...table(fresh.slice(0, 8), { head: 'Who has it', cell: i => onList.has(String(i.wrin)) ? 'On the store list' : 'You' }), ...(fresh.length > 8 ? ['', `${plural(fresh.length - 8, 'smaller item')} more in the full report.`] : []));
    const back = S.items.filter(i => i.kind === 'came-back').sort((a, b) => Math.abs(b.now) - Math.abs(a.now));
    if (back.length) pt.push('', `## ${monthName(S.prior[2])}'s count coming back`, '', `These were off the other way last month by about the same amount, so ${monthName(S.prior[2])}'s count was probably the wrong one.`, '', ...back.slice(0, 5).map(i => `- ${cap(i.name)}: ${$(i.past[2])} ${i.past[2] < 0 ? 'short' : 'over'} in ${monthName(S.prior[2])}, ${$(i.now)} ${i.now < 0 ? 'short' : 'over'} now.`));
    if (everyOver.length) pt.push('', '## Over every month', '', `${cap(list(everyOver.slice(0, 5).map(i => i.name)))}. The same item over every month usually means the recipe or case setup is off, not that there is extra product.`);
    const drinks = S.items.filter(i => i.kind === 'drink'), net = drinks.reduce((s, i) => s + i.now, 0);
    if (Math.abs(net) >= EVERY_MONTH_MIN) {
      const was = S.prior.map((p, n) => drinks.reduce((s, i) => s + i.past[n], 0));
      pt.push('', '## Soft drinks', '', `All flavors together are ${$(net)} ${net < 0 ? 'short' : 'over'} (${S.prior.map((p, n) => `${monthName(p).slice(0, 3)} ${signed(was[n])}`).join(', ')}). ${selfServeTower && net < 0 ? 'Some of this is normal with a self-serve lobby.' : 'Read them as one number. One flavor short and another over is usually a swapped box.'}`);
    }
    if (S.pairs.length) pt.push('', '## Old and new item numbers', '', 'Same product under two numbers. Read them together.', '', ...Object.values(S.pairs.reduce((o, p) => { const q = o[p.name] || (o[p.name] = { ...p, over: 0, short: 0, net: 0 }); q.over += p.over; q.short += p.short; q.net += p.net; return o; }, {})).sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 5).map(p => `- ${cap(p.name)}: ${$(p.short)} short on one number, ${$(p.over)} over on the other. Together ${$(p.net)} ${p.net < 0 ? 'short' : 'over'}.`));
    const retired = S.items.filter(i => i.kind === 'retired' && Math.abs(i.now) >= EVERY_MONTH_MIN);
    if (retired.length) pt.push('', '## Retired items', '', `${cap(list(retired.slice(0, 4).map(i => `${i.name} (${$(i.now)} ${i.now < 0 ? 'short' : 'over'})`)))}. Clear what is left once it has been checked by hand.`);
  }
  const patterns = pt.join('\n');

  return { store, month, headline, tone, tooEarly, wayBack, good, actions, toysLeft: toys.length, itemsLeft: left.length, skip, hasHistory: S.hasHistory, when, glance, start, patterns, items: S.items, pairs: S.pairs };
}

// A shared link opens with no login, so it cannot read past months itself. It carries this small copy: each item's last three months (null = no row).
export function packHistory(history, period) {
  const periods = [...new Set(((history && history.periods) || []).filter(p => p < period))].sort().slice(-3), m = {};
  for (const r of (history && history.rows) || []) { const n = periods.indexOf(r.period); if (n >= 0) (m[r.wrin] || (m[r.wrin] = periods.map(() => null)))[n] = Math.round(Number(r.dolDiff) || 0); }
  return { periods, m };
}
export const unpackHistory = p => p && p.periods ? { periods: p.periods, rows: Object.entries(p.m || {}).flatMap(([wrin, a]) => a.map((d, n) => d == null ? null : { wrin, period: p.periods[n], dolDiff: d }).filter(Boolean)) } : null;

// Email text: the same words with no markdown marks.
export const plainText = md => String(md || '').replace(/^#{1,3}\s+/gm, '').replace(/\*\*/g, '').replace(/^- /gm, '  \u2022 ').replace(/^\|[-:| ]+\|\n/gm, '').replace(/^\|\s*(.*?)\s*\|$/gm, (_, r) => r.replace(/\s*\|\s*/g, '   '));

// Which depth a person's view opens at: the store at the top, supervisors on patterns, above that the whole report.
export const LEVELS = [{ id: 'glance', label: 'Glance' }, { id: 'start', label: 'Start here' }, { id: 'patterns', label: 'Patterns' }, { id: 'everything', label: 'Everything' }];
export const levelForAltitude = a => a === 'store' ? 'glance' : a === 'patch' ? 'patterns' : 'everything';
