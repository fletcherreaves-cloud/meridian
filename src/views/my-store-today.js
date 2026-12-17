// @ts-nocheck
// ── My store today (card 6, role front door for GM and SM/AM/DM) ─────────────────────────────────────────────
// One phone-sized screen (390x844, no sideways scroll) for ONE store: drive-thru OEPE vs target, labor % and actual
// vs need, sales vs forecast, today's crew from the LifeLenz schedule, and the top 3 things to act on.
//
// Reused, not rebuilt: the numbers are engine/my-store-today.js, which makes the same calls the full Home makes
// (service-effective.js is the layering at-a-glance.js's Service tile now also reads; labor = metricAvg; sales =
// tracking-to-plan.js). Alerts come through front-door-alerts.js (single switch point for card 7). The crew list
// reads the same loader Crew Schedule uses. Each tile carries its own date range, like Home's tiles.
// Store picker (only when the user has more than one store) is the app's own pill style. Voice: the line says what
// to do in restaurant words; the number and its window stay next to it (CLAUDE.md "Voice by role").
import * as React from 'react';
import { sNameC } from '../constants.js';
import { computeMyStoreToday } from '../engine/my-store-today.js';
import { storesInScope, pickStore } from '../engine/role-front-door.js';
import { useTopAlertsFor } from './front-door-alerts.js';
import { loadLifeLenzShiftAssignments } from '../lib/supabase.js';
import { businessDate } from '../utils/date.js';

const h = React.createElement;
const PICK_KEY = 'mf_my_store_today_loc';
const readPick = () => { try { return localStorage.getItem(PICK_KEY); } catch { return null; } };
const writePick = v => { try { localStorage.setItem(PICK_KEY, v); } catch {} };

const card = { background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 10, padding: '8px 10px', minWidth: 0 };
const fmtSec = v => (v == null ? '--' : Math.round(v) + 's');
// Fractions to percent with 2 decimals, exactly how Home's Labor tile prints them ((v*100).toFixed(2)).
const fmtPct = v => (v == null ? '--' : (v * 100).toFixed(2) + '%');
const fmt$ = v => (v == null ? '--' : '$' + Math.round(v).toLocaleString());
const fmtTime = iso => { try { return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }); } catch { return ''; } };

function Tile({ icon, title, range, tone, children, style }) {
  return h('div', { style: { ...card, ...style } },
    h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 6, marginBottom: 4 } },
      h('span', { style: { fontSize: 11, fontWeight: 800, color: 'var(--text)', whiteSpace: 'nowrap' } }, icon + ' ' + title),
      range ? h('span', { style: { fontSize: 9, color: 'var(--text3)', fontStyle: 'italic', whiteSpace: 'nowrap' } }, range) : null),
    children);
}
const Big = ({ children, color }) => h('span', { style: { fontSize: 20, fontWeight: 800, fontFamily: 'var(--mono)', color: color || 'var(--text)' } }, children);
const Sub = ({ children }) => h('div', { style: { fontSize: 10, color: 'var(--text3)', lineHeight: 1.35 } }, children);
const Line = ({ children, color }) => h('div', { style: { fontSize: 11, fontWeight: 700, color: color || 'var(--text)', lineHeight: 1.3, marginTop: 3 } }, children);

const GOOD = 'var(--good, #10b981)', WARN = 'var(--warn, #d97706)', CRIT = 'var(--crit, #ef4444)';

