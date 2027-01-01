// @ts-nocheck
// Time Off > Reports > Approval Flow. Admins only, own lazy chunk. The rules live in engine/approval-flow.js.
import * as React from 'react';
import { approvalFlowReport, approvalFlowExportRows } from '../engine/approval-flow.js';
import { exportReportCSV, exportReportPDF, printReportHTML } from '../utils/report-export.js';
import { SearchInput } from '../components/SearchInput.js';
import { Eyebrow, PageTitle } from '../components/PersonBadge.js';
import { Ph } from '../components/Ph.js';

const { useState, useMemo } = React;
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const FIELD = { padding: '8px 10px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5 };
const CARD = { background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 12, overflow: 'hidden' };
const exportBtn = (label, onClick, disabled, icon = 'download-simple') => h('button', { type: 'button', onClick, disabled,
  style: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: disabled ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
  h(Ph, { name: icon, size: 'sm' }), label);

export default function ApprovalFlowReport({ profiles, routing, staffAssignments, tempCoverage, patchByLoc, approverNames, superAdminIds, scopeLocs, scopePersonId, scopeLabel, onOpenPerson }) {
  const [query, setQuery] = useState('');
  const [groupId, setGroupId] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaveOut, setLeaveOut] = useState(false); // print and export only; the screen always shows everyone
  const report = useMemo(() => approvalFlowReport({ profiles, routing, staffAssignments, tempCoverage, patchByLoc, approverNames, superAdminIds, scopeLocs, scopePersonId }),
    [profiles, routing, staffAssignments, tempCoverage, patchByLoc, approverNames, superAdminIds, scopeLocs, scopePersonId]);
  const picked = report.groups.some(g => g.id === groupId) ? groupId : '';
  const q = query.trim().toLowerCase();
  // Search finds a person, or everyone a given approver decides for.
  const shown = useMemo(() => report.groups.filter(g => !picked || g.id === picked)
    .map(g => ({ ...g, people: q ? g.people.filter(p => [p.name, ...p.approvers].some(n => n.toLowerCase().includes(q))) : g.people }))
    .filter(g => g.people.length), [report, picked, q]);
  const shownCount = shown.reduce((n, g) => n + g.people.length, 0);

  const optional = report.groups.flatMap(g => g.people).filter(p => p.canLeaveOut).map(p => p.name);
  const filed = leaveOut ? shown.map(g => ({ ...g, people: g.people.filter(p => !p.canLeaveOut) })).filter(g => g.people.length) : shown;
  const filedCount = filed.reduce((n, g) => n + g.people.length, 0);
  const subtitle = () => `${scopeLabel} · ${filedCount} people · Generated ${new Date().toLocaleString()}`;
  const file = () => ({ filename: `time-off-approval-flow_${String(scopeLabel || 'all').replace(/[^A-Za-z0-9]+/g, '-')}`, ...approvalFlowExportRows(filed) });
  async function pdf() {
    setBusy(true);
    try { await exportReportPDF({ ...file(), title: 'Time Off Approval Flow', subtitle: subtitle() }); }
    finally { setBusy(false); }
  }
  const status = !report.peopleCount ? null
    : report.noApprover ? { tone: 'var(--crit)', text: `${report.noApprover} ${report.noApprover === 1 ? 'person has' : 'people have'} no approver. Set one in Settings > Teams.` }
    : report.fallbackCount ? { tone: 'var(--warn)', text: `Everyone has an approver. ${report.fallbackCount} ${report.fallbackCount === 1 ? 'uses' : 'use'} the default approver because none was set for them.` }
    : { tone: 'var(--good)', text: 'Everyone has an approver.' };

  return div({ 'data-approval-flow': '', style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div({ style: { minWidth: 0 } }, h(Eyebrow, null, 'Who approves whom'), h(PageTitle, null, 'Approval Flow'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2 } },
          'A request goes to the first approver. The others are backups and can also decide it. Owners are not listed.')),
      shownCount > 0 && div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        exportBtn('Print', () => printReportHTML({ title: 'Time Off Approval Flow', subtitle: subtitle(), ...file() }), !filedCount, 'printer'),
        exportBtn('Export CSV', () => exportReportCSV(file()), !filedCount), exportBtn(busy ? 'Generating PDF…' : 'PDF', pdf, busy || !filedCount))),
    status && div({ 'data-flow-status': '', style: { fontSize: 13, fontWeight: 700, color: status.tone } }, status.text),
    div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
      h(SearchInput, { type: 'text', value: query, onChange: e => setQuery(e.target.value), placeholder: 'Search a person or an approver…', 'aria-label': 'Search a person or an approver', style: { ...FIELD, width: 240, maxWidth: '100%' } }),
      h('select', { value: picked, onChange: e => setGroupId(e.target.value), 'aria-label': 'Group', style: FIELD },
        h('option', { value: '' }, 'All groups'), report.groups.map(g => h('option', { key: g.id, value: g.id }, g.label))),
      span({ style: { fontSize: 12, color: 'var(--text3)' } }, `${shownCount} ${shownCount === 1 ? 'person' : 'people'}`)),
    optional.length > 0 && h('label', { 'data-flow-leave-out': '', style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' } },
      h('input', { type: 'checkbox', checked: leaveOut, onChange: e => setLeaveOut(e.target.checked) }),
      `Leave ${new Intl.ListFormat('en', { type: 'conjunction' }).format(optional)} out when I print or export`),
    !shown.length && div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, q ? 'No matches.' : 'Nobody in this scope yet.'),
    shown.map(g => div({ key: g.id, 'data-flow-group': g.id, style: CARD },
      div({ style: { padding: '10px 14px', borderBottom: '.5px solid var(--bdr)', fontWeight: 800, fontSize: 13 } }, g.label,
        span({ style: { fontWeight: 600, color: 'var(--text3)' } }, ` · ${g.people.length}`)),
      // The approvers wrap under the name on a phone instead of running off the side.
      g.people.map((p, i) => div({ key: p.personId, 'data-flow-person': p.personId, style: { display: 'flex', flexWrap: 'wrap', gap: '4px 14px', alignItems: 'center', padding: '9px 14px', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
        div({ style: { flex: '1 1 200px', minWidth: 0 } },
          h('button', { type: 'button', onClick: () => onOpenPerson?.(p.personId), style: { background: 'none', border: 'none', padding: 0, font: 'inherit', fontSize: 12.5, fontWeight: 700, color: 'var(--text)', cursor: 'pointer', textAlign: 'left' } }, p.name),
          p.store && g.label !== p.store && div({ style: { fontSize: 11, color: 'var(--text3)' } }, p.store)),
        div({ style: { flex: '2 1 280px', minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: 12.5 } },
          p.approvers.length ? p.approvers.map((n, k) => span({ key: k, style: { color: k ? 'var(--text2)' : 'var(--text)', fontWeight: k ? 500 : 700 } },
            span({ style: { color: 'var(--text3)', fontWeight: 700, fontSize: 11 } }, `${k + 1}. `), n))
            : span({ style: { color: 'var(--crit)', fontWeight: 700 } }, 'No approver set'),
          p.fallback && span({ style: { fontSize: 11, color: 'var(--warn)', fontWeight: 700 } }, 'Default approver')))))),
  );
}
