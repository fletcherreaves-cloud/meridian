// @ts-nocheck
// ── Scheduled report email: kill switch + dry-run log (admin/owner) ─────────────────────────────────
// Lazy-loaded from the Reports Hub's My Reports tab, and only mounted for admin/owner. The switch is
// public.report_email_settings.sending_enabled (default OFF; RLS lets only admin/owner write it, so this
// screen is a convenience, not the gate). The log is public.report_email_runs: what the sender WOULD have
// emailed, as user id, report, period, attachment name and size. Never an address, a name or report data.
import * as React from 'react';
import { loadReportEmailSwitch, saveReportEmailSwitch, loadReportEmailRuns } from '../lib/supabase.js';
import { SENDING_OFF_LINE } from '../engine/report-email.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

const STATUS_TEXT = {
  would_send: 'Would send', sent: 'Sent', send_failed: 'Send failed', blocked_role: 'Blocked (role)', no_scope: 'No stores in scope',
  no_renderer: 'No renderer yet', no_recipient: 'No recipient', render_failed: 'Render failed',
};
const kb = (n) => (n == null ? '' : n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB');

export default function ReportEmailAdmin() {
  const { useState, useEffect } = React;
  const [sw, setSw] = useState(null);   // { enabled, known } | null while loading
  const [runs, setRuns] = useState(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let live = true;
    loadReportEmailSwitch().then(r => { if (live) setSw(r); });
    loadReportEmailRuns().then(r => { if (live) setRuns(r); });
    return () => { live = false; };
  }, []);

  const flip = async (next) => {
    if (next && !window.confirm('Turn report email sending ON? Scheduled reports will start going out by email.')) return;
    setMsg('');
    const r = await saveReportEmailSwitch(next);
    if (r.saved) setSw({ enabled: next, known: true }); else setMsg(r.error || 'Not saved');
  };

  const on = sw?.enabled === true;
  return div({ 'data-report-email-admin': '1', style: { borderTop: '1px solid var(--bdr)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 } },
    div({ style: { fontSize: '10px', fontWeight: 800, color: 'var(--text)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Scheduled email (admin and owner)'),
    div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
      span({ 'data-email-switch-state': on ? 'on' : 'off', style: { fontSize: '11px', fontWeight: 700, color: on ? 'var(--green, #10b981)' : 'var(--amber)' } },
        sw == null ? 'Loading…' : on ? 'Sending is ON' : SENDING_OFF_LINE),
      sw && h('button', { className: 'btn btn-sm', 'data-email-switch-toggle': '1', style: { fontSize: '10px' }, onClick: () => flip(!on) }, on ? 'Turn sending off' : 'Turn sending on'),
      msg && span({ style: { fontSize: '10px', color: 'var(--crit)' } }, msg)),
    div({ style: { fontSize: '10px', color: 'var(--text3)' } },
      'While sending is off, each report that comes due is recorded below instead of emailed: who it was for (user id), which report, the period, and the attachment name and size.'),
    runs == null ? div({ style: { fontSize: '11px', color: 'var(--text3)' } }, 'Loading the dry-run log…')
      : runs.length === 0 ? div({ style: { fontSize: '11px', color: 'var(--text3)' } }, 'Nothing recorded yet.')
      : div({ style: { overflowX: 'auto' } },
        h('table', { 'data-report-email-log': '1', style: { borderCollapse: 'collapse', fontSize: '10.5px', width: 'max-content', minWidth: '100%' } },
          h('thead', null, h('tr', { style: { textAlign: 'left', color: 'var(--text3)' } },
            ['Period', 'User id', 'Report', 'Result', 'Attachment', 'Size'].map(t => h('th', { key: t, style: { padding: '3px 10px 3px 0' } }, t)))),
          h('tbody', null, runs.map(r => h('tr', { key: r.id, style: { borderTop: '.5px solid var(--bdr)' } },
            h('td', { style: { padding: '3px 10px 3px 0' } }, r.period),
            h('td', { style: { padding: '3px 10px 3px 0', fontFamily: 'monospace' } }, String(r.user_id).slice(0, 8)),
            h('td', { style: { padding: '3px 10px 3px 0' } }, r.report_key),
            h('td', { style: { padding: '3px 10px 3px 0' } }, (STATUS_TEXT[r.status] || r.status) + (r.mode === 'dry_run' ? ' (dry run)' : '')),
            h('td', { style: { padding: '3px 10px 3px 0' } }, r.attachment_name || ''),
            h('td', { style: { padding: '3px 10px 3px 0' } }, kb(r.attachment_bytes))))))));
}
