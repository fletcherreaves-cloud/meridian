// @ts-nocheck
// The Speed report: one view for every report, tried on speed first (RISE, owner go 2027-01-02). Opens from the front page, on his
// login only, behind its own switch. It reads and never saves. Today's speed screens are untouched, and nothing here is a part that
// Time Off loads. Numbers: src/engine/speed-report.js.
import * as React from 'react';
import { LocationSelector } from '../components/PanelControls.js';
import { INV_ORG_COORDS, STORE_NAMES, supervisorOf, unpadLoc } from '../constants.js';
import { businessDate, dKey } from '../utils/date.js';
import { MIN_OVER, RUSHES } from '../engine/speed-pick.js';
import { DAY_NAMES, IDS, SAME, SWING, buildReport, byDay, compare, evaluate, people, slowPart, square, stance, trend } from '../engine/speed-report.js';
import { loadSpeedReport, loadStoreDays } from '../lib/speed-report-data.js';
import { GOOD, INK, MOVE, btn, link, list, name, shortDay, sub, useWide } from './front-page.js';
import { PARTS } from './speed-pick-block.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const FIRST = 10;
const mix = (c, n, on = 'var(--surf)') => `color-mix(in srgb, ${c} ${n}%, ${on})`;
const sign = n => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : '0');
const low = r => RUSHES[r].name.toLowerCase();
const pct = v => `${Math.round(v * 100)}%`;
const ppl = v => { const n = Math.round(Math.abs(v)); return n === 1 ? '1 person' : `${n} people`; };
const small = { fontSize: 14, lineHeight: 1.45, color: 'var(--text2)' };
const H3 = t => h('h3', { style: { margin: '24px 0 4px', fontSize: 16, fontWeight: 800, color: 'var(--text)' } }, t);
const Step = ({ k, t, ink }) => div({ style: { display: 'flex', alignItems: 'center', gap: 9, fontSize: 15, fontWeight: 700, marginBottom: 8 } },
  span({ 'aria-hidden': true, style: { display: 'grid', placeItems: 'center', width: 28, height: 28, borderRadius: 8, background: ink ? INK : 'var(--text)', color: ink ? '#fff' : 'var(--bg)', fontSize: 16, fontWeight: 800 } }, k), t);

// One scale for the map: green at or under target, then stronger as it gets further over. Works the same in light and dark.
const shade = over => (over == null ? { background: 'var(--surf2)', color: 'var(--text2)' } : over < 5 ? { background: mix('var(--good)', 26), color: 'var(--text)' }
  : over < MIN_OVER ? { background: mix('var(--text)', 10), color: 'var(--text)' } : over < 30 ? { background: mix('var(--text)', 26), color: 'var(--text)' }
    : over < 60 ? { background: mix('var(--text)', 66), color: 'var(--bg)' } : { background: 'var(--text)', color: 'var(--bg)' });

// The three ways to read the map. Own trend marks a square, in color and in a word, only past the limit measured for that rush.
// Last year has no such limit, so it is plain seconds in one color.
const VIEWS = [['target', 'Against target'], ['own', 'Own trend'], ['lastYear', 'Last year']];
const VIEW_TITLE = { target: 'Seconds over target', own: 'Change in seconds', lastYear: 'Change in seconds' }; // short, so the switch stays put under the thumb on a phone
const PLAIN = { background: mix('var(--text)', 10), color: 'var(--text)' };
const viewWords = (view, weeks) => (view === 'own' ? `The weeks of ${weeks} against each store\u2019s own four normal weeks before them. + is slower, \u2212 is faster. A square with the word slower or faster moved more than usual, which can still be chance.`
  : view === 'lastYear' ? `The weeks of ${weeks} against the same weeks a year earlier. + is slower, \u2212 is faster. Just the seconds: nobody has measured how much a year normally moves, so no square is marked good or bad.`
    : `Green is at target. The stronger the square, the further over. Tap one for the reason. Weeks of ${weeks}.`);
