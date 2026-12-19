// @ts-nocheck
// Compact "who threw away what, when" card for the EOM Waste Analysis modal, fed by the manual Waste export (Group By: By Time,
// qsr_waste_entries_manual). Shows, for the stores in scope and the selected period: $ by business day split raw / completed / promo,
// entries and $ by who submitted, entries by source. Names are shown as exported -- the modal itself is already behind the EOM panel's
// role/scope gates (CLAUDE.md: employee names follow existing gates, no stricter rule). Lazy: only loads when the modal opens.
import * as React from 'react';
import { loadQsrWasteEntries } from '../lib/supabase.js';
import { summarizeWasteEntries } from '../engine/manual-inventory-detail.js';

const h = React.createElement;
const $2 = n => '$' + (Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TH = { textAlign: 'right', padding: '2px 8px', fontWeight: 600, color: 'var(--text3)', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '.03em' };
const TD = { textAlign: 'right', padding: '2px 8px', fontVariantNumeric: 'tabular-nums' };

export function WasteEntriesCard({ locs, period }) {
  const [rows, setRows] = React.useState(null);
  React.useEffect(() => {
    let off = false; setRows(null);
    loadQsrWasteEntries({ period }).then(r => { if (!off) setRows(r || []); }).catch(() => { if (!off) setRows([]); });
    return () => { off = true; };
  }, [period]);
  const inScope = React.useMemo(() => {
    const s = new Set((locs || []).map(l => String(parseInt(l, 10))));
    return (rows || []).filter(r => s.has(String(parseInt(r.loc, 10))));
  }, [rows, locs]);
  const sum = React.useMemo(() => summarizeWasteEntries(inScope), [inScope]);
  if (rows == null) return h('div', { style: { fontSize: '11.5px', color: 'var(--text3)', marginBottom: '10px' } }, 'Loading waste entries…');
  if (!sum.entries) return null; // nothing exported for this scope and period: say nothing rather than a blank card
  const box = { border: '1px solid var(--bdr)', borderRadius: '7px', background: 'var(--surf2)', padding: '8px 10px', marginBottom: '10px' };
  const head = t => h('div', { style: { fontSize: '10px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', margin: '8px 0 3px' } }, t);
  return h('div', { style: box },
    h('div', { style: { fontSize: '12px', color: 'var(--text)', fontWeight: 700 } }, `Waste entries on record — ${period}: ${$2(sum.total)} across ${sum.entries} entries`),
    h('div', { style: { fontSize: '10.5px', color: 'var(--text3)' } }, 'From the manual Waste export (by time). Only the days you have exported appear.'),
    head('By day'),
    h('div', { style: { maxHeight: '170px', overflowY: 'auto', overflowX: 'auto' } },
      h('table', { style: { width: '100%', minWidth: '420px', borderCollapse: 'collapse', fontSize: '11.5px', color: 'var(--text2)' } },
        h('thead', null, h('tr', null, ['Day', 'Raw', 'Completed', 'Promo', 'Total', 'Entries'].map((c, i) => h('th', { key: c, style: { ...TH, textAlign: i ? 'right' : 'left' } }, c)))),
        h('tbody', null, sum.byDay.map(d => h('tr', { key: d.dt, style: { borderTop: '.5px solid var(--bdr)' } },
          h('td', { style: { ...TD, textAlign: 'left' } }, d.dt), h('td', { style: TD }, $2(d.raw)), h('td', { style: TD }, $2(d.completed)),
          h('td', { style: TD }, d.promo ? $2(d.promo) : '—'), h('td', { style: { ...TD, fontWeight: 700, color: 'var(--text)' } }, $2(d.total)), h('td', { style: TD }, d.entries)))))),
    head('Who submitted'),
    h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', color: 'var(--text2)' } },
      h('tbody', null, sum.byPerson.map(p => h('tr', { key: p.who, style: { borderTop: '.5px solid var(--bdr)' } },
        h('td', { style: { ...TD, textAlign: 'left' } }, p.who), h('td', { style: TD }, `${p.entries} entr${p.entries === 1 ? 'y' : 'ies'}`), h('td', { style: { ...TD, fontWeight: 700, color: 'var(--text)' } }, $2(p.amount)))))),
    head('Where it was entered'),
    h('div', { style: { fontSize: '11.5px', color: 'var(--text2)' } }, sum.bySource.map(s => `${s.source}: ${s.entries}`).join(' · ')));
}
