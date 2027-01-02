// @ts-nocheck
// Bonus Scoreboard (card req-1797474900004, 2026-12-17) -- Open-to-11pm OEPE (the bonus metric)
// per store and patch, year to date, against each store's own yearly bonus OEPE target. Test Kitchen.
// Engine: src/engine/bonus-oepe.js. Hours: the editable store_dt_hours list (edited below by admin /
// owner). Source: dar_rows (manual quarter-hour Daily Activity Report), guest-count weighted.
import { confirmAction } from '../components/ConfirmDialog.js';
import * as React from 'react';
import { RoutePanelShell } from '../components/ModalShell.js';
import { Eyebrow, PageTitle, StatusPill, SegmentedPills, AlertBanner, Avatar } from '../components/PersonBadge.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs } from '../components/PanelControls.js';
import { loadDarRowsForBonus, loadStoreDtHours, saveStoreDtHour, deleteStoreDtHour, loadYearlyTargets } from '../lib/supabase.js';
import { STORE_NAMES, INV_ORG_COORDS, activeStoreLocs } from '../constants.js';
import { businessDate } from '../utils/date.js';
import { buildBonusScoreboard, bonusVerdict, minToClock, BONUS_FALLBACK_TARGET, BONUS_REASON_TEXT } from '../engine/bonus-oepe.js';

const h = React.createElement;
const { useState, useEffect, useMemo } = React;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const th = { padding: '6px 10px', fontSize: 10, fontWeight: 700, textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', background: 'var(--surf2)', borderBottom: '1px solid var(--bdr)' };
const td = { padding: '6px 10px', fontSize: 12, textAlign: 'right', whiteSpace: 'nowrap', fontFamily: 'var(--mono)' };
const nm = (loc) => loc + (STORE_NAMES[loc] ? ' ' + STORE_NAMES[loc] : '');
const sec = (v) => (v == null ? '-' : Math.round(v) + ' s');
const clock12 = (min) => { const h24 = Math.floor(min / 60) % 24, m = min % 60; return ((h24 % 12) || 12) + (m ? ':' + String(m).padStart(2, '0') : ':00') + (h24 < 12 ? ' AM' : ' PM'); };
const dShort = (s) => new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const addDay = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const toneOf = (t) => t; // verdict tones are already StatusPill tones

function RunList({ runs }) {
  if (!runs.length) return h('div', { style: { fontSize: 11, color: 'var(--text3)' } }, 'Every expected store-day is counted.');
  return h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 11 } },
    ...runs.map((r, i) => h('li', { key: i },
      (r.from === r.to ? dShort(r.from) : dShort(r.from) + ' to ' + dShort(r.to)) + ' (' + r.days + ' day' + (r.days === 1 ? '' : 's') + '): ' + (BONUS_REASON_TEXT[r.reason] || r.reason))));
}

