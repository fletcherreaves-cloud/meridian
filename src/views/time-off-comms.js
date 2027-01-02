// @ts-nocheck
// Time Off > Communications -- the communication console (owner ask 2026-12-21: "Need a communication console, i suppose
// to make this easiest to manage and maintain"). Lazy-loaded from time-off.js, admins only.
//
// Three views:
//   Needs attention -- every address whose latest email failed, bounced or was marked spam (and every flagged address),
//                      and invites running out with no reminders left, each with the fix right there: Fix email,
//                      Send again / Re-invite, Clear flag.
//   Email log       -- every email the app sent (invites, reminders, sign-in links, Time Off notices, announcements,
//                      the admin summary): search by name or email, filter by kind / status / store / window.
//   Settings        -- the standing message on invite emails, with a preview; automated reminder days (default 4 days before the 7-day link expires, 2 days before, last day),
//                      reminders on/off, the 8am summary on/off and who gets it, and the weekly coverage email's low-balance
//                      line and extra recipients. Super admins edit; other admins read.
// What decides who is due / what needs attention is src/engine/time-off-comms.js -- the same code the overnight reminder
// job and the 8am summary run, so this tab and those emails can never disagree.
import * as React from 'react';
import { SearchInput } from '../components/SearchInput.js';
import { supabase, changePendingInviteEmail, writeTimeOffAuditLog } from '../lib/supabase.js';
import { sendStagedInvite } from '../lib/staged-invite-send.js';
import {
  loadEmailLog, loadEmailSuppressions, clearEmailSuppression, loadCommSettings, saveCommSettings, loadInviteReminderRows, fixInviteEmail,
} from '../lib/time-off-comms-data.js';
import {
  summarizeEmailLog, commNeedsAttention, planInviteReminders, buildPersonResolver, filterEmailLog, failureReason, isTextAlertAddress,
  normalizeReminderDays, describeReminderSchedule, reminderDayLabel, KIND_LABELS, STATUS_LABELS, EMAIL_KINDS, EMAIL_STATUSES,
  statusTone, normEmail, DAY_MS, MAX_REMINDER_DAY,
} from '../engine/time-off-comms.js';
import { receivesCoverageDigest, normalizeLowBalanceDays, MAX_LOW_BALANCE_DAYS } from '../engine/time-off-digest.js';
import { Avatar, StatusPill, PageTitle, SegmentedPills, AlertBanner } from '../components/PersonBadge.js';
import { ModalShell } from '../components/ModalShell.js';
import { TimeOffOverlay } from '../components/TimeOffOverlay.js';
import { InviteMessageField, InviteContactSettings } from './time-off-invite-tools.js';
import { sName, unpadLoc } from '../constants.js';

const { useState, useEffect, useMemo, useCallback } = React;
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', { type: 'button', ...p }, ...c);

const fmtWhen = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h12' });
};
const storeLabel = (loc) => (loc ? sName(unpadLoc(loc)) : '');
const smallBtn = (primary = false) => ({
  padding: '5px 10px', borderRadius: 6, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
  border: primary ? 'none' : '.5px solid var(--bdr)', background: primary ? 'var(--accent,#f5bc00)' : 'transparent', color: primary ? '#000' : 'var(--text)',
});
const muted = { fontSize: 11.5, color: 'var(--text3)' };
const card = { border: '.5px solid var(--bdr)', borderRadius: 10, background: 'var(--surf)' };

export function isTimeOffSuperAdmin(me, admins = []) {
  if (!me) return false;
  if (me.role === 'admin' || me.role === 'owner') return true;
  return admins.some(a => a.personId === me.id && a.superAdmin);
}

const WINDOWS = [
  { id: '1', label: '24 hours', ms: DAY_MS }, { id: '7', label: '7 days', ms: 7 * DAY_MS },
  { id: '30', label: '30 days', ms: 30 * DAY_MS }, { id: 'all', label: 'All', ms: null },
];

