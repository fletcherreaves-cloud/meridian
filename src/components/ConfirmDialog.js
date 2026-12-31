// @ts-nocheck
// One "are you sure?" screen for anything that removes, revokes or cancels (owner ask 2026-12-31). Call it from the handler:
//   if (!(await confirmAction({ title: 'Remove this blackout?', body: '…what happens…', confirmLabel: 'Remove' }))) return;
// Resolves true only when the action button is clicked; Keep it, the X, Escape and a click outside all resolve false.
// `timeOff: true` draws it with Time Off's own colors.
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { ModalShell, Z } from './ModalShell.js';
import { TimeOffOverlay } from './TimeOffOverlay.js';

const h = React.createElement;
let _open = null; // one at a time: a second ask answers the first "no"

function ConfirmDialog({ title, body, confirmLabel, cancelLabel, timeOff, done }) {
  React.useEffect(() => {
    // Capture phase, so Escape closes this box and not the panel behind it.
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); done(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [done]);
  const b = (props, label) => h('button', { type: 'button', ...props, style: { padding: '10px 16px', borderRadius: 8, fontSize: 14, fontWeight: 700, cursor: 'pointer', minHeight: 40, ...props.style } }, label);
  return h(TimeOffOverlay, { themed: !!timeOff }, h(ModalShell, { title, maxWidth: 420, zIndex: Z.alert + 50, onClose: () => done(false), closeOnBackdrop: true, bodyStyle: { padding: 18 } },
    h('div', { role: 'alertdialog', 'aria-label': title, 'data-confirm-dialog': '' },
      body ? h('div', { style: { fontSize: 14, lineHeight: 1.5, color: 'var(--text2)', marginBottom: 16 } }, body) : null,
      h('div', { style: { display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' } },
        b({ 'data-confirm-no': '', autoFocus: true, onClick: () => done(false), style: { border: '1px solid var(--bdr2)', background: 'transparent', color: 'var(--text)' } }, cancelLabel),
        b({ 'data-confirm-yes': '', onClick: () => done(true), style: { border: 'none', background: 'var(--crit)', color: '#fff' } }, confirmLabel)))));
}

export function confirmAction({ title, body = '', confirmLabel = 'Remove', cancelLabel = 'Keep it', timeOff = false } = {}) {
  if (typeof document === 'undefined' || !document.body) return Promise.resolve(false);
  _open?.(false);
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    let answered = false;
    const done = (ok) => {
      if (answered) return;
      answered = true; _open = null;
      setTimeout(() => { root.unmount(); host.remove(); }, 0);
      resolve(ok);
    };
    _open = done;
    root.render(h(ConfirmDialog, { title, body, confirmLabel, cancelLabel, timeOff, done }));
  });
}
