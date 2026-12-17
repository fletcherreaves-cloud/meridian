// scripts/lib/report-email.mjs -- the scheduled "Email me weekly" sender (card req-1797366000009).
//
// SENDING IS OFF BY DEFAULT. The kill switch is public.report_email_settings.sending_enabled (per
// tenant, default false, only admin/owner can write it). While it is off -- or the row is missing, or
// the read fails -- every due subscription gets a DRY-RUN record in public.report_email_runs (user id,
// report, period, attachment name and size) and NOTHING else happens: the `mailer` argument is not
// referenced outside the single `sendingEnabled` branch below, which is what the tests spy on.
//
// Reused, not rewritten: postResend + gateRecipients (scripts/lib/resend-notify.mjs -- the sender every
// digest uses, including its owner-only recipient gate, which still applies on top of the kill
// switch), centralWeekday/centralHour semantics (count-window.mjs, via ctParts), the profiles/
// accessible_locs recipient lookup the digest + notification scripts use, and the canSeePanel gate the
// sidebar uses, evaluated for the RECIPIENT at send time, not the subscriber at subscribe time.
import {
  isDueNow, normalizeEmailSetting, scopeToLocs, clampToAccessible, recipientMayHaveReport,
  attachmentName, buildRunRecord, ctParts, runKeyFor,
} from '../../src/engine/report-email.js';
import { canSeePanel, normalizeOrgRoles, DEFAULT_ROLES } from '../../src/engine/permissions.js';

const CSV_CELL = (v) => (v == null ? '' : '"' + String(v).replace(/"/g, '""') + '"');

/** Builds the attachment bytes for a flat { title, subtitle, headers, rows } table. Same contract as
 *  src/utils/report-export.js (CSV with the UTF-8 BOM Excel needs; xlsx one sheet; jsPDF + autoTable). */
export async function buildAttachment(format, data, name) {
  const { title, subtitle, headers, rows } = data;
  if (format === 'csv') {
    const csv = [headers, ...rows].map(r => r.map(CSV_CELL).join(',')).join('\n');
    return { name, bytes: Buffer.byteLength('﻿' + csv, 'utf8'), content: Buffer.from('﻿' + csv, 'utf8') };
  }
  if (format === 'xlsx') {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, ...rows]), String(title || 'Report').slice(0, 31) || 'Report');
    const buf = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    return { name, bytes: buf.length, content: buf };
  }
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ orientation: headers.length > 6 ? 'landscape' : 'portrait' });
  doc.setFontSize(14); doc.text(String(title || 'Report'), 14, 16);
  if (subtitle) { doc.setFontSize(9); doc.setTextColor(120); doc.text(String(subtitle), 14, 22); }
  autoTable(doc, { head: [headers], body: rows, startY: subtitle ? 27 : 22, styles: { fontSize: 8 }, headStyles: { fillColor: [245, 188, 0], textColor: [20, 20, 20] } });
  const buf = Buffer.from(doc.output('arraybuffer'));
  return { name, bytes: buf.length, content: buf };
}

/** Role/override/hold inputs for canSeePanel, read the way the app reads them. `null` = could not be
 *  loaded, and the sender then fails CLOSED (nobody is sent anything). */
export async function loadAccessRules(supabase) {
  try {
    const rolesRes = await supabase.from('org_config').select('data').eq('key', 'org_roles').maybeSingle();
    const heldRes = await supabase.from('org_config').select('data').eq('key', 'globally_disabled_panels').maybeSingle();
    if (rolesRes.error || heldRes.error) return null;
    const roles = Array.isArray(rolesRes.data?.data) && rolesRes.data.data.length
      ? normalizeOrgRoles(rolesRes.data.data) : DEFAULT_ROLES;
    return { roles, globalList: Array.isArray(heldRes.data?.data) ? heldRes.data.data : [] };
  } catch { return null; }
}
async function loadOverrides(supabase, userId, role) {
  const { data, error } = await supabase.from('panel_access_overrides').select('*')
    .or(`and(scope_type.eq.user,scope_id.eq.${userId}),and(scope_type.eq.role,scope_id.eq.${role})`);
  if (error) return null;
  return data || [];
}

/**
 * One scheduled pass. Returns { sendingTenants, considered, records } and writes `records` to
 * report_email_runs. `mailer` is called ONLY for a tenant whose kill switch is on AND when
 * `forceDryRun` is not set.
 */
