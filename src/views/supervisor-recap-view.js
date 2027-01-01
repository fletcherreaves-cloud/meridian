// @ts-nocheck
// Supervisor recap notes, next to the month-end food cost report. One draft per supervisor, written from the numbers on that screen
// (src/engine/supervisor-recap.js). The owner reads, changes and copies a note. Nothing here sends anything, and only the owner sees it.
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ModalShell } from '../components/ModalShell.js';
import { confirmAction } from '../components/ConfirmDialog.js';
import { draftMark } from '../engine/supervisor-recap.js';
import { saveUserSetting, loadUserSettings } from '../lib/supabase.js';

const h = React.createElement, div = (...a) => h('div', ...a);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const recapKey = (period, sup) => `eom_recap:${period}:${sup}`;
export const recapsPrintHtml = (notes, label) => `<h1>Supervisor recap notes, ${esc(label)}</h1>` + notes.map((n, i) => `<div style="${i ? 'page-break-before:always' : ''}"><p class="sub">Subject: ${esc(n.subject)}</p><div style="white-space:pre-wrap;font-size:13px">${esc(n.body)}</div></div>`).join('');

export function SupervisorRecapModal({ recaps, status, label, period, open = false, waiting = [], onClose, onPrint, save = saveUserSetting, load = loadUserSettings }) {
  const [edits, setEdits] = useState(null);   // { [sup]: { body, mark } } once the saved ones are in
  const [sup, setSup] = useState(null), [note, setNote] = useState(''), [state, setState] = useState('');
  const pending = useRef(new Map()), timer = useRef(null), box = useRef(null);
  const names = recaps.map(r => r.sup).join('|');

  useEffect(() => {
    if (!names) return; let live = true;
    Promise.resolve(load(names.split('|').map(s => recapKey(period, s)))).catch(() => ({})).then(v => {
      if (!live) return; const o = {};
      for (const s of names.split('|')) { const e = v && v[recapKey(period, s)]; if (e && e.body) o[s] = e; }
      setEdits(p => ({ ...o, ...(p || {}) }));
    });
    return () => { live = false; };
  }, [names, period, load]);

  // Saved a moment after typing stops, and right away on closing or switching notes, so an edit is never left behind.
  const flush = useCallback(async () => {
    clearTimeout(timer.current); const todo = [...pending.current]; pending.current.clear(); if (!todo.length) return;
    const ok = await Promise.all(todo.map(([s, v]) => Promise.resolve(save(recapKey(period, s), v)).then(r => r !== false).catch(() => false)));
    if (ok.every(Boolean)) { if (!pending.current.size) setState('Saved'); } else { todo.forEach(([s, v], i) => { if (!ok[i] && !pending.current.has(s)) pending.current.set(s, v); }); setState('Not saved. Copy your note to keep it, then try again.'); }
  }, [period, save]);
  useEffect(() => () => { flush(); }, [flush]);
  const put = (s, v) => { setEdits(p => ({ ...(p || {}), [s]: v })); setState('Saving…'); pending.current.set(s, v); clearTimeout(timer.current); timer.current = setTimeout(flush, 800); };

  const cur = recaps.find(r => r.sup === sup) || recaps[0], mine = cur && edits && edits[cur.sup], body = mine ? mine.body : cur ? cur.body : '';
  const moved = mine && mine.mark !== draftMark(cur.body);
  const notes = recaps.map(r => ({ ...r, body: edits && edits[r.sup] ? edits[r.sup].body : r.body }));
  const copy = async () => { try { await navigator.clipboard.writeText(body); setNote('Copied. Paste it into your email.'); } catch { box.current && box.current.select(); setNote('Press copy on your keyboard. The note is selected.'); } };
  const startOver = async () => { if (await confirmAction({ title: 'Start this note over?', body: `Your changes to ${cur.sup}'s note will be replaced with a new draft.`, confirmLabel: 'Start over', cancelLabel: 'Keep my changes' })) {
    setEdits(p => { const n = { ...(p || {}) }; delete n[cur.sup]; return n; }); setState('Saving…'); pending.current.set(cur.sup, { body: '' }); flush(); } };

  const btn = { background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--bdr2)', borderRadius: '6px', padding: '8px 14px', fontSize: '13px', fontWeight: 600, cursor: 'pointer', minHeight: '38px' };
  const msg = (...t) => div({ style: { padding: '28px', textAlign: 'center', color: 'var(--text2)' } }, ...t);
  const warn = (...t) => div({ role: 'status', style: { fontSize: '13px', lineHeight: 1.5, color: 'var(--text)', background: 'var(--surf2)', border: '1px solid var(--warn)', borderRadius: '8px', padding: '8px 12px', marginBottom: '10px' } }, ...t);
  return h(ModalShell, { title: `Supervisor recap notes, ${label}`, onClose, maxWidth: 860, closeOnBackdrop: false, bodyStyle: { padding: '14px 18px' } },
    div({ style: { fontSize: '13px', color: 'var(--text2)', lineHeight: 1.5, marginBottom: '12px' } }, 'One draft for each supervisor. Read it, change what you like, then copy it into your own email. Nothing is sent from here, and only you see these.'),
    status === 'loading' || (recaps.length && !edits) ? msg('Checking past months at every store…')
      : !recaps.length ? msg(`No food cost numbers are in for ${label} yet.`)
        : div(null,
          open && warn(`${label} is still open, so these numbers will change.`),
          status === 'error' && warn('Past months could not be loaded, so single items are left out. Close this and try again.'),
          waiting.length > 0 && warn(`Not in these notes yet, no ${label} numbers: ${waiting.join(', ')}.`),
          div({ role: 'group', 'aria-label': 'Supervisor', style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' } }, ...recaps.map(r => h('button', { key: r.sup, type: 'button', 'aria-pressed': r.sup === cur.sup,
            onClick: () => { flush(); setSup(r.sup); setNote(''); setState(''); }, style: { ...btn, ...(r.sup === cur.sup ? { background: '#f5bc00', borderColor: '#f5bc00', color: '#1a1a1a' } : {}) } }, r.sup, edits[r.sup] ? ' (edited)' : ''))),
          moved && warn('The numbers have changed since you edited this note. Your changes are still here. Use Start over to get a new draft.'),
          div({ style: { fontSize: '13px', color: 'var(--text)', marginBottom: '6px' } }, h('b', null, 'Subject: '), cur.subject),
          h('textarea', { ref: box, 'aria-label': `Note for ${cur.sup}`, value: body, onChange: e => put(cur.sup, { body: e.target.value, mark: mine ? mine.mark : draftMark(cur.body) }),
            style: { width: '100%', boxSizing: 'border-box', minHeight: '46vh', resize: 'vertical', padding: '12px', fontSize: '16px', lineHeight: 1.5, fontFamily: 'inherit', color: 'var(--text)', background: 'var(--surf)', border: '1px solid var(--bdr2)', borderRadius: '8px' } }),
          div({ style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginTop: '10px' } },
            h('button', { type: 'button', style: { ...btn, background: '#f5bc00', borderColor: '#f5bc00', color: '#1a1a1a' }, onClick: copy }, 'Copy note'),
            h('button', { type: 'button', style: btn, onClick: () => onPrint(notes) }, 'Print all'),
            mine && h('button', { type: 'button', style: btn, onClick: startOver }, 'Start over'),
            h('span', { 'aria-live': 'polite', style: { fontSize: '13px', color: 'var(--text2)' } }, [note, state].filter(Boolean).join(' ')))));
}
