// @ts-nocheck
// Today's speed pick: for each store, the one rush to work on (one move a day, step 2, 2027-01-01). Shown to the developer login
// only, at the top of DT Speed of Service. The picks are saved each morning; this screen never works one out for itself.
import * as React from 'react';
import { sName, unpadLoc } from '../constants.js';
import { businessDate, dKey } from '../utils/date.js';
import { MIN_OVER, RUSHES, isoAdd } from '../engine/speed-pick.js';
import { Eyebrow } from '../components/PersonBadge.js';
import { confirmAction } from '../components/ConfirmDialog.js';
import { loadSpeedPicks, setSpeedPicksOn } from '../lib/speed-pick-data.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const FIRST = 5;
export const PARTS = { line: 'the line from ordering to the first window', win1: 'the first window', win2: 'the second window' };

const day = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const shortDay = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const names = list => list.map(p => sName(unpadLoc(p.loc))).sort().join(', ');

// A store still short of four weeks: its worst rush so far, or null when nothing is saved to say.
export function soFarWords(p) {
  const n = p.weeks?.length || 0, rows = Object.keys(RUSHES).filter(r => p.numbers?.[r]).map(r => ({ r, ...p.numbers[r] })).sort((a, b) => b.cost - a.cost);
  if (p.numbers?.reason !== 'needs-four-weeks' || !n || !rows.length) return null;
  const weeks = n === 1 ? 'its one full week' : `its ${n} full weeks`;
  return `${sName(unpadLoc(p.loc))}: ${rows[0].over >= MIN_OVER ? `${RUSHES[rows[0].r].name.toLowerCase()} is ${Math.round(rows[0].over)} seconds over target across ${weeks}` : `close to target across ${weeks}`}.`;
}
// The days a store is missing from the newest week: "Chipley (Thu, Feb 11, dinner)".
export const gapWords = p => {
  const by = {}; for (const m of p.numbers?.missing || []) (by[m.dt] ||= []).push(m.rush);
  return `${sName(unpadLoc(p.loc))} (${Object.entries(by).map(([dt, r]) => day(dt) + (r.length === 3 ? '' : `, ${r.map(x => RUSHES[x].name.toLowerCase()).join(' and ')}`)).join('; ')})`;
};

// What one pick says, in words. Exported for the tests.
export function pickWords(p) {
  const r = RUSHES[p.rush], n = p.numbers?.[p.rush] || {}, [last, before] = n.weekly || [];
  const over = Math.round(p.seconds - p.target), change = last && before ? Math.round(last.seconds - before.seconds) : 0;
  const longest = Object.entries(n.parts || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
  let trend = '';
  if (last) {
    const sec = Math.round(last.seconds);
    const wk = d => `the week of ${shortDay(d)}`;
    trend = sec <= p.target ? `Hit the target ${wk(last.week)}: ${sec} seconds.`
      : `${sec} seconds ${wk(last.week)}${before ? `, ${change ? `${Math.abs(change)} ${change < 0 ? 'faster' : 'slower'} than` : 'the same as'} ${wk(before.week)}` : ''}.`;
  }
  return {
    store: sName(unpadLoc(p.loc)), what: `${r.name}, ${r.hours}`, over,
    line: `${Math.round(p.seconds)} seconds a car. The target is ${Math.round(p.target)}.`,
    trend, where: n.grows ? `When ${r.name.toLowerCase()} is slow, ${PARTS[n.grows.part]} grows the most: ${Math.round(n.grows.slow)} seconds on slow days, ${Math.round(n.grows.fast)} on fast ones.`
      : 'grows' in n ? '' : longest ? `Most of the time goes to ${PARTS[longest[0]]}: ${Math.round(longest[1])} seconds.` : '',
    tone: last && Math.round(last.seconds) <= p.target ? 'good' : change < 0 ? 'better' : 'plain',
  };
}

// Sorts what was saved into: work on this, nothing today, and numbers late (saved before today, or the newest day has no row).
export function groupPicks(picks, todayISO) {
  const today = picks.filter(p => p.pick_date === todayISO), late = picks.filter(p => p.pick_date !== todayISO);
  const size = p => Number(p.numbers?.[p.rush]?.cost || 0);
  return {
    work: today.filter(p => p.status === 'pick').sort((a, b) => size(b) - size(a)),
    near: today.filter(p => p.status === 'nothing' && p.numbers?.reason === 'near-target'),
    gap: today.filter(p => p.numbers?.reason === 'day-missing'),
    wait: today.filter(p => p.status === 'nothing' && !['near-target', 'day-missing'].includes(p.numbers?.reason)),
    late,
  };
}

const btn = { background: 'none', border: '.5px solid var(--bdr)', borderRadius: 8, padding: '7px 12px', fontSize: 12, fontWeight: 700, color: 'var(--text2)', cursor: 'pointer' };
const small = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.5 };