export async function runReportEmailSchedule({
  supabase, now = new Date(), renderers, mailer, forceDryRun = false, activeLocs = [], stateOf = () => null, groups = {},
  loadAccess = loadAccessRules, log = () => {},
}) {
  // 1. kill switch, per tenant. Anything other than an explicit true is OFF.
  const switchRes = await supabase.from('report_email_settings').select('tenant_id,sending_enabled');
  const on = new Set();
  if (!switchRes.error) for (const r of switchRes.data || []) if (r.sending_enabled === true) on.add(r.tenant_id);

  // 2. due subscriptions
  const subRes = await supabase.from('report_subscriptions').select('user_id,subs');
  if (subRes.error) { log('report_subscriptions unreadable: ' + subRes.error.message); return { sendingTenants: [...on], considered: 0, records: [] }; }
  const due = [];
  for (const row of subRes.data || []) {
    for (const sub of Array.isArray(row.subs) ? row.subs : []) {
      if (sub && sub.email && isDueNow(sub.email, now)) due.push({ userId: row.user_id, sub });
    }
  }
  if (!due.length) return { sendingTenants: [...on], considered: 0, records: [] };

  // 3. who they are + what they may see
  const ids = [...new Set(due.map(d => d.userId))];
  const profRes = await supabase.from('profiles').select('id,email,role,accessible_locs,tenant_id,disabled_at,merged_into').in('id', ids);
  const profiles = new Map((profRes.data || []).map(p => [p.id, p]));
  const access = await loadAccess(supabase);

  // 4. fire-once: skip subscriptions already recorded today
  const keys = due.map(d => runKeyFor(d.sub.id, now));
  const doneRes = await supabase.from('report_email_runs').select('user_id,run_key').in('run_key', keys);
  const done = new Set((doneRes.data || []).map(r => r.user_id + '|' + r.run_key));

  const records = [];
  const ct = ctParts(now);
  for (const { userId, sub } of due) {
    if (done.has(userId + '|' + runKeyFor(sub.id, now))) continue;
    const p = profiles.get(userId);
    const mk = (mode, status, attachment, detail) => records.push(buildRunRecord({ tenantId: p?.tenant_id, userId, sub, now, mode, status, attachment, detail }));
    const sendingEnabled = !forceDryRun && !!p && on.has(p.tenant_id);
    const mode = sendingEnabled ? 'live' : 'dry_run';
    if (!p || p.disabled_at || p.merged_into) { mk(mode, 'no_recipient', null, 'profile missing or disabled'); continue; }

    // RBAC at SEND time, for the recipient's own role. Fails closed.
    const overrides = access ? await loadOverrides(supabase, userId, p.role) : null;
    if (!access || overrides === null) { mk(mode, 'blocked_role', null, 'access rules unavailable, nothing sent'); continue; }
    const sees = (panel) => canSeePanel(panel, { roleId: p.role, userId, roles: access.roles, overrides, globalList: access.globalList });
    if (!recipientMayHaveReport(sub.report, sees)) { mk(mode, 'blocked_role', null, 'role cannot open this report'); continue; }

    const locs = clampToAccessible(scopeToLocs(sub.scope, { activeLocs, stateOf, groups }), { role: p.role, accessibleLocs: p.accessible_locs });
    if (!locs.length) { mk(mode, 'no_scope', null, 'no stores in the recipient\'s own scope'); continue; }

    const render = renderers[sub.report];
    if (!render) { mk(mode, 'no_renderer', null, 'no server-side renderer for this report yet'); continue; }
    let attachment;
    try {
      const data = await render({ supabase, locs, sub, now });
      attachment = await buildAttachment(normalizeEmailSetting(sub.email).format, data, attachmentName(sub.report, ct.date, normalizeEmailSetting(sub.email).format));
    } catch (e) { mk(mode, 'render_failed', null, String(e.message || e).slice(0, 200)); continue; }

    if (!sendingEnabled) { mk('dry_run', 'would_send', { name: attachment.name, bytes: attachment.bytes }, null); continue; }

    // ── the ONLY place a mail call can happen ──
    if (!p.email) { mk('live', 'no_recipient', null, 'no email on file'); continue; }
    const ok = await mailer({
      to: p.email, subject: `Meridian report: ${sub.label || sub.report}`,
      html: '<p>Your scheduled Meridian report is attached.</p>',
      attachments: [{ filename: attachment.name, content: attachment.content.toString('base64') }],
    });
    mk('live', ok ? 'sent' : 'send_failed', { name: attachment.name, bytes: attachment.bytes }, null);
  }

  if (records.length) {
    const { error } = await supabase.from('report_email_runs').upsert(records, { onConflict: 'user_id,run_key', ignoreDuplicates: true });
    if (error) log('report_email_runs write failed: ' + error.message);
  }
  return { sendingTenants: [...on], considered: due.length, records };
}
