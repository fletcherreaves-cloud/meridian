// @ts-nocheck
// #230 — lazy-loaded About-modal changelog list. Kept as its own component (rather than inline
// in App.js) specifically so App.js never statically imports MERIDIAN_CHANGELOG — see
// changelog/index.js for why, and App.js's ChangelogPanel = lazyPanel(...) declaration for how
// this gets loaded on demand.
//
// R6 (dispatch16, 2026-08-17) — changelog/index.js assembles one file per version via
// import.meta.glob, so array order is whatever the glob happens to return, not commit/append
// order. `versionSort` compares dotted version strings numerically per segment (5.10 > 5.9,
// unlike a plain string compare) and is what actually guarantees newest-first display.
import * as React from 'react';
import { MERIDIAN_CHANGELOG } from './changelog/index.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

export function versionSort(a, b) {
  const av = a.version.split('.').map(Number);
  const bv = b.version.split('.').map(Number);
  for (let i = 0; i < Math.max(av.length, bv.length); i++) {
    const d = (bv[i] || 0) - (av[i] || 0);
    if (d) return d;
  }
  return 0;
}

// Panel Readiness triage (2026-12-13), Batch 5 — owner note: "show a one-line theme summary per
// changelog entry in the collapsed list view, full text available on click/expand." This file's
// entries (1400+ versions as of this writing, src/app/changelog/*.js) have no author-written
// summary field of their own -- every entry is just `changes: [one or more long paragraphs]` --
// so there is nothing to display as a "theme" except a mechanical first line of the first
// change. Takes the first change string up to its earliest sentence-ish boundary (". ", " — ",
// " -- ") within `maxLen`, so the collapsed line reads as one complete clause rather than
// stopping mid-word; falls back to a word-boundary truncation + "…" when the first change has no
// such boundary early enough (a few entries run one long clause for 300+ chars with no period
// until the very end). Exported for direct testing.
export function changelogThemeLine(entry, maxLen = 150) {
  const first = (entry?.changes && entry.changes[0]) || '';
  // Each boundary's `end` is where the KEPT text should stop -- right after the punctuation
  // itself, before the boundary's own trailing space (so ". " keeps the period, " -- " keeps
  // both dashes, neither keeps the space that follows).
  const boundaries = ['. ', ' — ', ' -- '].map(b => ({ b, len: b.length }));
  let bestStart = -1, bestEnd = -1;
  for (const { b, len } of boundaries) {
    const i = first.indexOf(b);
    if (i > 0 && i <= maxLen && (bestStart === -1 || i < bestStart)) { bestStart = i; bestEnd = i + len - 1; }
  }
  if (bestStart > 0) return first.slice(0, bestEnd).trim();
  if (first.length <= maxLen) return first.trim();
  return first.slice(0, maxLen).trim().replace(/\s+\S*$/, '') + '…';
}

export function ChangelogPanel() {
  const { useState } = React;
  const sorted = MERIDIAN_CHANGELOG.slice().sort(versionSort);
  // Collapsed by default, one entry's full text at a time or many -- independent per version,
  // so opening one doesn't close another. A plain object keyed by version (not a Set) so the
  // test below can assert on it in the simplest possible shape; identical either way at this size.
  const [open, setOpen] = useState({});
  const toggle = (v) => setOpen(prev => ({ ...prev, [v]: !prev[v] }));

  return h(React.Fragment, null,
    ...sorted.map(entry => {
      const isOpen = !!open[entry.version];
      return div({ key: entry.version, style: { borderLeft: '2px solid rgba(245,158,11,.3)', paddingLeft: '16px', marginBottom: '14px' } },
        div({
          onClick: () => toggle(entry.version), role: 'button', tabIndex: 0,
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(entry.version); } },
          style: { display: 'flex', gap: '10px', alignItems: 'baseline', marginBottom: isOpen ? '8px' : 0, cursor: 'pointer', userSelect: 'none' },
        },
          span({ style: { fontSize: '10px', color: 'var(--text3)', width: '12px', flexShrink: 0 } }, isOpen ? '▾' : '▸'),
          div({ style: { fontFamily: "'Syne',sans-serif", fontSize: '13px', fontWeight: 800, color: 'var(--amber)', flexShrink: 0 } },
            'v' + entry.version),
          div({ style: { fontSize: '11px', color: 'var(--text3)', flexShrink: 0 } }, '·'),
          div({ style: { fontSize: '11px', color: 'var(--text3)', flexShrink: 0 } }, entry.date),
          !isOpen && div({ style: { fontSize: '11px', color: 'var(--text3)', flexShrink: 0 } }, '·'),
          !isOpen && div({ style: { fontSize: '11.5px', color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } },
            changelogThemeLine(entry))),
        isOpen && h('ul', { style: { paddingLeft: '16px', display: 'flex', flexDirection: 'column', gap: '5px' } },
          entry.changes.map((c, i) =>
            h('li', { key: i, style: { fontSize: '12px', color: 'var(--text2)', lineHeight: '1.6' } }, c)))
      );
    })
  );
}
