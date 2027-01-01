// @ts-nocheck
// The owner's view of the screened food cost report: the switch above the full report, and the list of what runs short at nearly every store.
// The rules are in src/engine/food-cost-screen.js. Nothing here renders for anyone else (eom-dashboard.js passes ownerPreview).
import React from 'react';
import { ModalShell } from '../components/ModalShell.js';
import { SegmentedPills } from '../components/PersonBadge.js';
import { DISTRICT_GROUPS, SCREEN } from '../engine/food-cost-screen.js';
import { STORE_NAMES } from '../constants.js';

const h = React.createElement, div = (...a) => h('div', ...a);
const $ = n => '$' + Math.abs(Math.round(n || 0)).toLocaleString();
const name = l => STORE_NAMES[l] || l;
const pct = f => f == null ? '—' : `${Math.round(Math.abs(f) * 100)}% ${f < 0 ? 'under' : 'over'}`;
const cols = [
  ['Item', r => r.name], ['Stores short this month', r => r.stores], ['Months running', r => r.running ? String(r.running) : `Not this month (${r.months} of last ${SCREEN.everyOf})`],
  ['Short a month, on the books', r => $(r.perMonth)], ['Used against expected', r => pct(r.over)], ['Stores that get it right', r => `${r.right.length} of ${r.of}`],
  ['Best store', r => r.best ? `${name(r.best.loc)} (${pct(r.best.off)})` : '—'],
];
export const DISTRICT_NOTE = `Short by $${SCREEN.everyDollars} or more at ${SCREEN.everyStores} or more stores, in at least ${SCREEN.everyMonths} of the last ${SCREEN.everyOf} months. "Right" is within ${SCREEN.right * 100}% of expected use over those months. Dollars are what the books say is missing, not proven loss.`;

export function ScreenSwitch({ value, onChange, status }) {
  return div({ style: { '--accent': '#f5bc00', marginBottom: '12px' } },
    h(SegmentedPills, { options: [{ id: 'screened', label: "What's different" }, { id: 'full', label: 'Full list' }], value, onChange }),
    div({ style: { fontSize: '12px', color: 'var(--text3)', marginTop: '6px' } }, status === 'loading' ? 'Checking past months at every store…' : status === 'error' ? 'Past months could not be loaded, so this is the full list.'
      : value === 'screened' ? 'Only you see this version. Everyone else gets the full list.' : 'This is what everyone else sees.'));
}

export const districtCsvRows = list => [['Group', 'Item', 'Item number starts with', 'Stores short this month', 'Months short of last 7', 'Months running', 'Short a month on the books', 'Used over expected %', 'Stores right', 'Of', 'Right stores', 'Best store'],
  ...DISTRICT_GROUPS.flatMap(g => list.filter(r => r.group === g.id).map(r => [g.label, r.name, r.fam, r.stores, r.months, r.running, Math.round(Math.abs(r.perMonth)), r.over == null ? '' : Math.round(r.over * 100), r.right.length, r.of, r.right.map(name).join('; '), r.best ? name(r.best.loc) : '']))];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const districtPrintHtml = (list, label) => `<h1>Short almost everywhere, ${esc(label)}</h1><p class="sub">${esc(DISTRICT_NOTE)}</p>` + DISTRICT_GROUPS.map(g => { const rows = list.filter(r => r.group === g.id);
  return rows.length ? `<h1 style="font-size:14px">${esc(g.label)} (${rows.length})</h1><p class="sub">${esc(g.hint)}</p><table><thead><tr>${cols.map(c => `<th>${esc(c[0])}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${cols.map(c => `<td>${esc(c[1](r))}</td>`).join('')}</tr>`).join('')}</tbody></table>` : ''; }).join('');

export function DistrictListModal({ list, status, label, onClose, onCsv, onPrint }) {
  const btn = { background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--bdr2)', borderRadius: '6px', padding: '6px 12px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' };
  const cell = { padding: '8px 10px', borderBottom: '1px solid var(--bdr)', textAlign: 'left', verticalAlign: 'top' };
  return h(ModalShell, { title: `Short almost everywhere, ${label}`, onClose, maxWidth: 1060, closeOnBackdrop: true, bodyStyle: { padding: '14px 18px' } },
    div({ style: { fontSize: '12.5px', color: 'var(--text2)', lineHeight: 1.5, marginBottom: '10px' } }, DISTRICT_NOTE, ' Only you see this list.'),
    status === 'loading' ? div({ style: { padding: '28px', textAlign: 'center', color: 'var(--text3)' } }, 'Checking past months at every store…')
      : status === 'error' ? div({ style: { padding: '28px', textAlign: 'center', color: 'var(--text2)' } }, 'Past months could not be loaded. Close this and try again.')
        : !list.length ? div({ style: { padding: '28px', textAlign: 'center', color: 'var(--text2)' } }, 'Nothing is short at nearly every store.')
          : div(null,
            div({ style: { display: 'flex', gap: '8px', marginBottom: '12px' } }, h('button', { style: btn, onClick: onCsv }, 'Save CSV'), h('button', { style: btn, onClick: onPrint }, 'Print')),
            ...DISTRICT_GROUPS.map(g => { const rows = list.filter(r => r.group === g.id); if (!rows.length) return null;
              return div({ key: g.id, style: { marginBottom: '20px' } },
                div({ style: { fontSize: '14px', fontWeight: 700, color: 'var(--text)' } }, `${g.label} (${rows.length})`),
                div({ style: { fontSize: '12.5px', color: 'var(--text2)', margin: '2px 0 8px' } }, `${g.hint} About ${$(rows.reduce((t, r) => t + r.perMonth, 0))} a month on the books.`),
                div({ style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', minWidth: '760px', borderCollapse: 'collapse', fontSize: '12.5px', color: 'var(--text)' } },
                  h('thead', null, h('tr', null, ...cols.map(c => h('th', { key: c[0], style: { ...cell, color: 'var(--text3)', fontWeight: 600, fontSize: '11.5px' } }, c[0])))),
                  h('tbody', null, ...rows.map(r => h('tr', { key: r.fam }, ...cols.map((c, n) => h('td', { key: n, style: { ...cell, fontWeight: n ? 400 : 600, whiteSpace: n === 3 ? 'nowrap' : undefined } }, c[1](r),
                    n === 5 && g.id === 'some' && r.right.length ? div({ style: { fontSize: '11.5px', color: 'var(--text3)' } }, r.right.slice(0, 5).map(name).join(', ') + (r.right.length > 5 ? ` and ${r.right.length - 5} more` : '')) : null))))))));
            })));
}