function StoreRow({ s, open, onToggle }) {
  const v = bonusVerdict(s.oepe, s.target);
  const w = s.lastWindow;
  return h(React.Fragment, null,
    h('tr', { onClick: onToggle, 'data-testid': 'bonus-row-' + s.loc, style: { cursor: 'pointer', borderBottom: '1px solid var(--bdr)' } },
      h('td', { style: { ...td, textAlign: 'left', fontFamily: 'inherit', position: 'sticky', left: 0, background: 'var(--surf)' } },
        h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } }, h(Avatar, { name: s.name, size: 22, color: 'var(--accent)' }), nm(s.loc))),
      h('td', { style: td, 'data-testid': 'bonus-oepe-' + s.loc }, sec(s.oepe)),
      h('td', { style: td }, sec(s.target), s.targetIsFallback ? h('span', { style: { marginLeft: 6 } }, h(StatusPill, { label: 'fallback', tone: 'muted', title: 'No ' + 'yearly bonus OEPE target applies, so ' + BONUS_FALLBACK_TARGET + ' s is used' })) : null),
      h('td', { style: td }, s.vsTarget == null ? '-' : (s.vsTarget > 0 ? '+' : '') + Math.round(s.vsTarget) + ' s'),
      h('td', { style: { ...td, textAlign: 'left', fontFamily: 'inherit' } }, h(StatusPill, { label: v.text, tone: toneOf(v.tone) })),
      h('td', { style: td, 'data-testid': 'bonus-days-' + s.loc }, s.counted + ' of ' + s.expected),
      h('td', { style: td }, s.expected - s.counted ? h(StatusPill, { label: (s.expected - s.counted) + ' not counted', tone: 'warn' }) : '-'),
      h('td', { style: td }, s.earlyActivity.length ? h(StatusPill, { label: s.earlyActivity.length + ' pre-open', tone: 'warn', title: 'OEPE recorded before the listed opening time' }) : '-')),
    open && h('tr', null,
      h('td', { colSpan: 8, style: { padding: '8px 14px 12px', background: 'var(--surf2)', textAlign: 'left' } },
        w && h('div', { style: { fontSize: 11, marginBottom: 6 }, 'data-testid': 'bonus-window-' + s.loc },
          'Window (latest day): ' + clock12(w.startMin) + ' to ' + clock12(w.endMin) + (w.is24h ? ' - 24-hour day, counted from 5:00 AM' : '')),
        h('div', { style: { fontWeight: 700, fontSize: 11, marginBottom: 4 } }, 'Store-days not counted'),
        h(RunList, { runs: s.runs }),
        s.earlyActivity.length ? h('div', { style: { marginTop: 8 } },
          h('div', { style: { fontWeight: 700, fontSize: 11, marginBottom: 4 } }, 'Pre-open activity (shown, not counted)'),
          h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 11 } },
            ...s.earlyActivity.slice(0, 20).map((e, i) => h('li', { key: i }, dShort(e.date) + ': sales in the slot ending ' + e.slot + ', listed opening ' + e.openAt))),
          s.earlyActivity.length > 20 ? h('div', { style: { fontSize: 11, color: 'var(--text3)' } }, '+ ' + (s.earlyActivity.length - 20) + ' more') : null) : null)));
}