export function SpeedPickBlock({ activeLocs = null, now = new Date() }) {
  const today = dKey(businessDate(now));
  const [state, setState] = React.useState(null);
  const [all, setAll] = React.useState(false);
  const [msg, setMsg] = React.useState('');
  const load = React.useCallback(() => loadSpeedPicks(today).then(setState, e => setState({ error: e?.message || 'error', picks: [] })), [today]);
  React.useEffect(() => { load(); }, [load]);

  async function turn(on) {
    if (!on && !(await confirmAction({ title: 'Turn off the speed picks?', body: 'The list goes away and no new picks are saved. Nothing already saved is deleted, and you can turn it back on here.', confirmLabel: 'Turn off', cancelLabel: 'Keep it on' }))) return;
    const r = await setSpeedPicksOn(on);
    setMsg(r.error ? `Could not change it: ${r.error}` : '');
    if (!r.error) load();
  }

  if (!state) return null;
  const box = { border: '.5px solid var(--bdr)', borderRadius: 12, background: 'var(--surf)', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 };
  if (state.error) return div({ style: { ...box, ...small } }, `The speed picks could not be read: ${state.error}`);
  if (!state.known) return null; // not this login
  if (!state.on) return div({ 'data-speed-picks': 'off', style: { ...small, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
    'The speed picks are off.', h('button', { type: 'button', style: btn, onClick: () => turn(true) }, 'Turn on'), msg && span(null, msg));

  const inScope = activeLocs && new Set(activeLocs.map(unpadLoc)); // null = every store; an empty list = none picked
  const g = groupPicks(state.picks.filter(p => !inScope || inScope.has(unpadLoc(p.loc))), today);
  const blank = g.wait.filter(p => !soFarWords(p));
  const shown = all ? g.work : g.work.slice(0, FIRST);
  const tally = {}; for (const p of g.work) tally[p.rush] = (tally[p.rush] || 0) + 1;
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  const weeks = g.work[0]?.weeks || [];
  return div({ 'data-speed-picks': 'on', style: box },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div({ style: { minWidth: 0, flex: '1 1 260px' } },
        h(Eyebrow, null, `Only you see this · ${day(today)}`),
        div({ style: { fontSize: 18, fontWeight: 800, color: 'var(--text)', marginTop: 4 } },
          inScope && !inScope.size ? 'No stores picked' : g.work.length ? `${RUSHES[top[0]].name} is the rush to work on at ${top[1]} of ${g.work.length + g.near.length + g.gap.length + g.wait.length} stores`
            : g.late.length || !state.picks.length ? 'Today\u2019s numbers are late' : 'Nothing to work on today'),
        g.work.length > 0 && div({ style: { ...small, marginTop: 2 } }, 'Biggest first: seconds over target times cars.')),
      h('button', { type: 'button', style: btn, onClick: () => turn(false) }, 'Turn off')),
    g.late.length > 0 && div({ 'data-speed-late': '', style: { ...small, color: 'var(--text)', background: 'var(--surf2)', borderRadius: 8, padding: '8px 12px' } },
      span({ style: { fontWeight: 800 } }, 'Numbers are late: '), `${names(g.late)}. No pick until they come in, usually about 6 AM.`),
    g.gap.length > 0 && div({ 'data-speed-gap': '', style: small }, span({ style: { fontWeight: 800 } }, 'A day is missing: '),
      `${g.gap.map(gapWords).join(', ')}. No pick from a partial week. The next one comes ${day(isoAdd(g.gap[0].weeks[0], 14))}, or sooner if the numbers turn up.`),
    !state.picks.length && div({ style: small }, 'No picks yet. They are saved each morning after QSRSoft closes the day.'),
    shown.length > 0 && div({ style: { display: 'flex', flexDirection: 'column' } }, shown.map(p => {
      const w = pickWords(p);
      return div({ key: p.loc, 'data-speed-pick': unpadLoc(p.loc), style: { display: 'flex', gap: 14, padding: '12px 0', borderTop: '.5px solid var(--bdr)', alignItems: 'flex-start' } },
        div({ style: { width: 64, flexShrink: 0, textAlign: 'right' } },
          div({ style: { fontSize: 24, fontWeight: 800, lineHeight: 1, color: 'var(--text)', fontVariantNumeric: 'tabular-nums' } }, w.over),
          div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 3 } }, 'sec over')),
        div({ style: { minWidth: 0 } },
          div({ style: { fontSize: 15, fontWeight: 800, color: 'var(--text)' } }, `${w.store}: ${w.what}`),
          div({ style: small }, w.line),
          w.trend && div({ style: { ...small, fontWeight: w.tone === 'plain' ? 400 : 700, color: w.tone === 'plain' ? 'var(--text2)' : 'var(--text)' } }, w.trend),
          w.where && div({ style: small }, w.where)));
    })),
    g.work.length > FIRST && h('button', { type: 'button', style: { ...btn, alignSelf: 'flex-start' }, onClick: () => setAll(a => !a) }, all ? `Show the top ${FIRST}` : `Show all ${g.work.length}`),
    g.near.length > 0 && div({ style: small }, span({ style: { fontWeight: 800 } }, 'Nothing today, close to target: '), names(g.near)),
    g.wait.length > 0 && div({ style: small }, span({ style: { fontWeight: 800 } }, 'Not enough to go on yet: '), `${[...g.wait.map(soFarWords).filter(Boolean), ...(blank.length ? [`${names(blank)}.`] : [])].join(' ')} A store needs four full weeks and a target for each rush.`),
    weeks.length > 0 && div({ style: { fontSize: 11.5, color: 'var(--text3)', lineHeight: 1.5 } },
      `From four full weeks: ${[...weeks].reverse().map(m => shortDay(m)).join(', ')} (week starting). Holiday weeks are skipped. A pick stays until the store hits the target two weeks in a row, or another rush costs more two weeks in a row. Seconds leave out parked cars.${g.work.some(p => p.numbers?.[p.rush]?.grows) ? ' Slow and fast days are the slowest and fastest third of those days. What grows is a pattern, not a cause, so go and look.' : ''}`),
    msg && div({ style: { ...small, color: 'var(--crit)' } }, msg));
}
