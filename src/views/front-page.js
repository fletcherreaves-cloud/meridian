// @ts-nocheck
// The owner's front page (one move a day, step 3, owner go 2027-01-01). Developer admin login only, and only on his own view.
// Today's home page is untouched: it opens from the bottom of this page, and one tap makes it the home page again.
import * as React from 'react';
import { STORE_NAMES, sName, unpadLoc } from '../constants.js';
import { businessDate, dKey } from '../utils/date.js';
import { RUSHES, isoAdd } from '../engine/speed-pick.js';
import { LOOK_DAYS, growsFor, lastWeek, overLast, slowElsewhere, sortStores, whoToThank } from '../engine/front-page.js';
import { loadRushDays, loadSpeedPicks } from '../lib/speed-pick-data.js';
import { loadUserSetting, reportRuntimeError, saveUserSetting } from '../lib/supabase.js';
import { PARTS, soFarWords, gapWords } from './speed-pick-block.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const KEY = 'front_page', REPORT = 'speed_report'; // the second is the new Speed report's switch, off until he turns it on
const SpeedReport = React.lazy(() => import('./speed-report.js').then(m => ({ default: m.SpeedReport })));
const FIRST = 4, FIRST_WIDE = 7;
const WIDE = 960; // room the page itself needs for two columns, whatever the side menu is doing
// The mockup's two card colors, with black text on both in light and dark.
export const MOVE = '#ff5a1f', INK = '#0a0a0a', GOOD = 'var(--good)';
const THANKS = '#ffc72c';

