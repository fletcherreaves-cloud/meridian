// @ts-nocheck
// Lazy half of the data health badge: headline, one line per check, checked time, and (admin/owner
// only) a Stream Health link. Portaled to document.body like the top bar's other overlays, so the
// bar's scroll container can't clip it. Colours come only from design tokens / StatusPill.
import * as React from 'react';
import { createPortal } from 'react-dom';
import { StatusPill } from './PersonBadge.js';

const h = React.createElement;
const CHECK_TONE = { pass: 'good', warn: 'warn', fail: 'crit' };
const CHECK_LABEL = { pass: 'Pass', warn: 'Warn', fail: 'Fail' };

export default function DataHealthPopover({ badge, rect, role, onNav, onClose, anchorRef }) {
  const ref = React.useRef(null);
  React.useEffect(() => {
    const onDown = e => {
      if (ref.current && ref.current.contains(e.target)) return;
      if (anchorRef && anchorRef.current && anchorRef.current.contains(e.target)) return;
      onClose();
    };
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [onClose, anchorRef]);

  const canLink = (role === 'admin' || role === 'owner') && typeof onNav === 'function';
  const left = rect ? Math.max(8, Math.min(rect.left, (typeof window !== 'undefined' ? window.innerWidth : 400) - 328)) : 8;
  const top = rect ? rect.bottom + 6 : 48;
  const line = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.45 };

  return createPortal(
    h('div', {
      ref, role: 'dialog', 'aria-label': 'Data health details', 'data-data-health-popover': true,
      style: { position: 'fixed', top, left, width: 320, maxWidth: 'calc(100vw - 16px)', zIndex: 1000,
        background: 'var(--surf)', border: '1px solid var(--bdr2)', borderRadius: 10, padding: 12,
        boxShadow: '0 8px 24px var(--bdr2)', display: 'flex', flexDirection: 'column', gap: 8 },
    },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h(StatusPill, { label: badge.label, tone: badge.tone }),
        badge.checkedLabel && h('span', { style: { fontSize: 11, color: 'var(--text3)' } }, 'Checked ' + badge.checkedLabel)),
      badge.checkMissing
        ? h('div', { style: { ...line, color: 'var(--text)', fontWeight: 600 } }, 'The morning check isn\'t in yet.')
        : h('div', { style: { ...line, color: 'var(--text)', fontWeight: 600 } }, badge.headline),
      badge.checks.length > 0 && h('ul', { style: { margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 } },
        badge.checks.map((c, i) => h('li', { key: i, 'data-check-result': c.result, style: { ...line, display: 'flex', gap: 6, alignItems: 'baseline' } },
          h(StatusPill, { label: CHECK_LABEL[c.result] || String(c.result || ''), tone: CHECK_TONE[c.result] || 'muted' }),
          h('span', null, h('b', null, c.name), c.note ? ' — ' + c.note : '')))),
      badge.recheckLine && h('div', { 'data-recheck-line': true, style: { ...line, color: 'var(--text)' } }, badge.recheckLine),
      badge.appLine && h('div', { style: line }, badge.appLine),
      canLink && h('button', {
        type: 'button', onClick: () => { onClose(); onNav('stream-health'); },
        style: { alignSelf: 'flex-start', fontSize: 12, fontWeight: 700, padding: 0, background: 'none', border: 0, color: 'var(--accent)', cursor: 'pointer' },
      }, 'Stream Health →'),
    ),
    document.body);
}