function HoursEditor({ hoursRows, canEdit, onChanged }) {
  const [draft, setDraft] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const rows = [...hoursRows].sort((a, b) => (+a.loc - +b.loc) || ((a.dow ?? -1) - (b.dow ?? -1)) || String(a.on_date || '').localeCompare(String(b.on_date || '')));
  const appliesLabel = (r) => (r.on_date ? dShort(String(r.on_date).slice(0, 10)) : r.dow != null ? DOW[r.dow] : 'Every day');
  const save = async (r) => {
    setBusy(true); setMsg(null);
    const res = await saveStoreDtHour(r);
    setBusy(false);
    if (res.error) setMsg(res.error); else { setDraft(null); onChanged(); }
  };
  const del = async (r) => {
    if (!(await confirmAction({ title: `Delete these hours for ${nm(String(r.loc))}?`, body: `${appliesLabel(r)}. The scoreboard stops using these hours for that store.`, confirmLabel: 'Delete' }))) return;
    const id = r.id; setBusy(true); const res = await deleteStoreDtHour(id); setBusy(false); if (res.error) setMsg(res.error); else onChanged(); };
  const inp = { fontSize: 11, padding: '3px 6px', border: '1px solid var(--bdr)', borderRadius: 6, background: 'var(--surf)', color: 'var(--text)' };
  const editRow = (r, i) => h('tr', { key: r.id || 'new', style: { borderBottom: '1px solid var(--bdr)' } },
    h('td', { style: { ...td, textAlign: 'left' } }, r.id ? nm(String(r.loc)) : h('select', { value: r.loc || '', onChange: (e) => setDraft({ ...r, loc: e.target.value }), style: inp, 'data-testid': 'hours-new-loc' },
      h('option', { value: '' }, 'Store'), ...activeStoreLocs(null, new Date()).map((l) => h('option', { key: l, value: l }, nm(l))))),
    h('td', { style: { ...td, textAlign: 'left', fontFamily: 'inherit' } }, r.id ? appliesLabel(r) : h('select', { value: r.dow == null ? '' : r.dow, onChange: (e) => setDraft({ ...r, dow: e.target.value === '' ? null : +e.target.value }), style: inp },
      h('option', { value: '' }, 'Every day'), ...DOW.map((d, k) => h('option', { key: k, value: k }, d)))),
    h('td', { style: td }, canEdit ? h('input', { type: 'time', value: r.open_time || '', 'data-testid': 'hours-open-' + (r.id || 'new'), onChange: (e) => setDraft({ ...r, open_time: e.target.value }), style: inp }) : (r.open_time || '-')),
    h('td', { style: td }, canEdit ? h('input', { type: 'time', value: r.close_time || '', 'data-testid': 'hours-close-' + (r.id || 'new'), onChange: (e) => setDraft({ ...r, close_time: e.target.value }), style: inp }) : (r.close_time || '-')),
    h('td', { style: td }, canEdit ? h('input', { type: 'checkbox', checked: !!r.is_24h, onChange: (e) => setDraft({ ...r, is_24h: e.target.checked }) }) : (r.is_24h ? 'yes' : '')),
    h('td', { style: td }, canEdit ? h('input', { type: 'checkbox', checked: !!r.is_closed, onChange: (e) => setDraft({ ...r, is_closed: e.target.checked }) }) : (r.is_closed ? 'yes' : '')),
    h('td', { style: { ...td, textAlign: 'left', fontFamily: 'inherit', whiteSpace: 'normal', color: 'var(--text3)' } }, r.note || ''),
    canEdit ? h('td', { style: td }, h('button', { disabled: busy || !r.loc, 'data-testid': 'hours-save-' + (r.id || 'new'), onClick: () => save(r), className: 'btn btn-sm' }, 'Save'),
      r.id ? h('button', { disabled: busy, onClick: () => del(r), className: 'btn btn-sm', style: { marginLeft: 6 } }, 'Delete') : null) : null);
  return h('div', { style: { marginTop: 18 } },
    h('div', { style: { fontWeight: 800, fontSize: 13, marginBottom: 4 } }, 'Store hours (drive-thru)'),
    h('div', { style: { fontSize: 11, color: 'var(--text3)', marginBottom: 8, lineHeight: 1.5 } },
      'The window runs from the opening time you list here through the close (default 11:00 PM, the 10-11pm hour). A 24-hour day still counts from 5:00 AM. A close ending in :59 means the next full hour. A rule for one day of the week beats the every-day rule; a rule for one date beats both. '
      + (canEdit ? 'Changing a row changes that store\'s scoreboard window right away.' : 'Only an admin or owner can change these.')),
    msg && h('div', { style: { color: 'var(--crit)', fontSize: 12, marginBottom: 6 } }, msg),
    h('div', { style: { overflowX: 'auto', border: '1px solid var(--bdr)', borderRadius: 8 } },
      h('table', { style: { borderCollapse: 'collapse', width: 'max-content', minWidth: '100%' } },
        h('thead', null, h('tr', null, ...['Store', 'Applies', 'Opens', 'Closes', '24 h', 'Closed', 'Note'].map((c, i) => h('th', { key: c, style: { ...th, textAlign: i < 2 || c === 'Note' ? 'left' : 'right' } }, c)), canEdit ? h('th', { style: th }, '') : null)),
        h('tbody', null,
          ...rows.map((r, i) => editRow(draft && draft.id === r.id ? draft : r, i)),
          canEdit && draft && !draft.id ? editRow(draft, -1) : null))),
    canEdit && !draft ? h('button', { className: 'btn btn-sm', style: { marginTop: 8 }, onClick: () => setDraft({ loc: '', dow: null, on_date: null, open_time: '05:00', close_time: '23:00', is_24h: false, is_closed: false }), 'data-testid': 'hours-add' }, '+ Add a rule') : null);
}