export function cell(r, k, view, lost) {
  const v = square(r, k, view);
  if (view === 'target') return { text: v == null ? '\u2013' : sign(v), say: v == null ? 'no number yet' : v > 0 ? `${v} seconds over target` : v < 0 ? `${-v} seconds under target` : 'at target', style: shade(v) };
  if (v == null) return r.rushes[k] && !lost ? { text: 'Too new', say: 'too new, no earlier weeks to compare with', style: { ...shade(null), fontSize: 14 } } : { text: '\u2013', say: 'no number yet', style: shade(null) };
  const than = view === 'own' ? 'its own normal weeks before' : 'the same weeks last year', moved = view === 'own' && Math.abs(v) >= SWING[k], word = v > 0 ? 'slower' : 'faster';
  return { text: sign(v), word: moved ? word : null, say: `${v ? `${Math.abs(v)} seconds ${word} than` : 'the same as'} ${than}${moved ? ', more than usual' : ''}`,
    style: !moved ? PLAIN : v < 0 ? shade(0) : shade(30) };
}
const Switch = ({ label, options, value, onChange }) => div({ role: 'group', 'aria-label': label, style: { display: 'grid', gridTemplateColumns: `repeat(${options.length},1fr)`, gap: 4, background: 'var(--surf2)', borderRadius: 12, padding: 4, margin: '8px 0 10px' } }, options.map(([k, n]) => h('button', { key: k, type: 'button', 'aria-pressed': value === k, onClick: () => onChange(k), style: { minHeight: 44, border: 0, borderRadius: 9, padding: 2, fontFamily: 'inherit', fontSize: 13.5, lineHeight: 1.15, cursor: 'pointer', fontWeight: value === k ? 700 : 500, background: value === k ? 'var(--text)' : 'transparent', color: value === k ? 'var(--bg)' : 'var(--text)' } }, n)));