// Decision lines -- one short sentence in restaurant words, the metric stays beside it.
function oepeLine(o) {
  if (o.week == null || !o.target) return { text: 'No drive-thru time yet this week.', color: 'var(--text3)' };
  const d = o.week - o.target;
  if (d <= 0) return { text: 'On target. Keep the line moving.', color: GOOD };
  if (d <= 10) return { text: Math.round(d) + 's slow. Check the window hand-off.', color: WARN };
  return { text: Math.round(d) + 's slow. Best people on the window.', color: CRIT };
}
function laborLine(l) {
  if (l.pct == null) return { text: 'No labor figure yet this week.', color: 'var(--text3)' };
  const over = l.target != null && l.pct > l.target;
  if (l.avn != null && l.avn < -2) return { text: Math.abs(Math.round(l.avn)) + ' hrs short. Add to the busy hours.', color: CRIT };
  if (l.avn != null && l.avn > 2) return { text: Math.round(l.avn) + ' hrs over need. Trim slow hours.', color: over ? CRIT : WARN };
  return over ? { text: 'Over target. Check the slow hours.', color: WARN } : { text: 'On target.', color: GOOD };
}
function salesLine(s) {
  const p = s.todayPct != null ? s.todayPct : s.weekPct;
  if (p == null) return { text: s.todayPaused ? 'Today\u2019s hourly plan is paused. The week still tracks.' : 'No plan to compare yet.', color: 'var(--text3)' };
  if (p >= 100) return { text: 'Tracking at or above plan.', color: GOOD };
  if (p >= 95) return { text: 'A little behind plan. Push add-ons at the window.', color: WARN };
  return { text: 'Behind plan. Check what is slowing sales.', color: CRIT };
}

function CrewTile({ loc, dateKey }) {
  const [rows, setRows] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    setRows(null);
    Promise.resolve(loadLifeLenzShiftAssignments({ start: dateKey, end: dateKey, locs: [loc] }))
      .then(r => { if (live) setRows(r || []); }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [loc, dateKey]);
  const shifts = (rows || []).filter(r => !r.isAbsent).sort((a, b) => String(a.shiftStart).localeCompare(String(b.shiftStart)));
  const now = Date.now();
  const onNow = shifts.filter(r => new Date(r.shiftStart).getTime() <= now && new Date(r.shiftEnd).getTime() >= now).length;
  const SHOW = 3;
  return h(Tile, { icon: '\u{1F465}', title: 'Today\u2019s crew', range: 'LifeLenz schedule \u00b7 ' + (dateKey.slice(5).replace('-', '/').replace(/^0/, '')) },
    rows == null ? h(Sub, null, 'Loading the schedule...')
      : !shifts.length ? h(Sub, null, 'No shifts on the LifeLenz schedule for today.')
        : h(React.Fragment, null,
          h(Line, null, shifts.length + ' scheduled \u00b7 ' + onNow + ' on the clock now' + (shifts.length > SHOW ? ' \u00b7 first ' + SHOW + ' shown' : '')),
          h('div', { 'data-testid': 'crew-list' }, shifts.slice(0, SHOW).map((r, i) => h('div', { key: r.shiftId || i, style: { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 10.5, padding: '2px 0', borderTop: i ? '.5px solid var(--bdr)' : 'none' } },
            h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } }, (r.employeeName || 'Employee') + (r.roleName ? ' \u00b7 ' + r.roleName : '')),
            h('span', { style: { color: 'var(--text3)', whiteSpace: 'nowrap', fontFamily: 'var(--mono)' } }, fmtTime(r.shiftStart) + '-' + fmtTime(r.shiftEnd))))),));
}