export function BonusScoreboardPanel({ onClose, userRole, now }) {
  const today = useMemo(() => businessDate(now || new Date()), [now]);
  const to = addDay(today, -1);
  const [year, setYear] = useState(+today.slice(0, 4));
  const [darRows, setDarRows] = useState(null);
  const [hoursRows, setHoursRows] = useState([]);
  const [targets, setTargets] = useState({});
  const [scope, setScope] = useState({ level: 'all', id: null });
  const [openLoc, setOpenLoc] = useState(null);
  const [hoursTick, setHoursTick] = useState(0);
  const canEdit = userRole === 'admin' || userRole === 'owner';

  useEffect(() => { let live = true; loadDarRowsForBonus(year + '-01-01').then((r) => { if (live) setDarRows(r || []); }).catch(() => { if (live) setDarRows([]); }); return () => { live = false; }; }, [year]);
  useEffect(() => { let live = true; loadStoreDtHours().then((r) => { if (live) setHoursRows(r || []); }); return () => { live = false; }; }, [hoursTick]);
  useEffect(() => { let live = true; if (year >= 2027) loadYearlyTargets(year).then((t) => { if (live) setTargets(t || {}); }); else setTargets({}); return () => { live = false; }; }, [year]);

  const sb = useMemo(() => (darRows == null ? null : buildBonusScoreboard({ darRows, hoursRows, targets, year, to: to < year + '-12-31' ? to : year + '-12-31', now: today })), [darRows, hoursRows, targets, year, to, today]);
  const selStores = useMemo(() => activeStoreLocs(null, new Date()).map((loc) => ({ loc })), []);
  const tree = useMemo(() => buildLocationHierarchy(selStores, INV_ORG_COORDS, STORE_NAMES, []), [selStores]);
  const inScope = useMemo(() => new Set(locationSelectorLocs(scope, tree)), [scope, tree]);

  const body = !sb
    ? h('div', { style: { padding: 24, color: 'var(--text3)' } }, 'Loading the Daily Activity Report...')
    : (() => {
      const stores = sb.stores.filter((s) => inScope.has(s.loc));
      const dist = sb.district;
      const verdict = bonusVerdict(dist.oepe, dist.target);
      const notCounted = stores.reduce((a, s) => a + (s.expected - s.counted), 0);
      const reasonCount = (r) => stores.reduce((a, s) => a + s.notCounted.filter((n) => n.reason === r).length, 0);
      const patchRows = sb.patches.map((p) => ({ p, list: stores.filter((s) => s.patch === p.key) })).filter((x) => x.list.length);
      const sum = (list) => { const num = list.reduce((a, s) => a + s.num, 0), gc = list.reduce((a, s) => a + s.gc, 0); const tw = list.reduce((a, s) => a + s.target * s.gc, 0); return { oepe: gc > 0 ? num / gc : null, target: gc > 0 ? tw / gc : null, counted: list.reduce((a, s) => a + s.counted, 0), expected: list.reduce((a, s) => a + s.expected, 0) }; };
      const scoped = sum(stores);
      const sv = bonusVerdict(scoped.oepe, scoped.target == null ? BONUS_FALLBACK_TARGET : scoped.target);
      return h(React.Fragment, null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 6 } },
          h('div', { style: { fontSize: 28, fontWeight: 800, fontFamily: 'var(--mono)' }, 'data-testid': 'bonus-headline' }, sec(scoped.oepe)),
          h('div', null, h('div', { style: { fontSize: 12, fontWeight: 700 } }, 'vs ' + sec(scoped.target) + ' target'), h(StatusPill, { label: sv.text, tone: sv.tone }))),
        h('div', { style: { fontSize: 11, color: 'var(--text3)', marginBottom: 10, lineHeight: 1.5 } },
          'OEPE w/o Parked, drive-thru opening through the 10-11pm hour, ' + dShort(sb.from) + ' to ' + dShort(sb.to) + ', ' + scoped.counted + ' of ' + scoped.expected + ' store-days counted. Weighted by guest count, never an average of store averages. Lower is better.'),
        year < 2027 ? h(AlertBanner, { tone: 'info', label: 'FALLBACK' }, '2026 dates are graded against ' + BONUS_FALLBACK_TARGET + ' s. The 2027 yearly bonus target applies from Jan 1, 2027.') : null,
        notCounted ? h('div', { style: { marginTop: 8 } }, h(AlertBanner, { tone: 'warn', label: 'DATA', title: 'Store-days left out of the figure' },
          notCounted + ' store-day' + (notCounted === 1 ? '' : 's') + ' not counted: ' + [['missing', 'no rows'], ['hourly', 'hourly file'], ['part', 'part day'], ['open', 'day not over']].filter(([r]) => reasonCount(r)).map(([r, t]) => reasonCount(r) + ' ' + t).join(', ') + '. Open a store to see each one by date.')) : null,
        h('div', { style: { margin: '12px 0' } }, h(LocationSelector, { stores: selStores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, value: scope, onChange: setScope, collapsed: true })),
        h('div', { style: { overflowX: 'auto', border: '1px solid var(--bdr)', borderRadius: 8 } },
          h('table', { style: { borderCollapse: 'collapse', width: '100%', minWidth: 760 } },
            h('thead', null, h('tr', null, h('th', { style: { ...th, textAlign: 'left', position: 'sticky', left: 0 } }, 'Store'), ...['Open-11pm OEPE', 'Target', 'Gap'].map((c) => h('th', { key: c, style: th }, c)), h('th', { style: { ...th, textAlign: 'left' } }, 'Decision'), ...['Days counted', 'Left out', 'Check'].map((c) => h('th', { key: c, style: th }, c)))),
            h('tbody', null, ...patchRows.flatMap(({ p, list }) => {
              const r = sum(list); const pv = bonusVerdict(r.oepe, r.target == null ? BONUS_FALLBACK_TARGET : r.target);
              return [
                h('tr', { key: 'p-' + p.key, 'data-testid': 'bonus-patch-' + p.key, style: { background: 'var(--surf3, var(--surf2))', borderTop: '1px solid var(--bdr)' } },
                  h('td', { style: { ...td, textAlign: 'left', fontFamily: 'inherit', fontWeight: 800, position: 'sticky', left: 0, background: 'var(--surf3, var(--surf2))' } }, p.label + ' (' + list.length + ')'),
                  h('td', { style: { ...td, fontWeight: 800 } }, sec(r.oepe)), h('td', { style: td }, sec(r.target)),
                  h('td', { style: td }, r.oepe == null ? '-' : ((r.oepe - r.target) > 0 ? '+' : '') + Math.round(r.oepe - r.target) + ' s'),
                  h('td', { style: { ...td, textAlign: 'left', fontFamily: 'inherit' } }, h(StatusPill, { label: pv.text, tone: pv.tone })),
                  h('td', { style: td }, r.counted + ' of ' + r.expected), h('td', { style: td }), h('td', { style: td })),
                ...list.map((s) => h(StoreRow, { key: s.loc, s, open: openLoc === s.loc, onToggle: () => setOpenLoc(openLoc === s.loc ? null : s.loc) })),
              ];
            })))),
        h('div', { style: { fontSize: 11, color: 'var(--text3)', marginTop: 8 } },
          'Source: Daily Activity Report uploads (quarter-hour, 96 rows per store-day). A part day, an hourly file, or a day with no rows is left out and named under its store. Patch rows add up the same guest counts as their stores.'),
        h(HoursEditor, { hoursRows, canEdit, onChanged: () => setHoursTick((t) => t + 1) }));
    })();

  return h(RoutePanelShell, { title: 'Bonus Scoreboard', onBack: onClose, bodyStyle: { display: 'flex', flexDirection: 'column' } },
    h('div', { style: { padding: '0 0 24px' } },
      h(Eyebrow, null, 'Bonus - OEPE Open to 11pm'),
      h(PageTitle, null, 'Open-to-11pm OEPE'),
      h('div', { style: { margin: '10px 0 12px' } }, h(SegmentedPills, { options: [{ id: 2026, label: '2026' }, { id: 2027, label: '2027' }], value: year, onChange: (y) => { setDarRows(null); setYear(y); } })),
      body));
}