function Bars({ items, target, labels = 13 }) {
  const top = Math.max(target || 0, ...items.flatMap(x => [x.v || 0, x.mark || 0])) * 1.04;
  return div({ role: 'img', 'aria-label': items.map(x => `${x.label}: ${x.v == null ? 'no number' : Math.round(x.v)}`).join(', '), style: { display: 'flex', alignItems: 'flex-end', gap: items.length > 8 ? 3 : 7, height: 128, position: 'relative', margin: '30px 0 8px' } },
    items.map(x => div({ key: x.label, style: { flex: 1, minWidth: 0, height: `${(x.v || 0) / top * 100}%`, background: x.hot ? MOVE : x.dim ? mix('var(--text)', 18) : mix('var(--text)', 42), borderRadius: '5px 5px 0 0', position: 'relative' } },
      x.v != null && div({ style: { position: 'absolute', top: -21, left: -6, right: -6, textAlign: 'center', fontSize: labels, fontWeight: 700, letterSpacing: '-.03em', color: 'var(--text)', zIndex: 2 } }, span({ style: { background: 'var(--surf)', borderRadius: 4, padding: '0 2px' } }, Math.round(x.v))),
      x.mark != null && x.v != null && div({ style: { position: 'absolute', left: -1, right: -1, bottom: `${x.mark / x.v * 100}%`, borderTop: '3px solid var(--text)', zIndex: 2 } }))),
    target && div({ style: { position: 'absolute', left: 0, right: 0, bottom: `${target / top * 100}%`, borderTop: `3px solid ${GOOD}`, zIndex: 1 } }));
}
const Under = ({ items, gap }) => div({ 'aria-hidden': true, style: { display: 'flex', gap, marginBottom: 8 } }, items.map((x, i) => div({ key: i, style: { flex: 1, minWidth: 0, textAlign: 'center', fontSize: 13, lineHeight: 1.25, color: 'var(--text2)' } }, x)));
const Line = ({ label, v, max, mine }) => div({ style: { display: 'grid', gridTemplateColumns: 'minmax(0,8.6em) minmax(0,1fr) 3.6em', gap: 10, alignItems: 'center', fontSize: 14.5, margin: '8px 0', color: 'var(--text)' } },
  span({ style: { fontWeight: mine ? 700 : 400, lineHeight: 1.2 } }, label),
  div({ style: { height: 20, position: 'relative', background: `linear-gradient(var(--text3),var(--text3)) center/1px 100% no-repeat` } }, div({ style: { position: 'absolute', top: 0, bottom: 0, [v < 0 ? 'right' : 'left']: '50%', width: `${Math.min(50, Math.abs(v) / max * 50)}%`, background: v <= 0 ? GOOD : mix('var(--text)', mine ? 72 : 34), borderRadius: 3 } })),
  h('b', { style: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, sign(Math.round(v))));

const LOST = 'The earlier weeks could not be read just now.';
const WAYS = [['own', 'Own trend'], ['lastYear', 'Last year'], ['patch', 'Its patch'], ['all', 'All stores']];
// The comparison in one line. Own trend and last year are seconds then and now; patch and all stores are seconds over target.
export function compareWords(c, way, store, rush) {
  const now = Math.round(c.now), diff = (then, when) => { const d = now - Math.round(then); return Math.abs(d) < SAME ? `About the same as ${when}: ${now} seconds now, ${Math.round(then)} then.` : `${Math.abs(d)} seconds ${d > 0 ? 'slower' : 'faster'} than ${when}: ${now} now, ${Math.round(then)} then. ${way === 'own' ? `That\u2019s ${Math.abs(d) >= SWING[rush] ? 'more than usual, but it could still be chance' : 'inside the normal swing'}.` : ''}`.trim(); };
  if (c.lost && (way === 'own' || way === 'lastYear') && c[way] == null) return LOST;
  if (way === 'own') return c.own == null ? 'Not enough history yet. Its own trend needs three normal weeks before these.' : diff(c.own, `its four normal weeks before (${shortDay(c.before[0])} to ${shortDay(c.before.at(-1))})`.replace('four', c.before.length === 4 ? 'four' : 'three'));
  if (way === 'lastYear') return c.lastYear == null ? 'Not enough history yet. This store has no last year for these weeks.' : diff(c.lastYear, 'the same weeks last year');
  const other = c[way], who = way === 'patch' ? `the other ${c.patchCount === 1 ? 'store' : `${c.patchCount} stores`} in its patch` : `the other ${c.allCount} stores`;
  if (other == null) return way === 'patch' ? 'There are no other stores in its patch to compare with.' : 'There\u2019s nothing to compare with yet.';
  const gap = c.over - Math.round(other);
  return `${store} is ${sign(c.over)} against its target. For ${who}, it\u2019s ${sign(Math.round(other))}. ${Math.abs(gap) < SAME ? 'About the same.' : gap < 0 ? `${store} is closer.` : `${store} is further off.`}`;
}

function Investigate({ rep, r, rush, extra, way, setWay }) {
  const x = r.rushes[rush], store = name(r.loc), mates = rep.rows.filter(o => supervisorOf(unpadLoc(o.loc)) && supervisorOf(unpadLoc(o.loc)) === supervisorOf(unpadLoc(r.loc))).map(o => o.loc);
  const c = compare(rep, r.loc, rush, mates);
  const title = h('h2', { style: { fontSize: 22, fontWeight: 800, lineHeight: 1.15, margin: 0, color: 'var(--text)' } }, `${store}, ${low(rush)}`);
  if (!x || !c) return div(null, h(Step, { k: 'I', t: 'Investigate' }), title, div({ style: small }, 'There are no full weeks to read here yet.'));
  const t = trend(rep, r.loc, rush), nights = extra ? byDay(extra.days, rush, r.weeks) : null, pp = extra ? people(extra.hours, rush, r.weeks) : null;
  const worst = nights && nights.some(v => v != null) ? nights.indexOf(Math.max(...nights.filter(v => v != null))) : -1;
  const g = extra ? slowPart(extra.days, rush, r.weeks) : null;
  const max = Math.max(20, Math.abs(x.over || 0), Math.abs(c.patch || 0), Math.abs(c.all || 0));
  return div({ 'data-why': unpadLoc(r.loc), 'data-rush': rush }, h(Step, { k: 'I', t: 'Investigate' }), title,
    div({ style: { fontSize: 38, fontWeight: 800, lineHeight: 1, letterSpacing: '-.03em', margin: '10px 0 6px', color: 'var(--text)' } }, Math.round(x.seconds), span({ style: { fontSize: 17, letterSpacing: 0 } }, ' seconds after they order')),
    div({ style: { fontSize: 15, lineHeight: 1.45 } }, x.target ? `The target is ${Math.round(x.target)}. ${x.over >= MIN_OVER ? `That\u2019s ${x.over} over.` : x.over > 0 ? 'Close to target.' : 'At target.'}` : 'This rush has no target yet.', ` About ${Math.round(x.cars / (r.weeks.length * 7))} cars each ${low(rush)}.`),
    H3('Which days?'),
    !extra ? div({ style: small }, 'Getting the days\u2026') : extra.error ? div({ style: small }, 'The days could not be read just now.') : h(React.Fragment, null,
      div({ style: small }, worst < 0 ? 'No days to show yet.' : `${DAY_NAMES[worst]} is the slowest. The line is the target.`),
      h(Bars, { target: x.target, items: nights.map((v, i) => ({ label: DAY_NAMES[i], v, hot: i === worst })) }),
      h(Under, { gap: 7, items: nights.map((_, i) => h(React.Fragment, null, h('b', { style: { color: 'var(--text)' } }, DAY_NAMES[i]), pp.byDay[i] != null && div(null, Math.abs(pp.byDay[i]) < .75 ? 'OK' : `${Math.round(Math.abs(pp.byDay[i]))} ${pp.byDay[i] < 0 ? 'short' : 'extra'}`))) }),
      H3('People'),
      div({ 'data-people': '', style: { fontSize: 15, lineHeight: 1.45 } }, pp.avg == null ? 'No hours to read for these weeks.' : Math.abs(pp.avg) < .75 ? `Covered. ${RUSHES[rush].name} has about the people LifeLenz says the guests need.` : `About ${ppl(pp.avg)} ${pp.avg < 0 ? 'short of what the guests needed' : 'more than the guests needed'}, on average, going by LifeLenz. The small words under each day show that day.`),
      H3('Where the seconds grow'),
      div({ style: { fontSize: 15, lineHeight: 1.45 } }, g ? `On slow days, ${PARTS[g.part]} grows the most: ${Math.round(g.slow)} seconds, against ${Math.round(g.fast)} on fast days. That\u2019s a pattern, so go and look.` : 'No one part stands out. It\u2019s spread across the whole wait.')),
    H3('Cars parked'),
    div({ 'data-parked': '', style: { fontSize: 15, lineHeight: 1.45 } }, `${pct(x.parked)} of cars were parked. ${c.parkedAll == null ? '' : `At the other stores it\u2019s ${pct(c.parkedAll)}.`}${x.parked >= .4 ? ' That\u2019s a lot, and the seconds leave parked cars out, so their wait isn\u2019t in these numbers.' : ''}`),
    H3('Compare it with'),
    h(Switch, { label: 'Compare with', options: WAYS, value: way, onChange: setWay }),
    div({ 'data-compare': way, style: { fontSize: 15, lineHeight: 1.45 } }, compareWords(c, way, store, rush)),
    way === 'patch' || way === 'all' ? (c[way] != null && div({ style: { marginTop: 10 } }, h(Line, { label: store, v: x.over, max, mine: true }), h(Line, { label: way === 'patch' ? 'Rest of its patch' : 'Other stores', v: c[way], max })))
      : t.length > 0 && h(React.Fragment, null, h(Bars, { target: x.target, items: t.map(w => ({ label: shortDay(w.week), v: w.seconds, hot: w.used, dim: w.holiday, mark: way === 'lastYear' ? w.lastYear : null })) }),
        h(Under, { gap: 3, items: t.map((w, i) => (i % 2 ? '' : div({ style: { whiteSpace: 'nowrap', marginLeft: '-50%', marginRight: '-50%' } }, shortDay(w.week)))) }),
        div({ style: small }, `Orange is the weeks in this report. Green is the target.${way === 'lastYear' ? ' The dark marks are the same weeks last year.' : ''}${t.some(w => w.holiday) ? ' The pale bars are holiday weeks.' : ''}`)),
  );
}

// The suggested move, in words, from the owner's playbook and what grows on slow days.
const MOVES = {
  line: r => [`At ${low(r)}, have the manager step in when 3 cars are past the order point`, 'A few minutes early can keep the line from backing up the rest of the rush.'],
  win1: r => [`Put the fastest person on the pay window at ${low(r)}`, 'That\u2019s the part that grows on slow days.'],
  win2: r => [`Have one person lead the kitchen at ${low(r)}, and step in when 3 cars are waiting on food`, 'The wait at the food window is the part that grows on slow days.'],
};
export function moveWords(rep, r, rush, g, pp) {
  const s = stance(rep, r.loc, rush), x = r.rushes[rush], done = x?.target ? `${RUSHES[rush].name} is at ${Math.round(x.target)} two weeks in a row.` : null;
  const short = pp?.avg != null && pp.avg <= -.75 ? ` It also runs about ${ppl(pp.avg)} short then, so ask whether that was the schedule or call-offs.` : '';
  if (s.kind === 'unknown') return { title: 'Nothing to set yet', why: 'There isn\u2019t enough here to read.' };
  if (s.kind === 'leave') return { title: `Leave ${low(rush)} alone`, why: 'It\u2019s close to target. Spend the time on another square.' };
  if (s.kind === 'hold') return { title: `Don\u2019t change ${low(rush)} again yet`, why: `The week of ${shortDay(s.week.week)} was ${Math.round(s.week.seconds)}, close to target. Look again after the next normal week, because about half slip back.`, done };
  if (s.kind === 'other') return { title: `Work on ${low(s.rush)} here first`, why: `${RUSHES[rush].name} is ${x.over} over, but ${low(s.rush)} is this store\u2019s pick. One move at a time.` };
  const [title, why] = g ? MOVES[g.part](rush) : [`Stand in ${low(rush)} on the slowest day and find where it backs up`, 'No one part of the wait stands out in the numbers, so this one has to be seen.'];
  return { title, why: why + short + (s.early ? ' This store has fewer than four full weeks, so treat it as an early look.' : ''), done };
}

function SetMove({ rep, r, rush, extra }) {
  const pp = extra && !extra.error ? people(extra.hours, rush, r.weeks) : null;
  const g = extra && !extra.error ? slowPart(extra.days, rush, r.weeks) : null;
  if (!extra) return div({ 'data-move': '' }, h(Step, { k: 'S', t: 'Set one move' }), div({ style: small }, 'Getting the days\u2026'));
  const m = moveWords(rep, r, rush, g, pp);
  return div({ 'data-move': '' }, h(Step, { k: 'S', t: 'Set one move' }),
    h('h2', { style: { fontSize: 20, fontWeight: 800, lineHeight: 1.22, margin: '0 0 8px', textWrap: 'balance', color: 'var(--text)' } }, m.title),
    div({ style: { fontSize: 15, lineHeight: 1.45 } }, m.why), m.done && div({ style: { fontSize: 15, lineHeight: 1.45, marginTop: 8 } }, h('b', null, 'Done when: '), m.done),
    div({ style: { ...small, marginTop: 10 } }, 'It\u2019s a suggestion. Nothing is saved or sent from here.'));
}

const VERDICT = {
  better: () => 'Moved more than usual next to the other stores, for the better. It could still be chance, so check the next four weeks before passing it on.',
  worse: () => 'Moved more than usual next to the other stores, for the worse. It could still be chance, so check the next four weeks.',
  unclear: () => 'Not clear either way. Next to the other stores, it moved about as much as usual.',
  none: s => `Not enough history yet. ${s} has no trend of its own to compare with.`,
};
function Evaluate({ rep, r, rush }) {
  const e = evaluate(rep, r.loc, rush), store = name(r.loc), c = compare(rep, r.loc, rush), max = Math.max(SWING[rush], Math.abs(e.mine || 0), Math.abs(e.rest || 0));
  return div({ 'data-evaluate': e.verdict }, h(Step, { k: 'E', t: 'Evaluate' }),
    h('h2', { style: { fontSize: 20, fontWeight: 800, lineHeight: 1.22, margin: '0 0 8px', textWrap: 'balance', color: 'var(--text)' } }, e.verdict === 'none' && rep.lost ? LOST : VERDICT[e.verdict](store)),
    e.verdict !== 'none' && h(React.Fragment, null, div({ style: small }, `How many seconds ${low(rush)} moved, from the weeks of ${shortDay(c.before[0])} to ${shortDay(c.before.at(-1))} to the weeks in this report. Left is faster.`),
      h(Line, { label: store, v: e.mine, max, mine: true }), h(Line, { label: `The other ${rep.rows.length - 1} stores`, v: e.rest, max })),
    div({ style: { ...small, marginTop: 10 } }, `${e.verdict === 'better' || e.verdict === 'worse' ? 'About 1 square in 10 moves this much with nothing behind it. ' : ''}Nobody records which stores changed something, so this is all the others, not only the ones that changed nothing.`));
}

export function SpeedReport({ loc, rush, now = new Date(), onBack, onOld, onOff }) {
  const today = dKey(businessDate(now));
  const [s, setS] = React.useState(null), [sel, setSel] = React.useState(loc ? { loc: String(loc).padStart(7, '0'), rush } : null), [all, setAll] = React.useState(false), [nums, setNums] = React.useState(false), [way, setWay] = React.useState('own'), [view, setView] = React.useState('target'), [one, setOne] = React.useState(null);
  const [extra, setExtra] = React.useState({}), asked = React.useRef(new Set()), room = React.useRef(null), wide = useWide(room), why = React.useRef(null), side = React.useRef(null), tapped = React.useRef(false);
  React.useEffect(() => { let live = true; loadSpeedReport(today).then(r => live && setS(r), e => live && setS({ error: e?.message || 'error' })); return () => { live = false; }; }, [today]);
  const rep = React.useMemo(() => (s && !s.error ? buildReport(s) : null), [s]);
  const only = one && rep?.rows.find(x => x.loc === one);
  const start = only ? { loc: one, rush: only.worst || IDS[0] } : rep?.first ? { loc: rep.first.loc, rush: rep.first.rush } : rep?.rows[0]?.worst ? { loc: rep.rows[0].loc, rush: rep.rows[0].worst } : null;
  const at = sel || (wide ? start : null), r = at && rep?.rows.find(x => x.loc === at.loc);
  const key = r?.loc, span4 = r?.weeks.join();
  React.useEffect(() => {
    if (!key || asked.current.has(key)) return;
    asked.current.add(key);
    loadStoreDays(key, r.weeks).then(d => setExtra(x => ({ ...x, [key]: d })), e => setExtra(x => ({ ...x, [key]: { error: e?.message || 'error', days: [], hours: [] } })));
  }, [key, span4]);
  const pick = (l, k) => { const same = !wide && at && at.loc === l && at.rush === k; tapped.current = wide; setSel(same ? null : { loc: l, rush: k }); };
  // One store: the map shows its three rushes, with its furthest-over one open unless one of its squares already was.
  const place = v => { const l = v.level === 'store' && v.id ? String(v.id).padStart(7, '0') : null; setOne(l); if (l && at?.loc !== l) setSel({ loc: l, rush: rep.rows.find(x => x.loc === l)?.worst || IDS[0] }); };
  const look = k => { setView(k); if (k !== 'target') setWay(k); }; // the reason opens on the same comparison as the map
  const places = React.useMemo(() => (rep?.rows || []).map(x => ({ loc: unpadLoc(x.loc) })), [rep]);
  // At the foot of the map the top of the reason is off the screen: bring it back after a tap.
  React.useEffect(() => { const el = side.current; if (tapped.current && el && el.getBoundingClientRect().top < 76) el.scrollIntoView?.({ block: 'start' }); tapped.current = false; }, [sel]);
  const page = (...c) => div({ ref: room, 'data-front-page': 'report', 'data-speed-report': '' }, div({ style: { maxWidth: 1400, margin: '0 auto', padding: '4px 0 24px', color: 'var(--text)' } },
    div({ style: { display: 'flex', flexWrap: 'wrap', gap: '0 22px', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 } }, h('button', { type: 'button', style: link, onClick: onBack }, 'Back to the front page'), span({ style: { fontSize: 18, fontWeight: 800, letterSpacing: '-.01em' } }, 'RISE: Elevate every store')), ...c,
    div({ style: { display: 'flex', flexWrap: 'wrap', gap: '0 26px', justifyContent: 'center', marginTop: 20 } }, h('button', { type: 'button', style: link, onClick: onOld }, 'Open today\u2019s speed screen'), h('button', { type: 'button', style: { ...link, fontWeight: 400, color: 'var(--text2)' }, onClick: onOff }, 'Turn this report off'))));
  if (!s) return page(div({ style: sub }, 'Getting the numbers\u2026'));
  if (!rep || !rep.rows.length) return page(div({ 'data-nothing': '', style: { background: 'var(--surf2)', borderRadius: 20, padding: 22, marginTop: 8 } }, div({ style: { fontSize: 22, fontWeight: 800 } }, 'The speed numbers could not be read'), div({ style: sub }, s.error || 'Nothing has been saved yet.')));

  const lead = rep.first, lr = lead && rep.rows.find(x => x.loc === lead.loc), lx = lr?.rushes[lead.rush], far = rep.rows[0], fx = far.rushes[far.worst];
  const slow = k => rep.rows.filter(x => x.rushes[k]?.over >= MIN_OVER).length, most = [...IDS].sort((a, b) => slow(b) - slow(a))[0];
  const usual = (lr || far).weeks, few = rep.rows.filter(x => x.weeks.join() !== usual.join());
  const shown = only ? [only] : wide || all || (at && rep.rows.findIndex(x => x.loc === at.loc) >= FIRST) ? rep.rows : rep.rows.slice(0, FIRST);
  const days = r ? extra[r.loc] : null, moveAndCheck = r && at && div({ style: { display: 'grid', gridTemplateColumns: wide ? '1fr 1fr' : 'minmax(0,1fr)', gap: wide ? 40 : 28, borderTop: '1px solid var(--bdr)', marginTop: 24, paddingTop: 22 } }, h(SetMove, { rep, r, rush: at.rush, extra: days }), h(Evaluate, { rep, r, rush: at.rush }));
  const reason = r && at && h(Investigate, { rep, r, rush: at.rush, extra: days, way, setWay });
  const th = { padding: '9px 8px', borderBottom: '1px solid var(--bdr)', textAlign: 'right', whiteSpace: 'nowrap' }, first = { ...th, textAlign: 'left', position: 'sticky', left: 0, background: 'var(--surf)', fontWeight: 700 };
  const head = ['seconds', 'target', 'over', 'cars a week', 'parked'];
  return page(
    div({ 'data-reveal': lead ? unpadLoc(lead.loc) : '', style: { background: lead ? MOVE : 'var(--surf2)', color: lead ? INK : 'var(--text)', borderRadius: 24, padding: '20px clamp(18px,3vw,30px) 20px', display: 'grid', gridTemplateColumns: wide ? 'minmax(0,1.4fr) minmax(0,1fr)' : 'minmax(0,1fr)', gap: '12px 44px', alignItems: 'end' } },
      div(null, h(Step, { k: 'R', t: 'Reveal', ink: !!lead }), h('h1', { style: { fontSize: 'clamp(28px,5vw,42px)', fontWeight: 800, lineHeight: 1.05, letterSpacing: '-.022em', textWrap: 'balance', margin: 0, color: 'inherit' } }, lead ? `${RUSHES[lead.rush].name} at ${name(lead.loc)} matters most.` : 'No store needs a push right now.')),
      div({ style: { fontSize: 16, lineHeight: 1.45 } }, lead ? h(React.Fragment, null, `Cars wait about ${Math.round(lx.seconds)} seconds after they order. The target is ${Math.round(lx.target)}. ${RUSHES[most].name} is ${MIN_OVER} or more over at ${slow(most)} of ${rep.rows.length} stores.`,
        far.loc !== lead.loc && div({ style: { marginTop: 6 } }, `${name(far.loc)} is further over at ${low(far.worst)} (${sign(fx.over)}), but ${far.weeks.length < 4 ? `it has only ${far.weeks.length} full weeks so far` : far.pick.status === 'pick' && rep.piles.hold.includes(far.pick) ? 'its newest week was close to target' : fx.cars < lx.cars ? 'fewer cars wait there' : 'it isn\u2019t first in the speed picks today'}.`),
        !wide && h('button', { type: 'button', style: { ...btn, background: INK, color: '#fff', marginTop: 12 }, onClick: () => { if (one !== lead.loc) setOne(null); setSel({ loc: lead.loc, rush: lead.rush }); setTimeout(() => why.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 60); } }, 'Show me why')) : 'Every store we can read is close to target or getting there.')),
    rep.asOf !== today && div({ 'data-late': '', style: { ...small, marginTop: 10 } }, `Today\u2019s numbers aren\u2019t in yet. These are from ${shortDay(rep.asOf)}.`),
    div({ style: { display: 'grid', gridTemplateColumns: wide ? 'minmax(0,1fr) minmax(0,460px)' : 'minmax(0,1fr)', gap: 40, alignItems: 'start', marginTop: 24 } },
      div({ 'data-map': view }, div({ style: { display: 'flex', flexWrap: 'wrap', gap: '8px 16px', alignItems: 'center', justifyContent: 'space-between' } }, h('h2', { style: { fontSize: 20, fontWeight: 800, margin: 0 } }, VIEW_TITLE[view]),
          h(LocationSelector, { stores: places, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, mode: 'store', variant: 'dropdown', collapsed: true, value: one ? { level: 'store', id: unpadLoc(one) } : { level: 'all', id: null }, onChange: place })),
        h(Switch, { label: 'Show the map as', options: VIEWS, value: view, onChange: look }),
        div({ 'data-view-words': '', style: sub }, viewWords(view, list((only || { weeks: usual }).weeks.map(shortDay))), view !== 'target' && !only ? ' Stores stay in the same order.' : ''), view !== 'target' && rep.lost && div({ 'data-lost': '', style: { ...small, fontWeight: 700 } }, LOST),
        div({ style: { display: 'grid', gridTemplateColumns: 'minmax(0,1.5fr) repeat(3,minmax(0,1fr))', gap: 4, alignItems: 'end', fontSize: 14, fontWeight: 700, padding: '8px 0 4px' } }, span(null, 'Store'), IDS.map(k => span({ key: k, style: { textAlign: 'center' } }, RUSHES[k].name))),
        shown.map(x => div({ key: x.loc },
          div({ 'data-row': unpadLoc(x.loc), style: { display: 'grid', gridTemplateColumns: 'minmax(0,1.5fr) repeat(3,minmax(0,1fr))', gap: 4, alignItems: 'center', marginBottom: 4 } }, span({ style: { fontSize: 15.5, fontWeight: 700, lineHeight: 1.15, paddingRight: 4, overflowWrap: 'anywhere' } }, name(x.loc)),
            IDS.map(k => { const c = cell(x, k, view, rep.lost), on = at && at.loc === x.loc && at.rush === k; return h('button', { key: k, type: 'button', 'data-cell': `${unpadLoc(x.loc)}|${k}`, 'aria-pressed': !!on, 'aria-label': `${name(x.loc)}, ${RUSHES[k].name}: ${c.say}`, onClick: () => pick(x.loc, k), style: { minHeight: 46, padding: '1px 2px', border: 0, borderRadius: 9, fontFamily: 'inherit', fontSize: 16, fontWeight: 700, lineHeight: 1.15, ...c.style, fontVariantNumeric: 'tabular-nums', cursor: 'pointer', outline: on ? `4px solid ${MOVE}` : 'none', outlineOffset: -1, position: 'relative', zIndex: on ? 1 : 0 } }, c.text, c.word && span({ style: { display: 'block', fontSize: 13 } }, c.word)); })),
          !wide && r && x.loc === r.loc && div({ ref: why, style: { border: '1px solid var(--bdr)', borderRadius: 18, background: 'var(--surf)', padding: '18px 16px 20px', margin: '8px 0 14px', scrollMarginTop: 70 } }, reason, moveAndCheck, h('button', { type: 'button', style: { ...link, marginTop: 8 }, onClick: () => setSel(null) }, 'Close')))),
        !only && !wide && (rep.rows.length > shown.length || all) ? h('button', { type: 'button', style: link, onClick: () => setAll(x => !x) }, all ? `Show the first ${FIRST}` : `Show all ${rep.rows.length}`) : null),
      wide && div({ key: `${at?.loc}|${at?.rush}`, ref: side, 'data-side': '', style: { scrollMarginTop: 78, borderLeft: '1px solid var(--bdr)', paddingLeft: 30, paddingBottom: 4, position: 'sticky', top: 78, maxHeight: 'calc(100vh - 92px)', overflowY: 'auto' } }, reason)),
    wide && moveAndCheck,
    div({ style: { borderTop: '1px solid var(--bdr)', marginTop: 26, paddingTop: 6 } },
      h('button', { type: 'button', 'aria-expanded': nums, onClick: () => setNums(x => !x), style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', minHeight: 52, background: 'none', border: 0, padding: 0, fontFamily: 'inherit', fontSize: 20, fontWeight: 800, color: 'var(--text)', cursor: 'pointer' } }, 'Every number', span({ style: { fontSize: 15, fontWeight: 500, color: 'var(--text2)' } }, nums ? 'Close' : 'Open')),
      nums && div({ style: { overflowX: 'auto' } }, h('table', { 'data-numbers': '', style: { borderCollapse: 'collapse', width: '100%', minWidth: 1120, fontSize: 14, fontVariantNumeric: 'tabular-nums' } },
        h('thead', null, h('tr', null, h('th', { rowSpan: 2, style: first }, 'Store'), IDS.map(k => h('th', { key: k, colSpan: 5, style: { ...th, textAlign: 'center', borderLeft: '1px solid var(--bdr)' } }, RUSHES[k].name))), h('tr', null, IDS.flatMap(k => head.map((t, i) => h('th', { key: k + t, style: { ...th, fontWeight: 500, color: 'var(--text2)', ...(i ? {} : { borderLeft: '1px solid var(--bdr)' }) } }, t))))),
        h('tbody', null, (only ? [only] : rep.rows).map(x => h('tr', { key: x.loc }, h('td', { style: first }, name(x.loc)), IDS.flatMap(k => { const v = x.rushes[k]; return (v ? [Math.round(v.seconds), v.target ?? '\u2013', v.over == null ? '\u2013' : sign(v.over), Math.round(v.cars / x.weeks.length).toLocaleString('en-US'), pct(v.parked)] : ['\u2013', '\u2013', '\u2013', '\u2013', '\u2013']).map((t, i) => h('td', { key: `${k}${i}`, style: { ...th, ...(i === 2 ? { fontWeight: 700 } : {}), ...(i ? {} : { borderLeft: '1px solid var(--bdr)' }) } }, t)); })))))),
      div({ 'data-how': '', style: { ...small, maxWidth: 820, marginTop: 6 } }, h('b', { style: { color: 'var(--text)' } }, 'How it\u2019s counted. '),
        `Seconds from the order to the food, parked cars left out, averaged by car. Breakfast is 7 to 9 AM, lunch 11 AM to 2 PM, dinner 5 to 7 PM. Each store has its own 2027 target for each rush. Weeks run Monday to Sunday. These are the last four normal weeks: ${list(usual.map(shortDay))}. Weeks with Thanksgiving, Christmas or New Year\u2019s Day are left out. It\u2019s the same measure, weeks and targets as the speed picks.`.replace('2027', rep.asOf.slice(0, 4)),
        few.length > 0 && ` ${few.map(x => `${name(x.loc)} uses ${x.weeks.length ? list(x.weeks.map(shortDay)) : 'no full weeks yet'}`).join('. ')}.`,
        ` Own trend is the change from each store\u2019s own four normal weeks before. A square is marked from ${list(IDS.map(k => `${SWING[k]} seconds at ${low(k)}`))}, because nine in ten ordinary changes are smaller. So about 1 square in 10 is marked by chance alone. Last year is the same weeks 52 weeks earlier. A store without those weeks says Too new.`,
        ' People come from LifeLenz: who worked each hour, against what it says the guests needed. Hours with a missing punch are left out. Being short goes with slower rushes, but it doesn\u2019t prove the cause. Speed is from QSRSoft\u2019s own report.')));
}
