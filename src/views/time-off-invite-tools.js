// @ts-nocheck
// Invite message box, live email preview and Copy emails, shared by Time Off > Users, Bulk Import and Communications >
// Settings (owner, 2026-12-24). The preview renders supabase/functions/_shared/invite-email.js -- the same file
// auth-send-email sends -- so what an admin sees here is what goes out.
import * as React from 'react';
import { magicLinkEmail, cleanInviteMessage, MAX_INVITE_MESSAGE } from '../../supabase/functions/_shared/invite-email.js';
import { emailListGroups, joinEmails, EMAIL_FORMATS } from '../engine/time-off-email-list.js';
import { loadCommSettings } from '../lib/time-off-comms-data.js';
import { ModalShell } from '../components/ModalShell.js';
import { TimeOffOverlay } from '../components/TimeOffOverlay.js';
import { SegmentedPills } from '../components/PersonBadge.js';

const { useState, useEffect, useMemo, useRef } = React;
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const btn = (p, ...c) => h('button', { type: 'button', ...p }, ...c);
const muted = { fontSize: 11.5, color: 'var(--text3)' };
const plainBtn = { padding: '6px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', fontWeight: 700, fontSize: 11.5, cursor: 'pointer', whiteSpace: 'nowrap' };

// The message for one send. Starts as the standing message; until someone types, `toSave` is null ("use the standing
// message"), so a change in Settings still reaches invites nobody customised.
export function useInviteMessage(active = true) {
  const [standing, setStanding] = useState(null);
  const [typed, setTyped] = useState(null);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    loadCommSettings().then(r => { if (live) setStanding(r?.settings?.inviteMessage || ''); }).catch(() => { if (live) setStanding(''); });
    return () => { live = false; };
  }, [active]);
  return { value: typed ?? standing ?? '', loading: active && standing == null, setValue: setTyped, reset: () => setTyped(null), toSave: typed == null ? null : cleanInviteMessage(typed) };
}

export function InviteEmailPreview({ message = '', firstName = '', timeOffOnly = true }) {
  const mail = useMemo(() => magicLinkEmail({ timeOffOnly, firstName, url: '#', code: '123456', message }), [message, firstName, timeOffOnly]);
  return div({ 'data-invite-preview': '', style: { border: '.5px solid var(--bdr)', borderRadius: 10, overflow: 'hidden', background: '#fff' } },
    div({ style: { padding: '8px 12px', background: 'var(--surf2)', borderBottom: '.5px solid var(--bdr)', fontSize: 12, color: 'var(--text)' } },
      h('b', null, 'Subject: '), mail.subject),
    h('iframe', { title: 'Invite email preview', sandbox: '', srcDoc: mail.html, style: { display: 'block', width: '100%', height: 470, border: 'none', background: '#fff' } }),
    div({ style: { padding: '6px 12px', background: 'var(--surf2)', borderTop: '.5px solid var(--bdr)', ...muted } }, 'Each person gets their own name, button link and code.'));
}

export function InviteMessageField({ value, onChange, disabled = false, firstName = '', timeOffOnly = true, id = 'invite-message', label = 'Add a message (optional)', hint, startOpen = false }) {
  const [open, setOpen] = useState(startOpen);
  const text = value || '';
  return div({ 'data-invite-message': '', style: { display: 'flex', flexDirection: 'column', gap: 6, width: '100%' } },
    h('label', { htmlFor: id, style: { fontSize: 12, fontWeight: 700, color: 'var(--text)' } }, label),
    h('textarea', { id, value: text, disabled, maxLength: MAX_INVITE_MESSAGE, rows: 4, onChange: e => onChange(e.target.value),
      placeholder: 'Goes near the top of the email, right after "Hi".',
      style: { width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 13, lineHeight: 1.5, fontFamily: 'inherit', resize: 'vertical' } }),
    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' } },
      div({ style: { ...muted, flex: '1 1 200px' } }, hint, text.length > MAX_INVITE_MESSAGE - 200 ? ` ${MAX_INVITE_MESSAGE - text.length} characters left.` : ''),
      btn({ onClick: () => setOpen(o => !o), 'aria-expanded': open, style: plainBtn }, open ? 'Hide email' : 'See the email')),
    open && h(InviteEmailPreview, { message: text, firstName, timeOffOnly }));
}

// rows: Users-panel rows (staged and accounts). `initial`: group ids ticked at open; default is "not invited yet" when
// anyone is in it, otherwise everyone.
export function CopyEmailsModal({ rows, profiles = [], lastLogins = {}, scopeNote, initial, onClose }) {
  const { groups, skipped } = useMemo(() => emailListGroups(rows, { profiles, lastLogins }), [rows, profiles, lastLogins]);
  const [picked, setPicked] = useState(() => new Set(initial || (groups[0].emails.length ? ['not_invited'] : groups.map(g => g.id))));
  const [format, setFormat] = useState('comma');
  const [note, setNote] = useState(null);
  const box = useRef(null);
  const emails = groups.filter(g => picked.has(g.id)).flatMap(g => g.emails);
  const text = joinEmails(emails, format);
  useEffect(() => { setNote(null); }, [text]);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setNote(`Copied ${emails.length} address${emails.length === 1 ? '' : 'es'}.`); }
    catch { box.current?.focus(); box.current?.select(); setNote('Your browser blocked copying. The list is selected: press Ctrl+C or Cmd+C.'); }
  }
  return h(TimeOffOverlay, null, h(ModalShell, { title: 'Copy emails', subtitle: scopeNote || undefined, onClose, maxWidth: 560, scroll: true },
    div({ 'data-copy-emails': '', style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
      div({ style: { display: 'flex', gap: 14, flexWrap: 'wrap' } }, groups.filter(g => g.emails.length).map(g =>
        h('label', { key: g.id, style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, cursor: 'pointer' } },
          h('input', { type: 'checkbox', checked: picked.has(g.id), onChange: () => setPicked(s => { const n = new Set(s); n.has(g.id) ? n.delete(g.id) : n.add(g.id); return n; }) }),
          `${g.label} (${g.emails.length})`))),
      h(SegmentedPills, { options: EMAIL_FORMATS.map(f => ({ id: f.id, label: f.label })), value: format, onChange: setFormat }),
      h('textarea', { ref: box, readOnly: true, value: text, rows: 7, 'aria-label': 'Email addresses', onFocus: e => e.target.select(),
        style: { width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', fontSize: 12, lineHeight: 1.5, resize: 'vertical' } }),
      div({ style: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' } },
        btn({ onClick: copy, disabled: !emails.length, style: { ...plainBtn, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', padding: '9px 18px', fontSize: 12.5, opacity: emails.length ? 1 : .6 } }, `Copy ${emails.length} email${emails.length === 1 ? '' : 's'}`),
        note && div({ role: 'status', style: { fontSize: 12, fontWeight: 700, color: 'var(--text)' } }, note)),
      div({ style: muted }, 'Paste them into BCC so nobody sees anyone else\'s address.'),
      skipped.length > 0 && div({ style: muted }, `Left out, no usable email: ${skipped.slice(0, 8).join(', ')}${skipped.length > 8 ? ` and ${skipped.length - 8} more` : ''}.`))));
}