function ActTile({ ds, stores, dateRange, onOpenStore, loc }) {
  const alerts = useTopAlertsFor({ ds, stores, dateRange }, 3);
  return h(Tile, { icon: '\u{1F534}', title: 'Act on these first', range: 'today' },
    !alerts.length ? h(Sub, null, 'Nothing is flagged for this store right now.')
      : alerts.map((a, i) => h('div', { key: a.id || i, 'data-testid': 'alert-row', onClick: () => onOpenStore && onOpenStore(a.loc || loc, 'overview'),
        style: { display: 'flex', gap: 6, padding: '4px 0', borderTop: i ? '.5px solid var(--bdr)' : 'none', cursor: 'pointer', minWidth: 0 } },
      h('span', { style: { width: 16, textAlign: 'center', flexShrink: 0 } }, a.icon || '\u2022'),
      h('div', { style: { minWidth: 0, flex: 1 } },
        h('div', { style: { fontSize: 11, fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, a.title),
        h('div', { style: { fontSize: 9.5, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, a.detail)))));
}

export function MyStoreTodayPanel({ ds, stores, settings, darRows, accessibleLocs, dateRange, onOpenStore, onHome, now }) {
  const scoped = React.useMemo(() => storesInScope(stores, accessibleLocs), [stores, accessibleLocs]);
  const [saved, setSaved] = React.useState(readPick);
  const pick = React.useMemo(() => pickStore(scoped, saved), [scoped, saved]);
  const loc = pick.loc;
  const storeList = React.useMemo(() => scoped.filter(s => String(parseInt(s.loc, 10)) === loc), [scoped, loc]);
  const nowD = now || new Date();
  const data = React.useMemo(() => (loc ? computeMyStoreToday(ds, loc, { now: nowD, darRows, targets: settings && settings.targets }) : null), [ds, loc, darRows, settings && settings.targets]);

  if (!loc || !data) return h('div', { style: { padding: 16, fontSize: 12, color: 'var(--text3)' } }, 'No store is assigned to this login yet.');
  const { oepe, labor, sales } = data;
  const ol = oepeLine(oepe), ll = laborLine(labor), sl = salesLine(sales);
  const oepeTone = oepe.week != null && oepe.target ? (oepe.week <= oepe.target ? 'good' : oepe.week - oepe.target <= 10 ? 'warn' : 'crit') : 'muted';

  return h('div', { 'data-testid': 'my-store-today', style: { display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 560, width: '100%', boxSizing: 'border-box', minWidth: 0 } },
    h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
      h('div', { 'data-testid': 'store-name', style: { fontSize: 17, fontWeight: 800, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } }, sNameC(loc)),
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 } },
        onHome ? h('button', { 'data-testid': 'full-home', onClick: onHome, style: { fontSize: 11, background: 'none', border: 'none', color: 'var(--amber,#f5bc00)', cursor: 'pointer', padding: 4, whiteSpace: 'nowrap' } }, 'Full Home \u2192') : null,
        pick.showPicker ? h('select', { 'data-testid': 'store-picker', 'aria-label': 'Choose store', value: loc, onChange: e => { writePick(e.target.value); setSaved(e.target.value); },
          style: { fontSize: 12, padding: '5px 8px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', maxWidth: 150 } },
        pick.locs.map(l => h('option', { key: l, value: l }, sNameC(l)))) : null)),
    h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } },
      h(Tile, { icon: '\u{1F697}', title: 'Drive-thru OEPE', range: oepe.weekLabel ? 'wk ' + oepe.weekLabel + (oepe.weekStale ? ' (latest)' : '') : '' },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' } }, h(Big, { color: ol.color }, fmtSec(oepe.week)), h(Sub, null, 'target ' + fmtSec(oepe.target))),
        h(Sub, null, (oepe.todayIsToday ? 'Today ' : oepe.todayDate ? oepe.todayDate.slice(5).replace('-', '/').replace(/^0/, '') + ' ' : 'Today ') + fmtSec(oepe.today)),
        h(Line, { color: ol.color }, ol.text)),
      h(Tile, { icon: '\u23F1', title: 'Labor', range: labor.label },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' } }, h(Big, { color: ll.color }, fmtPct(labor.pct)), h(Sub, null, 'target ' + fmtPct(labor.target))),
        h(Sub, null, 'Actual vs need ' + (labor.avn == null ? '--' : (labor.avn > 0 ? '+' : '') + labor.avn.toFixed(1) + ' hrs')),
        h(Line, { color: ll.color }, ll.text))),
    h(Tile, { icon: '\u{1F4B5}', title: 'Sales vs forecast', range: 'today ' + sales.todayDate.slice(5).replace('-', '/').replace(/^0/, '') + ' \u00b7 wk ' + sales.weekLabel },
      h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, alignItems: 'baseline' } },
        h('div', null, h(Big, { color: sl.color }, sales.todayPct == null ? (sales.todayPaused ? 'paused' : '--') : Math.round(sales.todayPct) + '%'),
          h(Sub, null, 'Today' + (sales.todayActual != null ? ' \u00b7 ' + fmt$(sales.todayActual) + ' so far' : ''))),
        h('div', null, h(Big, null, sales.weekPct == null ? '--' : Math.round(sales.weekPct) + '%'),
          h(Sub, null, 'Week \u00b7 ' + fmt$(sales.weekActual) + ' of ' + fmt$(sales.weekPlan)))),
      h(Line, { color: sl.color }, sl.text)),
    h(CrewTile, { loc, dateKey: businessDate(nowD) }),
    h(ActTile, { ds, stores: storeList, dateRange, onOpenStore, loc }));
}
