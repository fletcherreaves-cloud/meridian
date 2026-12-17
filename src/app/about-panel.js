// @ts-nocheck
// The short About every role sees (card req-1797373938004). Lazy-loaded from App.js, so it costs
// nothing on first paint. Top to bottom: What's new, Past updates (collapsed), About Meridian,
// Get help, and -- only when the viewer may open it -- "Open full About".
//
// DELIBERATELY imports nothing from src/app/changelog/ or app-changelog.js: for a manager this chunk
// must never pull the technical changelog (src/__tests__/about-split-2026-12-17.test.js checks it).
// All text comes from public.meridian_release_notes via src/lib/release-notes.js; the table may be
// empty, missing or unreadable and the panel still renders ("No updates yet").
import * as React from 'react';
import { loadReleaseNotes, monthLabel, dayLabel } from '../lib/release-notes.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);

export const ABOUT_TEXT = "Meridian shows sales, speed, labor, food cost and guest feedback for your stores in one place. The numbers come from QSRSoft, LifeLenz and SMG, and most update every morning. The badge at the top shows whether today's numbers have been checked.";

const eyebrow = { fontFamily: "'Syne',sans-serif", fontSize: '12px', fontWeight: 800, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--text3)', marginBottom: '8px' };
const note = { fontSize: '12px', color: 'var(--text2)', lineHeight: '1.5' };
const section = { marginBottom: '16px' };
const linkBtn = { background: 'var(--surf2)', border: '1px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)', fontSize: '12px', padding: '6px 12px', cursor: 'pointer' };

function ItemList({ items }) {
  return h('ul', { style: { margin: '4px 0 0', paddingLeft: '16px', display: 'flex', flexDirection: 'column', gap: '2px' } },
    items.map((t, i) => h('li', { key: i, style: note }, t)));
}

function WhatsNew({ state }) {
  const body = state.status === 'loading'
    ? div({ style: note }, 'Loading…')
    : state.releases.length === 0
      ? div({ 'data-testid': 'about-empty', style: note }, 'No updates yet')
      : state.releases.map(r => div({ key: r.id, 'data-testid': 'about-release', style: { borderLeft: '2px solid var(--amber)', paddingLeft: '10px', marginBottom: '10px' } },
          div({ style: { display: 'flex', gap: '8px', alignItems: 'baseline' } },
            div({ style: { fontFamily: "'Syne',sans-serif", fontSize: '12px', fontWeight: 800, color: 'var(--amber)' } }, 'v' + r.version),
            div({ style: { fontSize: '11px', color: 'var(--text3)' } }, dayLabel(r.releasedAt)),
            div({ style: { fontSize: '13px', fontWeight: 600, color: 'var(--text)' } }, r.headline)),
          h(ItemList, { items: r.items })));
  return div({ style: section, 'data-testid': 'about-whats-new' }, div({ style: eyebrow }, "What's new"), body);
}

function PastUpdates({ months }) {
  const { useState } = React;
  const [open, setOpen] = useState(false);
  const [openMonth, setOpenMonth] = useState('');
  return div({ style: section, 'data-testid': 'about-past' },
    h('button', { type: 'button', 'aria-expanded': open, onClick: () => setOpen(o => !o),
      style: { ...eyebrow, background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', gap: '6px', alignItems: 'center' } },
      h('span', null, open ? '▾' : '▸'), 'Past updates'),
    open && (months.length === 0
      ? div({ style: note }, 'No past updates yet')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
          months.map(m => {
            const isOpen = openMonth === m.id;
            return div({ key: m.id, 'data-testid': 'about-month' },
              h('button', { type: 'button', 'aria-expanded': isOpen, onClick: () => setOpenMonth(isOpen ? '' : m.id),
                style: { width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '4px 0', cursor: 'pointer', display: 'flex', gap: '8px', alignItems: 'baseline', color: 'var(--text)', fontSize: '12px' } },
                h('span', { style: { color: 'var(--text3)', width: '10px' } }, isOpen ? '▾' : '▸'),
                h('strong', { style: { flexShrink: 0 } }, monthLabel(m.month)),
                h('span', { style: { color: 'var(--text2)', flex: 1, minWidth: 0 } }, m.headline),
                m.versionRange && h('span', { style: { color: 'var(--text3)', fontSize: '11px', flexShrink: 0 } }, m.versionRange)),
              isOpen && div({ style: { paddingLeft: '18px', marginBottom: '6px' } }, h(ItemList, { items: m.items })));
          }))));
}

// `role` is the EFFECTIVE role (View-As aware). `onOpenHelp(id)` opens kb / role-explainer /
// troubleshoot / sage through the same click-path App already gates. `onSeen(version)` fires once
// the newest release is known so the sidebar dot clears.
export function AboutPanel({ role, canSeeSage = false, canOpenFull = false, onOpenFull, onOpenHelp, onSeen } = {}) {
  const { useState, useEffect } = React;
  const [state, setState] = useState({ status: 'loading', releases: [], months: [] });
  useEffect(() => {
    let cancelled = false;
    loadReleaseNotes({ role, releasesLimit: 3, withMonths: true }).then(r => {
      if (cancelled) return;
      setState(r);
      if (onSeen) onSeen(r.releases[0] ? r.releases[0].version : '');
    });
    return () => { cancelled = true; };
  }, [role]);

  const helpLinks = [
    ['kb', 'Knowledge Base'], ['role-explainer', 'What You Can Do'], ['troubleshoot', 'Troubleshooting'],
    ...(canSeeSage ? [['sage', 'SAGE']] : []),
  ];
  return h(React.Fragment, null,
    h(WhatsNew, { state }),
    h(PastUpdates, { months: state.months }),
    div({ style: section, 'data-testid': 'about-text' }, div({ style: eyebrow }, 'About Meridian'), div({ style: note }, ABOUT_TEXT)),
    div({ style: section, 'data-testid': 'about-help' }, div({ style: eyebrow }, 'Get help'),
      div({ style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        helpLinks.map(([id, label]) => h('button', { key: id, type: 'button', 'data-help': id, style: linkBtn, onClick: () => onOpenHelp && onOpenHelp(id) }, label)))),
    canOpenFull && div({ style: { borderTop: '1px solid var(--bdr)', paddingTop: '10px' } },
      h('button', { type: 'button', 'data-testid': 'open-full-about', style: { ...linkBtn, color: 'var(--amber)' }, onClick: () => onOpenFull && onOpenFull() }, 'Open full About')));
}
