// @ts-nocheck
// Time Off > Reports > Approvals, and the full "Coming up" list opened from the Approvals tab (owner, 2027-01-01). Admins only,
// own lazy chunk. The rules live in engine/time-off-approvals.js; the decision log is admin-only in the database.
import * as React from 'react';
import { upcomingTimeOff, approvalsByRequest, approvalsReport, approvalsExportRows } from '../engine/time-off-approvals.js';
import { loadTimeOffDecisionLog } from '../lib/supabase.js';
import { exportReportCSV, exportReportPDF, printReportHTML } from '../utils/report-export.js';
import { SearchInput } from '../components/SearchInput.js';
import { Eyebrow, PageTitle, StatusPill } from '../components/PersonBadge.js';
import { Ph } from '../components/Ph.js';

const { useState, useMemo, useEffect } = React;
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const FIELD = { padding: '8px 10px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5 };
const CARD = { background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 12, overflow: 'hidden' };
const EMPTY = { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' };
const ONE_LINE = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const LOG_FAILED = 'The names of who approved could not be loaded. Refresh to try again.';
const when = iso => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const monthOf = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const matches = (q, ...parts) => !q || parts.some(p => String(p || '').toLowerCase().includes(q));
const fileBtn = (icon, label, onClick, disabled) => h('button', { type: 'button', onClick, disabled,
  style: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: disabled ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
  h(Ph, { name: icon, size: 'sm' }), label);
const dot = color => span({ style: { width: 9, height: 9, borderRadius: '50%', background: color, flexShrink: 0 } });
const openName = (name, onClick) => h('button', { type: 'button', onClick,
  style: { background: 'none', border: 'none', padding: 0, font: 'inherit', fontSize: 12.5, fontWeight: 700, color: 'var(--text)', cursor: 'pointer', textAlign: 'left', minWidth: 0, ...ONE_LINE } }, name);

function useDecisionLog() {
  const [state, setState] = useState({ log: [], loading: true, failed: false });
  useEffect(() => {
    let live = true;
    loadTimeOffDecisionLog().then(log => { if (live) setState({ log: log || [], loading: false, failed: !log }); });
    return () => { live = false; };
  }, []);
  return state;
}

/** The body of the "Coming up" popup: everyone with time off ahead, by month, with who approved it. */
export function UpcomingList({ requests, today, nameOf, storeOf, typeOf, colorOf, rangeOf, onOpenPerson }) {
  const [query, setQuery] = useState('');
  const { log, loading, failed } = useDecisionLog();
  const by = useMemo(() => approvalsByRequest(log), [log]);
  const all = useMemo(() => upcomingTimeOff(requests, today), [requests, today]);
  const q = query.trim().toLowerCase();
  const shown = all.filter(r => matches(q, nameOf(r.personId), storeOf(r.loc), typeOf(r.bucket)));
  const months = [...new Set(shown.map(r => monthOf(r.startDate)))];
  return div({ 'data-upcoming-all': '', style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 14 } },
    h(SearchInput, { type: 'text', value: query, onChange: e => setQuery(e.target.value), placeholder: 'Search a person, store or type…', 'aria-label': 'Search coming up', style: { ...FIELD, width: '100%' } }),
    failed && div({ style: { fontSize: 12, color: 'var(--warn)' } }, LOG_FAILED),
    !shown.length && div({ style: EMPTY }, q ? 'No matches.' : 'Nobody has time off coming up.'),
    months.map(m => div({ key: m, style: { display: 'flex', flexDirection: 'column', gap: 6 } },
      div({ style: { fontSize: 12, fontWeight: 800, color: 'var(--text2)' } }, m),
      shown.filter(r => monthOf(r.startDate) === m).map(r => {
        const who = by.get(r.id)?.approverId;
        return div({ key: r.id, 'data-upcoming-row': r.id, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', borderRadius: 9, background: 'var(--surf2)' } },
          dot(colorOf(r.bucket)),
          div({ style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 } },
            openName(nameOf(r.personId), () => onOpenPerson?.(r.personId)),
            span({ style: { fontSize: 12, color: 'var(--text2)' } }, `${typeOf(r.bucket)} · ${rangeOf(r)}`),
            span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, storeOf(r.loc) + (r.status !== 'approved' || loading || failed ? '' : ` · ${who ? `Approved by ${nameOf(who)}` : 'Approver not recorded'}`))),
          h(StatusPill, { label: r.status === 'approved' ? 'Approved' : 'Waiting', tone: r.status === 'approved' ? 'good' : 'warn' }));
      }))));
}

const COLS = '1.3fr 1.2fr .8fr 1.5fr .5fr 1.2fr 1.4fr .9fr';

export default function ApprovalsReport({ requests, scopeLocs, scopePersonId, scopeLabel, nameOf, storeOf, typeOf, colorOf, rangeOf, dateOf, onOpenPerson }) {
  const { log, loading, failed } = useDecisionLog();
  const [query, setQuery] = useState('');
  const [approver, setApprover] = useState('');
  const [type, setType] = useState('');
  const [busy, setBusy] = useState(false);
  const report = useMemo(() => approvalsReport({ requests, log, scopeLocs, scopePersonId }), [requests, log, scopeLocs, scopePersonId]);
  const approvers = useMemo(() => [...new Set(report.rows.map(r => r.approverId).filter(Boolean))].sort((a, b) => nameOf(a).localeCompare(nameOf(b))), [report, nameOf]);
  const types = useMemo(() => [...new Set(report.rows.map(r => r.bucket))], [report]);
  const q = query.trim().toLowerCase();
  const shown = report.rows.filter(r => (!approver || r.approverId === approver) && (!type || r.bucket === type)
    && matches(q, nameOf(r.personId), storeOf(r.loc), r.approverId && nameOf(r.approverId)));
  const file = () => approvalsExportRows(shown, { nameOf, storeOf, typeOf, whenOf: when, dateOf });
  const subtitle = () => `${scopeLabel} · ${shown.length} ${shown.length === 1 ? 'approval' : 'approvals'} · Generated ${new Date().toLocaleString()}`;
  const filename = `time-off-approvals_${String(scopeLabel || 'all').replace(/[^A-Za-z0-9]+/g, '-')}`;
  async function pdf() {
    setBusy(true);
    try { await exportReportPDF({ filename, title: 'Time Off Approvals', subtitle: subtitle(), ...file() }); } finally { setBusy(false); }
  }
  const pick = (label, value, set, options, all) => h('select', { value, onChange: e => set(e.target.value), 'aria-label': label, style: FIELD },
    h('option', { value: '' }, all), options.map(([id, text]) => h('option', { key: id, value: id }, text)));
  const head = t => span({ key: t, style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } }, t);
  const cell = (t, style) => span({ style: { fontSize: 12, color: 'var(--text2)', ...ONE_LINE, ...style } }, t);
  return div({ 'data-approvals-report': '', style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div({ style: { minWidth: 0 } }, h(Eyebrow, null, 'Who approved what'), h(PageTitle, null, 'Approvals'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2 } }, 'Every approved request, newest approval first, with who approved it and when.')),
      shown.length > 0 && !loading && div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        fileBtn('printer', 'Print', () => printReportHTML({ title: 'Time Off Approvals', subtitle: subtitle(), ...file() })),
        fileBtn('download-simple', 'Export CSV', () => exportReportCSV({ filename, ...file() })),
        fileBtn('download-simple', busy ? 'Generating PDF…' : 'PDF', pdf, busy))),
    div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
      h(SearchInput, { type: 'text', value: query, onChange: e => setQuery(e.target.value), placeholder: 'Search a person, store or approver…', 'aria-label': 'Search approvals', style: { ...FIELD, width: 250, maxWidth: '100%' } }),
      pick('Approved by', approver, setApprover, approvers.map(id => [id, nameOf(id)]), 'Any approver'),
      pick('Type', type, setType, types.map(t => [t, typeOf(t)]), 'Any type'),
      span({ style: { fontSize: 12, color: 'var(--text3)' } }, `${shown.length} ${shown.length === 1 ? 'approval' : 'approvals'}`)),
    failed && div({ style: { fontSize: 12, color: 'var(--warn)' } }, LOG_FAILED),
    loading ? div({ style: EMPTY }, 'Loading approvals…')
      : !shown.length ? div({ style: EMPTY }, q || approver || type ? 'No matches.' : 'No approvals in this scope yet.')
      : div({ style: CARD }, div({ style: { overflowX: 'auto' } }, div({ style: { minWidth: 920 } },
        div({ style: { display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '9px 14px', borderBottom: '.5px solid var(--bdr)' } },
          ['Name', 'Store', 'Type', 'Dates', 'Days', 'Approved by', 'Approved', 'Status'].map(head)),
        shown.map((r, i) => div({ key: r.id, 'data-approval-row': r.id, style: { display: 'grid', gridTemplateColumns: COLS, gap: 10, alignItems: 'center', padding: '9px 14px', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
          openName(nameOf(r.personId), () => onOpenPerson?.(r.personId)),
          cell(storeOf(r.loc)),
          span({ style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text2)' } }, dot(colorOf(r.bucket)), typeOf(r.bucket)),
          cell(rangeOf(r)), cell(r.days ?? ''),
          cell(r.approverId ? nameOf(r.approverId) : 'Not recorded', { fontWeight: 700, color: 'var(--text)' }),
          cell(r.approvedAt ? when(r.approvedAt) : ''),
          span(null, h(StatusPill, { label: r.status === 'cancelled' ? 'Cancelled later' : 'Approved', tone: r.status === 'cancelled' ? 'muted' : 'good' }))))))));
}
