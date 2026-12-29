// @ts-nocheck
// Invite message box, live email preview and Copy emails, shared by Time Off > Users, Bulk Import and Communications >
// Settings (owner, 2026-12-24). The preview renders supabase/functions/_shared/invite-email.js -- the same file
// auth-send-email sends -- so what an admin sees here is what goes out.
import * as React from 'react';
import { magicLinkEmail, cleanInviteMessage, MAX_INVITE_MESSAGE } from '../../supabase/functions/_shared/invite-email.js';
import { emailListGroups, joinEmails, EMAIL_FORMATS } from '../engine/time-off-email-list.js';
import { loadCommSettings, loadInviteContact, saveInviteContact } from '../lib/time-off-comms-data.js';
import { HEADS_UP_SUBJECT, MAX_HEADS_UP, defaultHeadsUp } from '../engine/time-off-heads-up.js';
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

function useInviteContact() {
  const [state, setState] = useState({ contact: null, error: null });
  useEffect(() => {
    let live = true;
    loadInviteContact().then(r => { if (live) setState(r); }).catch(e => { if (live) setState({ contact: null, error: e?.message || 'Could not load' }); });
    return () => { live = false; };
  }, []);
  return state;
}

const fieldStyle = { width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 13, lineHeight: 1.5, fontFamily: 'inherit' };

// The email to send from your own address before the invites go out. Edits here are for this copy only; `onChange` (Settings)
// keeps them.
export function HeadsUpEmail({ value, onChange, rows = 17 }) {
  const [note, setNote] = useState(null);
  const box = useRef(null);
  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); setNote(`${what} copied.`); }
    catch { if (what === 'Message') { box.current?.focus(); box.current?.select(); } setNote(`Your browser blocked copying. Select the ${what.toLowerCase()} and copy it yourself.`); }
  }
  return div({ 'data-heads-up': '', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
    div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--text)' } },
      div({ style: { flex: '1 1 200px' } }, h('b', null, 'Subject: '), HEADS_UP_SUBJECT),
      btn({ onClick: () => copy(HEADS_UP_SUBJECT, 'Subject'), style: plainBtn }, 'Copy subject')),
    h('textarea', { ref: box, value, rows, maxLength: MAX_HEADS_UP, 'aria-label': 'Heads-up email', onChange: e => { setNote(null); onChange(e.target.value); }, style: { ...fieldStyle, resize: 'vertical' } }),
    div({ style: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' } },
      btn({ onClick: () => copy(value, 'Message'), style: { ...plainBtn, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', padding: '9px 18px', fontSize: 12.5 } }, 'Copy message'),
      note && div({ role: 'status', style: { fontSize: 12, fontWeight: 700, color: 'var(--text)' } }, note)),
    h(GuideDownloads));
}

// The guides to attach to that email, as PDFs (owner, 2026-12-29: "easy to download full guides to attach to emails").
// The guide text and the PDF code load on the first tap, so neither joins the startup bundle.
const GUIDES_TO_ATTACH = [
  { key: 'timeoff_employee_guide', label: 'Employee guide', who: 'for everyone' },
  { key: 'timeoff_approving_guide', label: 'Approver guide', who: 'only for people who approve time off' },
];
export function GuideDownloads() {
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  async function download(g) {
    setBusy(g.key); setNote(null);
    try {
      const [{ KB_ARTICLES }, { exportKbArticlePdf }] = await Promise.all([import('../engine/knowledge-base.js'), import('../utils/kb-article-export.js')]);
      setNote(`Downloaded ${await exportKbArticlePdf(KB_ARTICLES[g.key])}.`);
    } catch { setNote('That did not download. Check your connection and try again.'); }
    setBusy(null);
  }
  return div({ 'data-guide-downloads': '', style: { display: 'flex', flexDirection: 'column', gap: 8, borderTop: '.5px solid var(--bdr)', paddingTop: 12, marginTop: 4 } },
    div({ style: { fontSize: 12.5, fontWeight: 800, color: 'var(--text)' } }, 'Guides to attach (PDF)'),
    ...GUIDES_TO_ATTACH.map(g => div({ key: g.key, style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--text)' } },
      div({ style: { flex: '1 1 200px' } }, h('b', null, g.label), `, ${g.who}`),
      btn({ onClick: () => download(g), disabled: !!busy, 'aria-label': `Download the ${g.label.toLowerCase()}`, style: { ...plainBtn, opacity: busy ? .6 : 1 } }, busy === g.key ? 'Downloading' : 'Download'))),
    note && div({ role: 'status', style: { fontSize: 12, fontWeight: 700, color: 'var(--text)' } }, note));
}

// Communications > Settings: who people contact with questions, and the heads-up email. Saved on its own button.
export function InviteContactSettings({ disabled = false, onSaved }) {
  const { contact, error } = useInviteContact();
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { if (contact) setDraft({ name: contact.name, email: contact.email, headsUp: contact.headsUp }); }, [contact]);
  if (!draft) return div({ style: muted }, error ? `Could not load: ${error}` : 'Loading…');
  const set = patch => setDraft(d => ({ ...d, ...patch }));
  const input = (id, label, key, type) => h('label', { htmlFor: id, style: { flex: '1 1 200px', fontSize: 12, fontWeight: 700, display: 'flex', flexDirection: 'column', gap: 4 } }, label,
    h('input', { id, type, value: draft[key], disabled, onChange: e => set({ [key]: e.target.value }), style: { ...fieldStyle, fontWeight: 400 } }));
  async function save() {
    setBusy(true); setErr(null);
    const r = await saveInviteContact(draft);
    setBusy(false);
    if (r.error) setErr(r.error); else onSaved?.('Contact and heads-up email saved.');
  }
  return div({ 'data-invite-contact': '', style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap' } }, input('invite-contact-name', 'Name', 'name', 'text'), input('invite-contact-email', 'Email', 'email', 'email')),
    error && div({ style: { color: 'var(--crit)', fontSize: 12 } }, `Could not load what is saved: ${error}`),
    h(HeadsUpEmail, { value: draft.headsUp ?? defaultHeadsUp(draft), onChange: v => set({ headsUp: v }) }),
    err && div({ style: { color: 'var(--crit)', fontSize: 12 } }, `Could not save: ${err}`),
    !disabled && div(null, btn({ onClick: save, disabled: busy || !!error, style: plainBtn }, busy ? 'Saving…' : 'Save contact and email')));
}

export function InviteEmailPreview({ message = '', firstName = '', timeOffOnly = true }) {
  const { contact } = useInviteContact();
  const mail = useMemo(() => magicLinkEmail({ timeOffOnly, firstName, url: '#', code: '123456', message, contact }), [message, firstName, timeOffOnly, contact]);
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
  const { contact } = useInviteContact();
  const [headsUp, setHeadsUp] = useState(null);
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
      skipped.length > 0 && div({ style: muted }, `Left out, no usable email: ${skipped.slice(0, 8).join(', ')}${skipped.length > 8 ? ` and ${skipped.length - 8} more` : ''}.`),
      h('details', { style: { borderTop: '.5px solid var(--bdr)', paddingTop: 12 } },
        h('summary', { style: { fontSize: 13, fontWeight: 800, color: 'var(--text)', cursor: 'pointer' } }, 'Heads-up email to send first'),
        div({ style: { ...muted, margin: '6px 0 10px' } }, 'Send this from your own email before the invites go out, so people know to look for them. Time Off does not send it.'),
        h(HeadsUpEmail, { value: headsUp ?? contact?.headsUp ?? defaultHeadsUp(contact || {}), onChange: setHeadsUp })))));
}