export function AdminCommunicationsTab({ me, admins = [], profiles = [], roster = [], pendingInvites = [], lastLogins = {}, onChanged }) {
  const [view, setView] = useState('attention');
  const [loading, setLoading] = useState(true);
  const [logRows, setLogRows] = useState([]);
  const [sups, setSups] = useState([]);
  const [settings, setSettings] = useState(null);
  const [reminderRows, setReminderRows] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [fixing, setFixing] = useState(null);   // { email, profileId, name }
  const [busy, setBusy] = useState(null);
  const superAdmin = isTimeOffSuperAdmin(me, admins);

  const load = useCallback(async () => {
    setLoading(true);
    const [log, sp, st, rr] = await Promise.all([
      loadEmailLog({ sinceIso: new Date(Date.now() - 90 * DAY_MS).toISOString() }),
      superAdmin ? loadEmailSuppressions() : Promise.resolve({ rows: [], error: null }),
      loadCommSettings(), loadInviteReminderRows(),
    ]);
    setLogRows(log.rows); setSups(sp.rows); setSettings(st.settings); setReminderRows(rr.rows);
    setLoadError(log.error || st.error || rr.error || null);
    setLoading(false);
  }, [superAdmin]);
  useEffect(() => { load(); }, [load]);

  const resolve = useMemo(() => buildPersonResolver({ roster, profiles, pendingInvites }), [roster, profiles, pendingInvites]);
  // auth.users last sign-in, keyed by email, from the same time-off-last-logins read the Users tab already makes.
  const accounts = useMemo(() => {
    const m = new Map();
    for (const p of profiles) if (p.email && p.id in lastLogins) m.set(normEmail(p.email), { id: p.id, lastSignInAt: lastLogins[p.id] || null });
    return m;
  }, [profiles, lastLogins]);
  const now = Date.now();
  const plan = useMemo(() => planInviteReminders({
    invites: reminderRows, accounts, suppressed: new Set(sups.filter(s => !s.clearedAt).map(s => s.email)),
    reminderDays: settings?.reminderDays, enabled: settings?.remindersEnabled !== false, now,
  }), [reminderRows, accounts, sups, settings]);
  const summary = useMemo(() => summarizeEmailLog(logRows, { now }), [logRows]);
  const attention = useMemo(() => commNeedsAttention({ logRows, suppressions: sups, inviteStates: plan.states, profiles, now }), [logRows, sups, plan, profiles]);
  const inviteByEmail = useMemo(() => new Map(pendingInvites.map(i => [normEmail(i.email), i])), [pendingInvites]);

  async function reinvite(email) {
    const inv = inviteByEmail.get(normEmail(email));
    if (!inv) { setMsg({ tone: 'warn', text: `No staged invite for ${email}; invite them from Users.` }); return; }
    setBusy(email);
    // grantAdmin is left off on purpose: the account already exists, and re-running the grant could change an admin's tier.
    const r = await sendStagedInvite(supabase, { ...inv, grantAdmin: false }, { pauseMs: 0 });
    setBusy(null);
    setMsg({ tone: r.ok ? 'good' : 'crit', text: r.ok ? `Fresh sign-in link sent to ${email}.` : r.msg });
    if (r.ok) { await load(); onChanged && onChanged(); }
  }
  async function clearFlag(email) {
    setBusy(email);
    const r = await clearEmailSuppression(email);
    setBusy(null);
    setMsg({ tone: r.error ? 'crit' : 'good', text: r.error ? `Could not clear: ${r.error}` : `${email} is no longer flagged. Reminders will go to it again.` });
    await load();
  }

  const viewOptions = [
    { id: 'attention', label: 'Needs attention', sub: String(attention.problems.length + attention.expiring.length + attention.expired.length) },
    { id: 'log', label: 'Email log', sub: `${logRows.length} in 90 days` },
    { id: 'settings', label: 'Settings', sub: settings ? describeReminderSchedule(settings.remindersEnabled ? settings.reminderDays : []) : '' },
  ];

  return div({ 'data-timeoff-comms': true, style: { display: 'flex', flexDirection: 'column', gap: 12 } },
    div(null,
      h(PageTitle, null, 'Communications'),
      div({ style: muted }, 'Every email Time Off sends, what happened to it, and the automated invite reminders.')),
    loadError && h(AlertBanner, { tone: 'warn', label: 'Not fully set up yet' },
      `The email log could not be read (${loadError}). The database step for the communication console may not be applied yet.`),
    msg && h(AlertBanner, { tone: msg.tone === 'good' ? 'info' : msg.tone === 'crit' ? 'crit' : 'warn', label: msg.text, onClick: () => setMsg(null), title: 'Dismiss' }),
    // Last 24 hours, the same four numbers the 8am summary leads with.
    div({ 'data-comms-24h': true, style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
      [['Sent, last 24 hours', summary.attempted, 'muted'], ['Delivered', summary.delivered, 'good'], ['Not confirmed yet', summary.pending, 'muted'], ['Failed', summary.failed, summary.failed ? 'crit' : 'muted']]
        .map(([label, n, tone]) => div({ key: label, style: { ...card, padding: '8px 12px', minWidth: 110 } },
          div({ style: { fontSize: 20, fontWeight: 800, color: tone === 'crit' ? 'var(--crit)' : 'var(--text)', fontVariantNumeric: 'tabular-nums' } }, n),
          div({ style: muted }, label)))),
    h(SegmentedPills, { options: viewOptions, value: view, onChange: setView }),
    loading ? div({ style: { padding: 24, textAlign: 'center', ...muted } }, 'Loading…')
      : view === 'attention' ? h(NeedsAttention, { attention, plan, settings, resolve, busy, superAdmin, onFix: setFixing, onReinvite: reinvite, onClear: clearFlag, inviteByEmail })
      : view === 'log' ? h(EmailLogView, { rows: logRows, resolve })
      : h(CommSettingsView, { settings, superAdmin, admins, profiles, onSaved: async (t) => { setMsg({ tone: 'good', text: t }); await load(); } }),
    fixing && h(FixEmailModal, { target: fixing, accounts, inviteByEmail, onClose: () => setFixing(null),
      onDone: async (t) => { setFixing(null); setMsg({ tone: 'good', text: t }); await load(); onChanged && onChanged(); } }),
  );
}

function PersonCell({ name, email, loc }) {
  return div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
    h(Avatar, { name: name || email, size: 30 }),
    div({ style: { minWidth: 0 } },
      div({ style: { fontSize: 13, fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis' } }, name || email),
      div({ style: { ...muted, overflow: 'hidden', textOverflow: 'ellipsis' } }, [email, storeLabel(loc)].filter(Boolean).join(' · '))));
}

function NeedsAttention({ attention, plan, settings, resolve, busy, superAdmin, onFix, onReinvite, onClear, inviteByEmail }) {
  const out = [...attention.expiring, ...attention.expired];
  const waiting = plan.enabled ? plan.due.length : 0;
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div({ style: muted },
      settings?.remindersEnabled === false ? 'Automated reminders are off (Settings).'
        : `Automated reminders: ${describeReminderSchedule(settings?.reminderDays)}.` + (waiting ? ` ${waiting} due now; they go out in the next daytime run.` : '')),
    div({ style: { fontSize: 13, fontWeight: 800 } }, `Failed, bounced or marked spam (${attention.problems.length})`),
    !attention.problems.length ? div({ style: { ...card, padding: 14, ...muted } }, 'Nothing failed in the last 14 days.')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, attention.problems.map((p, i) => {
          const who = resolve(p.email, p.profileId);
          return div({ key: p.email, 'data-comms-problem': p.email, style: { ...card, padding: 10, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', background: i % 2 ? 'var(--surf2)' : 'var(--surf)' } },
            div({ style: { flex: '1 1 220px', minWidth: 0 } }, h(PersonCell, { name: who.name, email: p.email, loc: p.loc || who.loc })),
            div({ style: { flex: '2 1 240px', minWidth: 0 } },
              div({ style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
                h(StatusPill, { label: STATUS_LABELS[p.status] || p.status, tone: 'crit' }),
                p.suppressed && h(StatusPill, { label: 'No more reminders', tone: 'warn', title: 'Automated reminders skip this address until it is fixed or cleared' }),
                p.kind && span({ style: muted }, KIND_LABELS[p.kind] || p.kind),
                span({ style: muted }, fmtWhen(p.at))),
              div({ style: { fontSize: 11.5, color: 'var(--text2)', marginTop: 3, wordBreak: 'break-word' } }, failureReason(p))),
            div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              !isTextAlertAddress(p.email) && btn({ style: smallBtn(true), onClick: () => onFix({ email: p.email, profileId: p.profileId || who.personId, name: who.name }) }, 'Fix email'),
              inviteByEmail.has(p.email) && p.status === 'failed' && btn({ style: smallBtn(), disabled: busy === p.email, onClick: () => onReinvite(p.email) }, busy === p.email ? 'Sending…' : 'Send again'),
              p.suppressed && superAdmin && btn({ style: smallBtn(), disabled: busy === p.email, onClick: () => onClear(p.email), title: 'The address is fine after all (e.g. the mailbox was full)' }, 'Clear flag')));
        })),
    div({ style: { fontSize: 13, fontWeight: 800, marginTop: 4 } }, `Invites running out with no reminders left (${out.length})`),
    !out.length ? div({ style: { ...card, padding: 14, ...muted } }, 'None. Everyone invited either signed in or still has reminders coming.')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, out.map((x, i) => {
          const who = resolve(x.email, null);
          const expired = x.status === 'expired';
          return div({ key: x.email, 'data-comms-expiring': x.email, style: { ...card, padding: 10, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', background: i % 2 ? 'var(--surf2)' : 'var(--surf)' } },
            div({ style: { flex: '1 1 220px', minWidth: 0 } }, h(PersonCell, { name: who.name || x.invite?.stagedName, email: x.email, loc: who.loc || x.invite?.stagedLoc })),
            div({ style: { flex: '2 1 240px', minWidth: 0, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
              h(StatusPill, { label: expired ? 'Link expired' : 'Expiring', tone: expired ? 'crit' : 'warn' }),
              span({ style: muted }, `${expired ? 'Expired' : 'Expires'} ${fmtWhen(x.linkExpiresAt)} · never signed in · ${x.offsetsSent?.length || 0} reminder${x.offsetsSent?.length === 1 ? '' : 's'} sent`)),
            div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              btn({ style: smallBtn(true), disabled: busy === x.email, onClick: () => onReinvite(x.email), title: 'Sends a fresh 7-day link and starts the reminder schedule again' }, busy === x.email ? 'Sending…' : 'Re-invite'),
              btn({ style: smallBtn(), onClick: () => onFix({ email: x.email, profileId: who.personId, name: who.name }) }, 'Fix email')));
        })),
  );
}

function EmailLogView({ rows, resolve }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [status, setStatus] = useState('all');
  const [loc, setLoc] = useState('all');
  const [win, setWin] = useState('7');
  const now = Date.now();
  const locs = useMemo(() => [...new Set(rows.map(r => r.loc || resolve(r.recipientEmail, r.profileId).loc).filter(Boolean).map(l => unpadLoc(l)))].sort((a, b) => storeLabel(a).localeCompare(storeLabel(b))), [rows, resolve]);
  const filtered = useMemo(() => filterEmailLog(rows, { query, kind, status, loc, sinceMs: WINDOWS.find(w => w.id === win)?.ms ?? null, now, resolve }),
    [rows, query, kind, status, loc, win, resolve]);
  const shown = filtered.slice(0, 400);
  const sel = { padding: '7px 8px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12 };
  const th = { textAlign: 'left', padding: '7px 10px', fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', whiteSpace: 'nowrap', borderBottom: '.5px solid var(--bdr)' };
  const td = { padding: '7px 10px', fontSize: 12, color: 'var(--text)', verticalAlign: 'top' };
  return div({ 'data-comms-log': true, style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
      h(SearchInput, { value: query, onChange: e => setQuery(e.target.value), placeholder: 'Search name, email or subject', 'aria-label': 'Search the email log',
        style: { ...sel, flex: '1 1 200px', minWidth: 0 } }),
      h('select', { value: kind, onChange: e => setKind(e.target.value), style: sel, 'aria-label': 'Kind' },
        h('option', { value: 'all' }, 'All kinds'), EMAIL_KINDS.map(k => h('option', { key: k, value: k }, KIND_LABELS[k]))),
      h('select', { value: status, onChange: e => setStatus(e.target.value), style: sel, 'aria-label': 'Status' },
        h('option', { value: 'all' }, 'All statuses'), h('option', { value: 'problem' }, 'Problems only'),
        EMAIL_STATUSES.map(s => h('option', { key: s, value: s }, STATUS_LABELS[s]))),
      h('select', { value: loc, onChange: e => setLoc(e.target.value), style: sel, 'aria-label': 'Store' },
        h('option', { value: 'all' }, 'All stores'), locs.map(l => h('option', { key: l, value: l }, storeLabel(l))))),
    div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      WINDOWS.map(w => btn({ key: w.id, onClick: () => setWin(w.id), style: { ...smallBtn(win === w.id), borderRadius: 999 } }, w.label)),
      span({ style: { ...muted, marginLeft: 'auto' } }, filtered.length > shown.length ? `Showing ${shown.length} of ${filtered.length}` : `${filtered.length} email${filtered.length === 1 ? '' : 's'}`)),
    !shown.length ? div({ style: { ...card, padding: 14, ...muted } }, 'No emails match.')
      : div({ style: { ...card, overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', minWidth: 760 } },
            h('thead', null, h('tr', null, ['When', 'Person', 'Store', 'Kind', 'Subject', 'Status', 'Updated', 'Detail'].map(c => h('th', { key: c, style: th }, c)))),
            h('tbody', null, shown.map((r, i) => {
              const who = resolve(r.recipientEmail, r.profileId);
              return h('tr', { key: r.id, 'data-comms-log-row': r.id, style: { background: i % 2 ? 'var(--surf2)' : 'transparent' } },
                h('td', { style: { ...td, whiteSpace: 'nowrap' } }, fmtWhen(r.createdAt)),
                h('td', { style: td }, div({ style: { fontWeight: 700 } }, who.name || r.recipientEmail), who.name && div({ style: muted }, r.recipientEmail)),
                h('td', { style: { ...td, whiteSpace: 'nowrap' } }, storeLabel(r.loc || who.loc)),
                h('td', { style: { ...td, whiteSpace: 'nowrap' } }, KIND_LABELS[r.kind] || r.kind),
                h('td', { style: { ...td, maxWidth: 260 } }, r.subject),
                h('td', { style: td }, h(StatusPill, { label: STATUS_LABELS[r.status] || r.status, tone: statusTone(r.status) })),
                h('td', { style: { ...td, whiteSpace: 'nowrap', color: 'var(--text3)' } }, fmtWhen(r.statusAt)),
                h('td', { style: { ...td, color: 'var(--text2)', maxWidth: 260, wordBreak: 'break-word' } }, r.error));
            })))),
  );
}

function CommSettingsView({ settings, superAdmin, admins, profiles, onSaved }) {
  const [draft, setDraft] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { setDraft(settings); }, [settings]);
  if (!draft) return null;
  const ro = !superAdmin;
  const days = normalizeReminderDays(draft.reminderDays);
  const toggleDay = d => setDraft(s => ({ ...s, reminderDays: days.includes(d) ? days.filter(x => x !== d) : [...days, d] }));
  // Summary candidates: admin / owner accounts and Time Off admins.
  const adminIds = new Set(admins.map(a => a.personId));
  const candidates = profiles.filter(p => p.role === 'admin' || p.role === 'owner' || adminIds.has(p.id))
    .map(p => ({ id: p.id, name: p.name && !String(p.name).includes('@') ? p.name : p.email, email: p.email, role: p.role, positionTag: p.position_tag || null }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const recip = new Set(draft.summaryRecipientIds || []);
  // Weekly coverage email: GMs and above get it by role, so only the other candidates need picking.
  const weekly = new Set(draft.coverageExtraRecipientIds || []);
  const approvalTo = new Set(draft.approvalEmailIds || []);
  const weeklyCandidates = candidates.filter(c => !receivesCoverageDigest(c.role, c.positionTag));
  const personLabel = c => span(null, span({ style: { fontWeight: 700 } }, c.name), c.email && c.name !== c.email ? span({ style: muted }, `  ${c.email}`) : null);
  async function save() {
    setSaving(true); setErr(null);
    const r = await saveCommSettings({ ...draft, reminderDays: days });
    setSaving(false);
    if (r.error) setErr(r.error); else onSaved('Communication settings saved.');
  }
  const section = (title, sub, ...kids) => div({ style: { ...card, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 } },
    div(null, div({ style: { fontSize: 13.5, fontWeight: 800 } }, title), sub && div({ style: muted }, sub)), ...kids);
  const check = (checked, onChange, label, key) => h('label', { key, style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: ro ? 'default' : 'pointer' } },
    h('input', { type: 'checkbox', checked, disabled: ro, onChange }), label);
  return div({ 'data-comms-settings': true, style: { display: 'flex', flexDirection: 'column', gap: 12 } },
    ro && h(AlertBanner, { tone: 'info', label: 'Only a Time Off super admin can change these settings.' }),
    section('Invite email',
      'What people get when you invite them. A message here is added to every invite and reminder. You can change it for one batch when you send it.',
      h(InviteMessageField, { id: 'comms-invite-message', label: 'Message on every invite (optional)', value: draft.inviteMessage || '', disabled: ro,
        onChange: v => setDraft(s => ({ ...s, inviteMessage: v })), hint: 'Leave blank to send the email without a message.' })),
    section('Heads-up email and contact',
      'The heads-up is for you to copy and send from your own email before invites go out. Time Off does not send it. The name and address also go on the "Questions getting started?" line of every Time Off invite.',
      h(InviteContactSettings, { disabled: ro, onSaved })),
    section('Automated invite reminders',
      'For anyone invited who has not signed in. Each reminder sends a fresh sign-in link. Sign-in links last 7 days; days are counted back from the first invite link expiring. Reminders stop after the last one, when the person signs in, or if their address bounced.',
      check(!!draft.remindersEnabled, e => setDraft(s => ({ ...s, remindersEnabled: e.target.checked })), 'Send reminders automatically', 'on'),
      div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', opacity: draft.remindersEnabled ? 1 : 0.5 } },
        Array.from({ length: MAX_REMINDER_DAY + 1 }, (_, i) => MAX_REMINDER_DAY - i).map(d => btn({
          key: d, disabled: ro || !draft.remindersEnabled, onClick: () => toggleDay(d), 'data-reminder-day': d, 'aria-pressed': days.includes(d),
          style: { ...smallBtn(days.includes(d)), borderRadius: 999, padding: '6px 12px' } }, reminderDayLabel(d)))),
      div({ style: muted }, draft.remindersEnabled ? `Reminders go: ${describeReminderSchedule(days)}. Sent during the day, spread out to stay under the sign-in email limit.` : 'Off: no automated reminders will be sent.')),
    section('Daily email summary',
      'Each morning at 8am Central: what went out in the last 24 hours, what was delivered, what failed and why, and invites running out with no reminders left.',
      check(!!draft.summaryEnabled, e => setDraft(s => ({ ...s, summaryEnabled: e.target.checked })), 'Send the daily summary', 'on'),
      div({ style: { fontSize: 12, fontWeight: 700 } }, 'Who gets it'),
      !candidates.length ? div({ style: muted }, 'No admins found.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, candidates.map(c => check(recip.has(c.id), () => setDraft(s => {
            const next = new Set(s.summaryRecipientIds || []);
            next.has(c.id) ? next.delete(c.id) : next.add(c.id);
            return { ...s, summaryRecipientIds: [...next] };
          }), personLabel(c), c.id))),
      !recip.size && draft.summaryEnabled && div({ style: { fontSize: 11.5, color: 'var(--warn,#b26b00)' } }, 'Nobody is picked, so no summary will be sent.')),
    draft.approvalEmailsReady && section('Approval emails',
      'An email each time a request is approved: who it is for, the dates, the type and who approved it. Nobody is emailed about an approval they made themselves.',
      !candidates.length ? div({ style: muted }, 'No admins found.')
        : div({ 'data-comms-approval-emails': true, style: { display: 'flex', flexDirection: 'column', gap: 6 } }, candidates.map(c => check(approvalTo.has(c.id), () => setDraft(s => {
            const next = new Set(s.approvalEmailIds || []);
            next.has(c.id) ? next.delete(c.id) : next.add(c.id);
            return { ...s, approvalEmailIds: [...next] };
          }), personLabel(c), c.id)))),
    section('Weekly coverage email',
      'Mondays at 8am Central: requests waiting, who is off this week and next, overlaps and low balances. GMs get their store; Area Supervisors, OMs, DOs and VPs get one roll-up of their stores. Each person can turn it off in their own Time Off notification settings.',
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, flexWrap: 'wrap' } }, 'List someone as low when they have under',
        h('input', { id: 'comms-low-balance-days', type: 'number', min: 0, max: MAX_LOW_BALANCE_DAYS, step: 0.5, disabled: ro, value: draft.lowBalanceDays ?? '',
          onChange: e => setDraft(s => ({ ...s, lowBalanceDays: e.target.value })),
          style: { width: 70, padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
        'days of PTO or vacation left'),
      div({ style: muted }, normalizeLowBalanceDays(draft.lowBalanceDays) === 0 ? 'Set to 0: low balances are left out of the email.' : 'Set to 0 to leave low balances out.'),
      div({ style: { fontSize: 12, fontWeight: 700 } }, 'Also send it to'),
      !weeklyCandidates.length ? div({ style: muted }, 'No other admins found.')
        : div({ 'data-comms-weekly-extra': true, style: { display: 'flex', flexDirection: 'column', gap: 6 } }, weeklyCandidates.map(c => check(weekly.has(c.id), () => setDraft(s => {
            const next = new Set(s.coverageExtraRecipientIds || []);
            next.has(c.id) ? next.delete(c.id) : next.add(c.id);
            return { ...s, coverageExtraRecipientIds: [...next] };
          }), personLabel(c), c.id))),
      div({ style: muted }, 'Owners, admins and Time Off super admins you pick get one roll-up of every store.')),
    err && div({ style: { color: 'var(--crit)', fontSize: 12 } }, `Could not save: ${err}`),
    !ro && div(null, btn({ onClick: save, disabled: saving, style: { ...smallBtn(true), padding: '9px 18px', fontSize: 12.5 } }, saving ? 'Saving…' : 'Save settings')),
  );
}

// Fix email. Three cases, decided by whether an account exists and whether it has ever signed in:
//   no account yet (staged, never sent)  -> move the staged invite to the new address (pending_invites, store-scoped RLS)
//   account, never signed in              -> invite-fix-email moves the account's login email (super admins), then a
//                                            fresh invite goes to the new address
//   has signed in                         -> not changed here: only the person can change it (Time Off profile > Change
//                                            email), because an admin-side change would hand their account to whoever
//                                            holds the new address
export function fixEmailCase({ email, accounts, inviteByEmail }) {
  const acct = accounts.get(normEmail(email));
  if (acct && acct.lastSignInAt) return 'signed_in';
  if (acct) return 'account';
  if (inviteByEmail.has(normEmail(email))) return 'staged';
  return 'unknown';
}

function FixEmailModal({ target, accounts, inviteByEmail, onClose, onDone }) {
  const [next, setNext] = useState('');
  const [sendNow, setSendNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const mode = fixEmailCase({ email: target.email, accounts, inviteByEmail });
  const inv = inviteByEmail.get(normEmail(target.email));
  async function go() {
    const to = normEmail(next);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { setErr('Enter a valid email address.'); return; }
    setBusy(true); setErr(null);
    if (mode === 'account') {
      const r = await fixInviteEmail(target.email, to);
      if (!r.ok) { setBusy(false); setErr(r.error); return; }
    } else {
      const r = await changePendingInviteEmail(target.email, to);
      if (r.error) { setBusy(false); setErr(r.error); return; }
      await writeTimeOffAuditLog({ action: 'invite.fix_email', targetType: 'pending_invites', targetId: to, before: { email: normEmail(target.email) }, after: { email: to } });
    }
    let sentNote = '';
    if (sendNow && inv) {
      const s = await sendStagedInvite(supabase, { ...inv, email: to, grantAdmin: mode === 'staged' ? inv.grantAdmin : false }, { pauseMs: mode === 'staged' ? 1500 : 0 });
      sentNote = s.ok ? ' A fresh invite went to the new address.' : ` The invite could not be sent (${s.msg}); send it from Users.`;
    }
    setBusy(false);
    onDone(`Email changed to ${to}.${sentNote}`);
  }
  return h(TimeOffOverlay, null, h(ModalShell, { title: 'Fix email', onClose, maxWidth: 460 },
    div({ style: { display: 'flex', flexDirection: 'column', gap: 12, padding: 4 } },
      h(PersonCell, { name: target.name, email: target.email, loc: null }),
      mode === 'signed_in'
        ? h(AlertBanner, { tone: 'warn', label: 'This person has signed in before.' },
            'Their login email can only be changed by them, from their Time Off profile (Change email). Changing it from here would hand their account to whoever holds the new address.')
        : mode === 'unknown'
          ? h(AlertBanner, { tone: 'warn', label: 'No invite or account found for this address.' }, 'If it belongs to someone, fix their email in Users.')
          : h(React.Fragment, null,
              div({ style: muted }, mode === 'account'
                ? 'They have an account but have never signed in, so the account moves to the new address. Only a Time Off super admin can do this.'
                : 'Their invite has not created an account yet, so only the staged invite moves.'),
              h('input', { value: next, onChange: e => setNext(e.target.value), placeholder: 'Correct email address', type: 'email', autoFocus: true, 'aria-label': 'Correct email address',
                style: { padding: '9px 10px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 13 } }),
              inv && h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 } },
                h('input', { type: 'checkbox', checked: sendNow, onChange: e => setSendNow(e.target.checked) }), 'Send a fresh invite to the new address now'),
              err && div({ style: { color: 'var(--crit)', fontSize: 12 } }, err),
              div({ style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
                btn({ onClick: onClose, style: smallBtn() }, 'Cancel'),
                btn({ onClick: go, disabled: busy || !next.trim(), style: smallBtn(true) }, busy ? 'Working…' : 'Change email'))),
    )));
}

export default AdminCommunicationsTab;
