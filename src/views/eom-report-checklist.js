// @ts-nocheck
// "Reports In" tab: which month-end reports have arrived for each store, and the short list of what still has to be downloaded.
// The logic is src/engine/report-checklist.js. Reads only: nothing here changes a report or a number.
import * as React from 'react';
import { loadMonthEndReportFiles } from '../lib/supabase.js';
import { buildReportChecklist, checklistText, dayRuns, monthInfo, CHECKLIST_TYPES, STORE_REPORTS } from '../engine/report-checklist.js';

const { useState, useEffect, useMemo, useCallback } = React;
const h = React.createElement;

const TZ = 'America/Chicago';
const at = (ms, o) => new Date(ms).toLocaleString('en-US', { timeZone: TZ, ...o });
const when = ms => at(ms, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const LOOK = {
  in:      { word: 'In',        color: 'var(--text2)', bg: 'transparent' },
  sofar:   { word: 'So far',    color: 'var(--text2)', bg: 'transparent' },
  none:    { word: 'None yet',  color: 'var(--text3)', bg: 'transparent' },
  missing: { word: 'Missing',   color: '#fff', bg: 'var(--crit)' },
  early:   { word: 'Get again', color: '#0f1117', bg: '#f5bc00', why: 'Too early' },
  recount: { word: 'Get again', color: '#0f1117', bg: '#f5bc00', why: 'Recounted since' },
};

function Cell({ c }) {
  const k = LOOK[c.state];
  return h('td', { style: { padding: '7px 8px', borderBottom: '1px solid var(--bdr)', whiteSpace: 'nowrap', verticalAlign: 'top' } },
    h('span', { style: { display: 'inline-block', fontSize: '12px', fontWeight: 700, color: k.color, background: k.bg, borderRadius: '9px', padding: k.bg === 'transparent' ? 0 : '1px 8px' } }, k.word),
    c.at ? h('div', { style: { fontSize: '11px', color: 'var(--text3)', marginTop: '2px' } }, k.why ? `${k.why}, ${when(c.at)}` : when(c.at)) : null);
}

export function EOMReportChecklist({ locs, period }) {
  const [raw, setRaw] = useState(null);
  const [err, setErr] = useState(null);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const M = useMemo(() => monthInfo(period), [period]);
  const load = useCallback(() => {
    let live = true;
    setRaw(null); setErr(null);
    loadMonthEndReportFiles({ types: CHECKLIST_TYPES, start: M.start, end: M.end, closeISO: new Date(M.closeMs).toISOString() })
      .then(r => { if (live) setRaw({ ...r, readAt: Date.now() }); }, e => { if (live) setErr(e?.message || String(e)); });
    return () => { live = false; };
  }, [M]);
  useEffect(() => load(), [load]);

  const c = useMemo(() => raw && buildReportChecklist({ ...raw, locs, period, now: raw.readAt }), [raw, locs, period]);
  const monthName = new Date(`${period}-15T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const copy = async () => {
    try { await navigator.clipboard.writeText(checklistText(c, monthName)); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard refused: the list is on screen */ }
  };
  const btn = { background: 'var(--surf)', color: 'var(--text)', border: '1px solid var(--bdr2)', borderRadius: '8px', padding: '0 14px', minHeight: '44px', fontSize: '13px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' };
  const note = { fontSize: '13px', color: 'var(--text2)', lineHeight: 1.5 };

  if (err) return h('div', { role: 'alert', style: { padding: '24px 4px' } },
    h('div', { style: { ...note, color: 'var(--text)', marginBottom: '10px' } }, 'The list of files did not load, so this page cannot say what is missing.'),
    h('button', { type: 'button', onClick: load, style: btn }, 'Try again'));
  if (!c) return h('div', { style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } }, 'Loading…');

  if (!c.stores.length) return h('div', { style: { ...note, padding: '24px 4px' } }, 'No open stores in this location for that month.');

  const clear = !c.todo.length && !c.opsMissing.length;
  const shown = onlyOpen ? c.stores.filter(s => s.todo) : c.stores;
  const allOf = t => (c.stores.length > 1 && t.stores.length === c.stores.length ? `all ${t.stores.length} stores` : t.stores.map(s => s.name).join(', '));
  const line = (k, label, text) => h('li', { key: k, style: { ...note, color: 'var(--text)', margin: '0 0 6px' } }, h('b', null, label), `: ${text}`);

  return h('div', { style: { maxWidth: '1100px', margin: '0 auto', padding: '8px 0' } },
    h('div', { style: { fontSize: '20px', fontWeight: 800, color: 'var(--text)', marginBottom: '6px' } },
      clear ? (c.closed ? `Every ${monthName} report is in` : `Nothing to download for ${monthName} yet`) : `Still to download for ${monthName}`),
    h('div', { style: { ...note, marginBottom: '12px' } }, c.closed
      ? `Month closed ${at(c.closeMs, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric' })} Central.`
      : `The month closes ${at(c.closeMs, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric' })} Central. Store reports downloaded before then have to be downloaded again.`),
    clear ? null : h('ul', { style: { margin: '0 0 14px', paddingLeft: '20px' } },
      c.todo.map(t => line(t.type, t.label, allOf(t))),
      c.opsMissing.length ? line('ops', 'Operations Report, all stores', dayRuns(c.opsMissing)) : null),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: '14px' } },
      clear ? null : h('button', { type: 'button', onClick: copy, style: btn }, copied ? 'Copied' : 'Copy the list'),
      h('button', { type: 'button', onClick: load, style: btn }, 'Check again'),
      c.todo.length ? h('label', { style: { ...note, display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '44px', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: onlyOpen, onChange: e => setOnlyOpen(e.target.checked) }), 'Only stores with something to download') : null),
    h('div', { style: { overflowX: 'auto' } },
      h('table', { style: { borderCollapse: 'collapse', width: '100%', minWidth: '980px', fontSize: '13px' } },
        h('thead', null, h('tr', null, ['Store', ...STORE_REPORTS.map(r => r.label)].map(t =>
          h('th', { key: t, scope: 'col', style: { textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--bdr2)', fontSize: '12px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, t)))),
        h('tbody', null, shown.map(s => h('tr', { key: s.loc },
          h('th', { scope: 'row', style: { textAlign: 'left', padding: '7px 8px', borderBottom: '1px solid var(--bdr)', fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', verticalAlign: 'top' } }, `${s.loc} ${s.name}`),
          STORE_REPORTS.map(r => h(Cell, { key: r.type, c: s.cells[r.type] }))))))),
    h('div', { style: { ...note, fontSize: '12px', marginTop: '12px' } },
      'Times are when the file reached Meridian. A recount shows up here after that store’s next On Hand report.'));
}
