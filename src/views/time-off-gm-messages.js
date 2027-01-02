// @ts-nocheck
// Time Off > Messages: a GM messages the managers at their own store, and nobody else (owner, 2026-12-21). Lazy-loaded from
// time-off.js. Off until Settings > Teams > "GMs can message their managers" is on. `preview` is an admin's View as: it
// shows the screen with that store's managers, reads nothing and cannot send.
import * as React from 'react';
import { PageTitle, StatusPill } from '../components/PersonBadge.js';
import { confirmAction } from '../components/ConfirmDialog.js';
import { loadMyManagers, loadMyManagerMessages, sendManagerMessage, stopManagerMessage, setTimeOffGmMessages, GM_MESSAGE_LIMITS } from '../lib/time-off-gm-messages-data.js';

const { useState, useEffect, useCallback } = React;
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const btn = (p, ...c) => h('button', { type: 'button', ...p }, ...c);

const card = { border: '.5px solid var(--bdr)', borderRadius: 12, background: 'var(--surf)', padding: 14 };
const muted = { fontSize: 12.5, color: 'var(--text3)', lineHeight: 1.45 };
const label = { fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 6, display: 'block' };
// 16px text in the boxes: iPhones zoom the whole page when a smaller box is tapped.
const field = { width: '100%', boxSizing: 'border-box', padding: 11, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', fontSize: 16, fontFamily: 'inherit' };
const primary = (off) => ({ padding: '12px 20px', minHeight: 44, borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, fontSize: 14, cursor: off ? 'default' : 'pointer', opacity: off ? .55 : 1 });
const plain = { padding: '10px 16px', minHeight: 44, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer' };
const chip = (on) => ({ padding: '9px 14px', minHeight: 40, borderRadius: 999, border: '.5px solid var(--bdr)', fontSize: 13, cursor: 'pointer', background: on ? 'var(--accent,#f5bc00)' : 'var(--surf)', color: on ? '#000' : 'var(--text2)', fontWeight: on ? 700 : 500 });
const people = (n) => `${n} manager${n === 1 ? '' : 's'}`;

// "3 of 8 have read it. Still waiting on Ana and Joe." Email-only messages can't be tracked, so they only say who got one.
export function messageStatus(m) {
  if (!m.channels.includes('alert')) return `Emailed to ${people(m.sentTo)}.`;
  if (m.seen >= m.sentTo) return m.sentTo === 1 ? 'They\'ve read it.' : `All ${m.sentTo} have read it.`;
  const w = m.waitingOn, shown = w.slice(0, 4), more = w.length - shown.length;
  const names = more > 0 ? `${shown.join(', ')} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0] || '';
  return `${m.seen} of ${m.sentTo} ${m.seen === 1 ? 'has' : 'have'} read it.${m.active && names ? ` Still waiting on ${names}.` : ''}`;
}

export function GmMessagesTab({ preview = null }) {
  const [managers, setManagers] = useState(preview?.people || []);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(!preview);
  const [loadError, setLoadError] = useState('');
  const [writing, setWriting] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [channels, setChannels] = useState(() => new Set(['alert', 'email']));
  const [picked, setPicked] = useState(null); // null = everyone
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const [p, m] = await Promise.all([loadMyManagers(), loadMyManagerMessages()]);
    setManagers(p.rows); setMessages(m.rows); setLoadError(p.error || m.error || ''); setLoading(false);
  }, []);
  useEffect(() => { if (!preview) load(); }, [preview, load]);
  useEffect(() => { if (preview) setManagers(preview.people || []); }, [preview]);

  const to = picked === null ? managers : managers.filter(p => picked.has(p.id));
  const ready = title.trim() && body.trim() && to.length > 0;
  const toggleChannel = (c) => setChannels(prev => { const n = new Set(prev); if (n.has(c)) { if (n.size > 1) n.delete(c); } else n.add(c); return n; });
  const togglePerson = (id) => setPicked(prev => { const n = new Set(prev || []); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function send() {
    if (busy || preview || !ready) return;
    setErr(''); setBusy(true);
    const res = await sendManagerMessage({ title, body, channels: [...channels], personIds: to.map(p => p.id) });
    setBusy(false);
    if (res.error) { setErr(res.error); return; } // what they wrote stays in the box
    setNote(`Sent to ${people(res.sentTo)}.${res.missed ? ` ${res.missed} may not have gotten ${channels.has('email') ? 'the email' : 'the bell alert'}.` : ''}`);
    setWriting(false); setTitle(''); setBody(''); setPicked(null); setChannels(new Set(['alert', 'email']));
    await load();
  }
  async function stop(m) {
    const yes = await confirmAction({ title: 'Stop showing this message?', timeOff: true, confirmLabel: 'Stop showing it',
      body: 'Anyone who hasn\'t read it won\'t see it when they sign in.' + (m.channels.includes('email') ? ' Emails that already went out can\'t be taken back.' : '') });
    if (!yes) return;
    const res = await stopManagerMessage(m.id);
    setNote(res.error || 'Stopped. Nobody new will see it.');
    await load();
  }

  if (loading) return div({ style: { padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 13 } }, 'Loading…');
  return div({ 'data-gm-messages': '', style: { display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 640 } },
    div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' } },
      div({ style: { minWidth: 0 } }, h(PageTitle, null, 'Messages'), div({ style: muted }, 'Send a message to the managers at your store.')),
      !writing && managers.length > 0 && btn({ onClick: () => { setNote(''); setErr(''); setWriting(true); }, style: primary(false) }, 'New message')),
    preview && div({ role: 'note', style: { ...card, ...muted, color: 'var(--text2)' } },
      `This is what the GM sees${preview.on ? '' : '. It\'s off for GMs right now: turn it on in Settings > Teams'}. Nothing can be sent from here.`),
    loadError && div({ role: 'alert', style: { ...card, fontSize: 13, color: 'var(--crit)' } }, loadError),
    note && div({ role: 'status', style: { ...card, fontSize: 13.5, fontWeight: 600, color: 'var(--text)' } }, note),
    !loadError && !managers.length && div({ style: { ...card, ...muted } }, 'No managers at your store are set up in Time Off yet.'),
    writing && div({ style: { ...card, display: 'flex', flexDirection: 'column', gap: 14 } },
      div(null,
        h('label', { htmlFor: 'gm-msg-subject', style: label }, 'Subject'),
        h('input', { id: 'gm-msg-subject', type: 'text', value: title, maxLength: GM_MESSAGE_LIMITS.title, onChange: e => setTitle(e.target.value), placeholder: 'Manager meeting Tuesday', style: field })),
      div(null,
        h('label', { htmlFor: 'gm-msg-body', style: label }, 'Message'),
        h('textarea', { id: 'gm-msg-body', rows: 5, value: body, maxLength: GM_MESSAGE_LIMITS.body, onChange: e => setBody(e.target.value), placeholder: 'What they need to know', style: { ...field, resize: 'vertical' } })),
      div(null,
        div({ style: label }, 'Who gets it'),
        div({ style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          btn({ 'aria-pressed': picked === null, onClick: () => setPicked(null), style: chip(picked === null) }, `All ${people(managers.length)}`),
          btn({ 'aria-pressed': picked !== null, onClick: () => setPicked(p => p || new Set()), style: chip(picked !== null) }, 'Pick people')),
        picked !== null && div({ style: { marginTop: 10, maxHeight: 260, overflowY: 'auto', border: '.5px solid var(--bdr)', borderRadius: 8 } },
          managers.map(p => h('label', { key: p.id, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '11px 12px', minHeight: 44, boxSizing: 'border-box', borderBottom: '.5px solid var(--bdr)', cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: picked.has(p.id), onChange: () => togglePerson(p.id), style: { width: 18, height: 18, flexShrink: 0 } }),
            div({ style: { minWidth: 0 } }, div({ style: { fontSize: 14, color: 'var(--text)' } }, p.name), p.title && div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, p.title)))))),
      div(null,
        div({ style: label }, 'How it\'s sent'),
        div({ style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          [['alert', 'In the app'], ['email', 'Email']].map(([c, l]) => btn({ key: c, 'aria-pressed': channels.has(c), onClick: () => toggleChannel(c), style: chip(channels.has(c)) }, l))),
        div({ style: { ...muted, marginTop: 6 } },
          [channels.has('alert') && 'In the app: they see it the next time they open Time Off, and you can see who\'s read it.',
           channels.has('email') && 'Email: goes out now. It can\'t be taken back.'].filter(Boolean).join(' '))),
      err && div({ role: 'alert', style: { fontSize: 13, color: 'var(--crit)' } }, err),
      div({ style: { display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' } },
        btn({ onClick: () => { setWriting(false); setErr(''); }, disabled: busy, style: plain }, 'Close'),
        btn({ 'data-gm-send': '', onClick: send, disabled: busy || !ready || !!preview, style: primary(busy || !ready || !!preview) },
          busy ? 'Sending…' : to.length ? `Send to ${people(to.length)}` : 'Pick someone'))),
    messages.map(m => div({ key: m.id, style: card },
      div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 } },
        div({ style: { fontSize: 14.5, fontWeight: 700, color: 'var(--text)', minWidth: 0, overflowWrap: 'anywhere' } }, m.title),
        !m.active && h(StatusPill, { tone: 'muted', label: 'Stopped' })),
      div({ style: { fontSize: 13.5, color: 'var(--text2)', lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginBottom: 8 } }, m.body),
      div({ style: muted }, `${new Date(m.createdAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} · ${messageStatus(m)}`),
      m.active && m.channels.includes('alert') && m.seen < m.sentTo && btn({ onClick: () => stop(m), style: { ...plain, marginTop: 10 } }, 'Stop showing it'))),
    !writing && !messages.length && !loadError && managers.length > 0 && !preview && div({ style: { ...card, ...muted } }, 'You haven\'t sent any messages yet.'));
}

// The Settings > Teams card. Saves as soon as it is flipped, and goes back if the save is refused.
export function GmMessagesSwitch({ on, onChanged, Toggle }) {
  const [val, setVal] = useState(!!on);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setVal(!!on); }, [on]);
  async function save(next) {
    setVal(next); setSaving(true); setError('');
    const res = await setTimeOffGmMessages(next);
    setSaving(false);
    if (res.error) { setVal(!next); setError(res.error); return; }
    onChanged?.();
  }
  return div({ 'data-gm-messages-switch': '', style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 8 } },
    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
      div({ style: { minWidth: 0 } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'GMs can message their managers'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2, maxWidth: 520 } },
          val ? 'On: each GM has a Messages tab and can message the managers at their own store, nobody else. Every message shows up under Announcements.'
            : 'Off: GMs don\'t see Messages. Turn on to let each GM message the managers at their own store, nobody else.')),
      h(Toggle, { on: val, disabled: saving, label: 'GMs can message their managers', onChange: save })),
    error && div({ role: 'alert', style: { fontSize: 12, color: 'var(--crit)' } }, `Could not save: ${error}`));
}
export default GmMessagesTab;