// "5183 — Chickasha-So 4th" reads "Chickasha" here. Two stores in one town keep the street: "Ardmore-Cooper/12th".
const town = s => s.split('-')[0];
const SHARED = Object.values(STORE_NAMES).map(town).filter((t, i, a) => a.indexOf(t) !== i && t !== 'Lindsay'); // Lindsay is one store under two numbers
const bare = s => s.replace(/\b\d{4,5}\s*—\s*/, '');
export const name = loc => { const n = bare(sName(unpadLoc(loc))); return SHARED.includes(town(n)) ? n : town(n); };
const inWords = (p, words) => words.replace(sName(unpadLoc(p.loc)), name(p.loc));
const rush = p => RUSHES[p.rush].name.toLowerCase();
const day = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
export const shortDay = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const list = a => (a.length < 3 ? a.join(' and ') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
const plus = n => `${n > 0 ? '+' : ''}${n}`;

export const btn = { minHeight: 46, padding: '0 20px', borderRadius: 99, border: 0, fontSize: 15, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' };
export const link = { background: 'none', border: 0, padding: '10px 0', minHeight: 44, fontSize: 15, fontWeight: 700, fontFamily: 'inherit', color: 'var(--text)', textDecoration: 'underline', textUnderlineOffset: 4, cursor: 'pointer' };
export const sub = { fontSize: 14, color: 'var(--text2)', lineHeight: 1.45, margin: '3px 0 6px', maxWidth: 560 };
const H2 = (t, top) => h('h2', { style: { fontSize: 22, fontWeight: 800, lineHeight: 1.15, letterSpacing: '-.01em', color: 'var(--text)', margin: top ? 0 : '30px 0 0' } }, t);

function Why({ p, days, onNav, report }) {
  const weeks = [...(p.numbers?.[p.rush]?.weekly || [])].reverse(), t = Math.round(p.target), top = Math.max(t, ...weeks.map(w => w.seconds)) * 1.03;
  const g = days ? growsFor(p, days) : p.numbers?.[p.rush]?.grows;
  return div({ 'data-why': unpadLoc(p.loc), style: { background: 'var(--surf2)', borderRadius: 16, padding: 16, margin: '10px 0 12px', fontSize: 14.5, lineHeight: 1.45, color: 'var(--text)' } },
    div(null, h('b', null, `${RUSHES[p.rush].name} at ${name(p.loc)}, week by week. `), `The line is the target, ${t} seconds.`),
    div({ role: 'img', 'aria-label': weeks.map(w => `week of ${shortDay(w.week)}: ${Math.round(w.seconds)} seconds`).join(', '), style: { display: 'flex', alignItems: 'flex-end', gap: 8, height: 120, position: 'relative', margin: '30px 0 28px' } },
      weeks.map((w, i) => div({ key: w.week, style: { flex: 1, minWidth: 0, height: `${w.seconds / top * 100}%`, background: i === weeks.length - 1 ? MOVE : 'var(--text3)', borderRadius: '5px 5px 0 0', position: 'relative' } },
        div({ style: { position: 'absolute', top: -23, left: 0, right: 0, textAlign: 'center', zIndex: 2 } }, span({ style: { background: 'var(--surf2)', borderRadius: 4, padding: '0 4px', fontSize: 13, fontWeight: 700 } }, Math.round(w.seconds))),
        div({ style: { position: 'absolute', bottom: -21, left: 0, right: 0, textAlign: 'center', fontSize: 12.5, color: 'var(--text2)', whiteSpace: 'nowrap' } }, shortDay(w.week)))),
      div({ style: { position: 'absolute', left: 0, right: 0, bottom: `${t / top * 100}%`, borderTop: `3px solid ${GOOD}`, zIndex: 1 } })),
    g && div(null, h('b', null, 'When it\u2019s slow, '), `${PARTS[g.part]} grows the most: ${Math.round(g.slow)} seconds on slow days, ${Math.round(g.fast)} on fast ones. That\u2019s a pattern, so go and look.`),
    h('button', { type: 'button', style: { ...link, paddingBottom: 0 }, onClick: () => (report?.on ? report.open(p.loc, p.rush) : onNav('dt-sos')) }, 'Open the full speed report'));
}

const mark = k => span({ 'aria-hidden': true, style: k === 'near' ? { width: 14, height: 7, borderLeft: `3.5px solid ${GOOD}`, borderBottom: `3.5px solid ${GOOD}`, transform: 'rotate(-45deg)', flexShrink: 0, margin: '6px 4px 0 2px' }
  : { width: 19, height: 19, borderRadius: k === 'move' ? 6 : 7, flexShrink: 0, ...(k === 'move' ? { background: MOVE } : { border: '2.5px dashed var(--text3)' }) } });

function Row({ p, week, open, onOpen, children }) {
  const w = lastWeek(p);
  return div(null,
    h('button', { type: 'button', 'data-store': unpadLoc(p.loc), 'aria-expanded': open, onClick: onOpen, style: { display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 58, padding: '9px 2px', background: 'none', border: 0, borderBottom: '1px solid var(--bdr)', textAlign: 'left', fontFamily: 'inherit', color: 'var(--text)', cursor: 'pointer' } },
      mark('move'),
      span({ style: { flex: 1, minWidth: 0 } }, span({ style: { display: 'block', fontSize: 16.5, fontWeight: 800, lineHeight: 1.25 } }, name(p.loc)),
        span({ style: { display: 'block', fontSize: 14, color: 'var(--text2)', lineHeight: 1.35 } }, `${RUSHES[p.rush].name}: ${Math.round(w.seconds)} seconds, target ${Math.round(p.target)}${w.week === week ? '' : ` (week of ${shortDay(w.week)})`}`)),
      span({ style: { textAlign: 'right', flexShrink: 0 } }, span({ style: { display: 'block', fontSize: 19, fontWeight: 800, fontVariantNumeric: 'tabular-nums' } }, plus(overLast(p))), span({ style: { fontSize: 12, color: 'var(--text2)' } }, 'sec over'))),
    open && children);
}

// True when the page has room for two columns. A phone, a narrow window, or no way to measure keeps the single column.
export function useWide(ref) {
  const [wide, setWide] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = ref.current, measure = () => setWide(w => (el?.clientWidth || 0) >= (w ? WIDE - 24 : WIDE)); // the slack keeps a scrollbar from flipping it back and forth
    measure();
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return wide;
}

export function FrontPage({ userName = '', onNav, onFull, report, now = new Date() }) {
  const today = dKey(businessDate(now));
  const [s, setS] = React.useState(null), [days, setDays] = React.useState(null), [open, setOpen] = React.useState(null), [all, setAll] = React.useState(false);
  const room = React.useRef(null), wide = useWide(room);
  React.useEffect(() => {
    let live = true;
    loadSpeedPicks(today).then(r => {
      if (!live) return;
      setS(r);
      const first = [isoAdd(today, -LOOK_DAYS), ...r.picks.flatMap(p => p.weeks || [])].sort()[0];
      if (r.picks.some(p => p.pick_date === today)) loadRushDays(first).then(d => live && setDays(d), () => {}); // extras only: the page stands without them
    }, e => live && setS({ picks: [], error: e?.message || 'error' }));
    return () => { live = false; };
  }, [today]);
  const g = React.useMemo(() => sortStores(s?.picks || [], today), [s, today]);
  const thank = React.useMemo(() => (days ? whoToThank(s.picks.filter(p => p.pick_date === today), days, today) : null), [days, s, today]);

  const toggle = loc => setOpen(o => (o === loc ? null : loc));
  const why = p => h(Why, { p, days, onNav, report });
  const first = (userName || '').trim().split(/\s+/)[0], hour = now.getHours();
  const page = (two, ...c) => div({ ref: room, 'data-front-page': two ? 'wide' : '' }, div({ style: { maxWidth: two ? 1400 : 680, margin: '0 auto', padding: '14px 0 20px', color: 'var(--text)' } },
    div({ style: { display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, color: 'var(--text2)', marginBottom: 12 } },
      span(null, `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}${first ? `, ${first}` : ''}`),
      span(null, new Date(`${today}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))), ...c,
    div({ style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0 26px', marginTop: 18 } },
      report && h('button', { type: 'button', 'data-speed-report-link': '', style: link, onClick: () => report.open() }, report.on ? 'Speed report' : 'Try the new speed report'),
      h('button', { type: 'button', style: link, onClick: onFull }, 'Open my full home page'))));
  const shell = (...c) => page(false, ...c);
  const say = (title, body) => shell(div({ 'data-nothing': '', style: { background: 'var(--surf2)', borderRadius: 20, padding: 22 } }, div({ style: { fontSize: 22, fontWeight: 800, lineHeight: 1.15 } }, title), div({ style: { ...sub, marginBottom: 0, marginTop: 6 } }, body)));

  if (!s) return shell(div({ style: sub }, 'Getting this morning\u2019s picks\u2026'));
  if (s.error) return say('The picks could not be read', s.error);
  if (!s.on) return say('The speed picks are off', 'Turn them back on at the top of DT Speed of Service.');
  if (g.late.length === g.total) return say('Today\u2019s picks aren\u2019t in yet', 'They are usually in by about 6 AM, after QSRSoft closes the day.');

  const a = g.work[0], rest = g.work.slice(1), few = wide ? FIRST_WIDE : FIRST, shown = all ? rest : rest.slice(0, few);
  const moves = g.work.length + g.hold.length, tally = {};
  for (const p of [...g.work, ...g.hold]) tally[p.rush] = (tally[p.rush] || 0) + 1;
  const top = Object.entries(tally).sort((x, y) => y[1] - x[1])[0];
  const aw = a && lastWeek(a), gap = a ? Math.round(aw.seconds) - Math.round(a.seconds) : 0;
  const held = g.hold.find(p => p.loc === open), leave = g.hold.length + g.near.length, unknown = [...g.unknown, ...g.late];
  const slow = new Map([...g.hold, ...g.near].map(p => [p, slowElsewhere(p)])), also = g.hold.filter(p => slow.get(p)).length, calm = g.near.filter(p => !slow.get(p));
  const holdWeek = g.hold[0] && lastWeek(g.hold[0])?.week;
  const work = h(React.Fragment, null,
    a ? div({ 'data-lead': unpadLoc(a.loc), style: { background: MOVE, color: INK, borderRadius: 24, padding: '22px clamp(18px,4vw,28px) 20px', fontSize: 16, lineHeight: 1.45 } },
      div({ style: { fontSize: 14, fontWeight: 700 } }, 'Start here'),
      h('h1', { style: { fontSize: 'clamp(30px,7vw,42px)', fontWeight: 800, lineHeight: 1.04, letterSpacing: '-.025em', textWrap: 'balance', margin: '8px 0 10px', color: INK } }, `Ask what ${name(a.loc)} is changing at ${rush(a)}`),
      div({ style: { marginBottom: 10 } }, 'Cars wait about ', h('b', null, `${Math.round(a.seconds)} seconds`), ' after they order. The target is ', h('b', null, Math.round(a.target)), `. ${Math.abs(gap) < 10 ? `The week of ${shortDay(aw.week)} was about the same.` : `The week of ${shortDay(aw.week)} was ${gap < 0 ? 'better' : 'worse'}, at ${Math.round(aw.seconds)}.`} It\u2019s the biggest miss you have.`),
      div({ style: { borderTop: `1.5px solid ${INK}`, paddingTop: 10, fontSize: 15 } }, h('b', null, 'Done when: '), `${rush(a)} is at ${Math.round(a.target)} two weeks in a row. Check back here to see the progress.`),
      h('button', { type: 'button', 'aria-expanded': open === a.loc, style: { ...btn, background: INK, color: '#fff', marginTop: 12 }, onClick: () => toggle(a.loc) }, open === a.loc ? 'Close' : 'Show me why'))
      : div({ 'data-nothing': '', style: { background: 'var(--surf2)', borderRadius: 24, padding: 22 } }, div({ style: { fontSize: 26, fontWeight: 800, lineHeight: 1.1 } }, 'No store needs a push today'), div({ style: { ...sub, margin: '6px 0 0' } }, 'Every store we can read is close to target or getting there.')),
    a && open === a.loc && why(a),
    rest.length > 0 && h(React.Fragment, null, H2(`${rest.length} more to work on`),
      div({ style: sub }, `${RUSHES[top[0]].name} at ${top[1]} of the ${moves} stores with a move. Biggest first, by seconds over target and how many cars wait. The numbers are for the week of ${shortDay(aw.week)}.`),
      shown.map(p => h(Row, { key: p.loc, p, week: aw.week, open: open === p.loc, onOpen: () => toggle(p.loc) }, why(p))),
      rest.length > few && h('button', { type: 'button', style: link, onClick: () => setAll(x => !x) }, all ? 'Show fewer' : `Show all ${rest.length}`)));
  const others = h(React.Fragment, null,
    thank && div({ 'data-thank': unpadLoc(thank.loc), style: { background: THANKS, color: INK, borderRadius: 20, padding: '16px 18px', marginTop: wide ? 0 : 24 } },
      div({ style: { fontSize: 18.5, fontWeight: 800, lineHeight: 1.2, marginBottom: 5, textWrap: 'balance' } }, `Thank ${name(thank.loc)}, and ask what changed around ${day(thank.since)}`),
      div({ style: { fontSize: 15, lineHeight: 1.45 } }, `Before that, ${thank.before[0]} of ${thank.before[1]} ${RUSHES[thank.rush].name.toLowerCase()} rushes hit the target. Since then, ${thank.after[0]} of ${thank.after[1]} have. Whatever they did is worth trying at the other stores.`)),
    leave > 0 && h(React.Fragment, null, H2(`Leave these alone today: ${leave}`, wide && !thank),
      g.hold.length > 0 && div({ style: sub }, `${g.hold.length} had a good week of ${shortDay(holdWeek)} at the rush you\u2019re working on, so don\u2019t change anything at that rush. Look again after the next normal week, because about half slip back.${also ? ` ${also} ${also === 1 ? 'has' : 'have'} another rush running slow.` : ''}`),
      g.hold.length > 0 && div({ style: { display: 'grid', gridTemplateColumns: `repeat(auto-fill,minmax(${wide ? 176 : 150}px,1fr))`, gap: 8, marginTop: 10 } }, g.hold.map(p => h('button', { key: p.loc, type: 'button', 'data-hold': unpadLoc(p.loc), 'aria-expanded': open === p.loc, onClick: () => toggle(p.loc),
        style: { background: open === p.loc ? 'var(--text)' : 'var(--surf2)', color: open === p.loc ? 'var(--bg)' : 'var(--text)', border: 0, borderRadius: 14, padding: '11px 13px', minHeight: 60, textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer' } },
        span({ style: { display: 'block', fontSize: 15.5, fontWeight: 800, lineHeight: 1.2 } }, name(p.loc)),
        span({ style: { fontSize: 13.5, lineHeight: 1.35 } }, `${RUSHES[p.rush].name} ${Math.round(lastWeek(p).seconds)}, target ${Math.round(p.target)}`),
        slow.get(p) && span({ 'data-slow': '', style: { display: 'block', fontSize: 13.5, fontWeight: 700, lineHeight: 1.35, marginTop: 2 } }, `${RUSHES[slow.get(p).rush].name} is ${slow.get(p).over} over`)))),
      held && why(held),
      calm.length > 0 && div({ 'data-near': '', style: { display: 'flex', gap: 10, marginTop: 16, fontSize: 15, lineHeight: 1.45 } }, mark('near'), span(null, h('b', null, list(calm.map(p => name(p.loc)).sort())), ` ${calm.length === 1 ? 'doesn\u2019t' : 'don\u2019t'} need a move. Every rush is close to target.`)),
      g.near.filter(p => slow.get(p)).map(p => div({ key: p.loc, 'data-near-slow': unpadLoc(p.loc), style: { display: 'flex', gap: 10, marginTop: 12, fontSize: 15, lineHeight: 1.45 } }, mark('unknown'), span(null, h('b', null, name(p.loc)), ` has no pick, but ${RUSHES[slow.get(p).rush].name.toLowerCase()} was ${slow.get(p).over} over in the week of ${shortDay(slow.get(p).week)}.`)))),
    unknown.length > 0 && h(React.Fragment, null, H2('What we don\u2019t know yet', wide && !thank && !leave),
      unknown.map(p => div({ key: p.loc, 'data-unknown': unpadLoc(p.loc), style: { display: 'flex', gap: 12, alignItems: 'center', padding: '11px 2px', borderBottom: '1px solid var(--bdr)' } }, mark('unknown'),
        span({ style: { fontSize: 15, lineHeight: 1.45, minWidth: 0 } }, p.pick_date !== today ? `${name(p.loc)}: today\u2019s numbers aren\u2019t in yet.`
          : p.numbers?.reason === 'day-missing' ? `A day is missing at ${inWords(p, gapWords(p))}, so there is no pick this week.`
            : p.numbers?.reason === 'no-target' ? `${name(p.loc)}: a rush has no target for this year yet.`
              : soFarWords(p) ? `${inWords(p, soFarWords(p))} A pick needs four.` : `${name(p.loc)}: a pick needs four full weeks, and it doesn\u2019t have them yet.`)))));
  const two = wide && !!(thank || leave || unknown.length); // nothing for the right side: one column, as on a phone
  return page(two,
    two ? div({ style: { display: 'grid', gridTemplateColumns: 'minmax(0,1.3fr) minmax(0,1fr)', gap: 40, alignItems: 'start' } }, div({ 'data-left': '' }, work), div({ 'data-right': '' }, others))
      : h(React.Fragment, null, work, others),
    div({ style: { textAlign: 'center', paddingTop: 28, fontSize: 18, fontWeight: 800 } }, `That\u2019s all ${g.total}.`, div({ style: { fontSize: 15, fontWeight: 400, color: 'var(--text2)' } }, 'Close the app.')));
}

// If the front page itself breaks, today's home page shows in its place and the error is still reported.
class OrFullHome extends React.Component {
  state = { broke: false };
  static getDerivedStateFromError() { return { broke: true }; }
  componentDidCatch(e) { reportRuntimeError(e?.message, e?.stack, 'front-page', { kind: 'render' })?.catch?.(() => {}); }
  render() { return this.state.broke ? this.props.full : this.props.children; }
}

const readOff = () => { try { return localStorage.getItem(KEY) === 'off'; } catch { return false; } };
const readOn = () => { try { return localStorage.getItem(REPORT) === 'on'; } catch { return false; } };
const write = (key, on) => { try { localStorage.setItem(key, on ? 'on' : 'off'); } catch { /* the saved copy still decides */ } };
const writeOff = off => write(KEY, !off);
let peek = false; // looking at the full home page for now; a reload comes back here
export const resetPeek = () => { peek = false; };

// Home for the developer admin login: the front page, or today's home page with a slim way back. `full` is today's home page,
// passed in unmounted, so nothing in it runs while the front page is up.
export function HomeWithFrontPage({ full, userName, onNav, now }) {
  const [off, setOff] = React.useState(readOff), [look, setLook] = React.useState(peek), touched = React.useRef(false);
  React.useEffect(() => { loadUserSetting(KEY).then(v => { if (v && !touched.current && v.off !== readOff()) { writeOff(!!v.off); setOff(!!v.off); } }, () => {}); }, []);
  const [useReport, setUseReport] = React.useState(readOn), [rep, setRep] = React.useState(null), flipped = React.useRef(false);
  React.useEffect(() => { loadUserSetting(REPORT).then(v => { if (v && !flipped.current && !!v.on !== readOn()) { write(REPORT, !!v.on); setUseReport(!!v.on); } }, () => {}); }, []);
  const flip = on => { flipped.current = true; write(REPORT, on); setUseReport(on); Promise.resolve(saveUserSetting(REPORT, { on })).catch(() => {}); };
  const report = { on: useReport, open: (loc, rush) => { if (!useReport) flip(true); setRep({ loc, rush }); } };
  const view = x => { peek = x; setLook(x); };
  const keep = x => { touched.current = true; writeOff(x); setOff(x); view(false); Promise.resolve(saveUserSetting(KEY, { off: x })).catch(() => {}); };
  const front = h(FrontPage, { userName, onNav, now, report, onFull: () => view(true) });
  if (!off && !look && rep) return h(OrFullHome, { key: 'report', full: front }, h(React.Suspense, { fallback: div({ style: sub }, 'Opening the report\u2026') },
    h(SpeedReport, { ...rep, now, onBack: () => setRep(null), onOld: () => onNav('dt-sos'), onOff: () => { flip(false); setRep(null); } })));
  if (!off && !look) return h(OrFullHome, { full }, front);
  return h(React.Fragment, null,
    div({ 'data-front-page-bar': '', style: { display: 'flex', flexWrap: 'wrap', gap: '0 20px', alignItems: 'center', fontSize: 14, color: 'var(--text2)' } },
      h('button', { type: 'button', style: link, onClick: () => (off ? keep(false) : view(false)) }, off ? 'Use the new front page' : 'Back to the front page'),
      !off && h('button', { type: 'button', style: { ...link, fontWeight: 400, color: 'var(--text2)' }, onClick: () => keep(true) }, 'Keep this as my home page')),
    full);
}
