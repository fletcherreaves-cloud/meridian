// @ts-nocheck
// #230 — lazy-loaded About-modal changelog. Kept as its own component (rather than inline in
// App.js) so App.js stays small; see App.js's ChangelogPanel = lazyPanel(...) declaration.
//
// 2026-12-15 (owner-requested security fix) — the full technical changelog is RESTRICTED to the
// admin / owner roles and to profiles.is_developer. It used to be bundled into this chunk from
// src/app/changelog/*.js (every role, and anyone who fetched the chunk URL, could read district
// figures and internal debugging notes). It is now loaded from the `app_changelog` table, whose
// RLS policy is the real boundary (supabase/schema-app-changelog-2026-12-15.sql), via
// src/lib/app-changelog.js. THIS FILE MUST NOT IMPORT src/app/changelog/ -- not statically, not
// dynamically: src/__tests__/changelog-restricted-2026-12-15.test.js fails the suite if any client
// module does. Every other role sees a short generic "What's new" note built from
// changelog-latest.js (version, date, and at most a one-line non-sensitive `headline`).
//
// Entries arrive in table order, not version order, so `versionSort` compares dotted version
// strings numerically per segment (5.10 > 5.9, unlike a plain string compare) and is what
// guarantees newest-first display.
import * as React from 'react';
import { LATEST_CHANGELOG_ENTRY } from './changelog-latest.js';
import { canViewTechnicalChangelog, loadAppChangelog } from '../lib/app-changelog.js';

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

const headingStyle = { fontFamily: "'Syne',sans-serif", fontSize: '14px', fontWeight: 800, marginBottom: '14px', color: 'var(--text)' };
const noteStyle = { fontSize: '12px', color: 'var(--text2)', lineHeight: '1.6', marginBottom: '16px' };

// One line, bounded, plain text. The headline is the ONLY changelog-derived string that reaches
// non-privileged roles, so it is normalised defensively here as well as at generation time.
export function safeHeadline(raw) {
  if (typeof raw !== 'string') return '';
  const one = raw.replace(/\s+/g, ' ').trim();
  return one.length > 160 ? one.slice(0, 157).trimEnd() + '…' : one;
}

// Everyone who is not admin / owner / developer. Deliberately contains no entry text and makes no
// network request: version + date come from the tiny always-bundled changelog-latest.js.
function GenericWhatsNew() {
  const headline = safeHeadline(LATEST_CHANGELOG_ENTRY && LATEST_CHANGELOG_ENTRY.headline);
  return h(React.Fragment, null,
    div({ style: headingStyle }, "What's new"),
    div({ 'data-testid': 'changelog-restricted', style: noteStyle },
      'Meridian is updated regularly with fixes and improvements. You are on version ' +
      (LATEST_CHANGELOG_ENTRY ? LATEST_CHANGELOG_ENTRY.version : '') + '.'),
    headline && div({ style: noteStyle }, 'Latest update: ' + headline),
    div({ style: { fontSize: '11px', color: 'var(--text3)', lineHeight: '1.6', marginBottom: '16px' } },
      'The detailed technical release notes are limited to administrators, owners and developers.'));
}

// Mounted ONLY for a privileged viewer (ChangelogPanel decides), so for everyone else neither the
// state nor the effect below exists and no request to app_changelog is ever made.
function TechnicalChangelog() {
  const { useState, useEffect } = React;
  const [state, setState] = useState({ status: 'loading', rows: [], message: '' });
  // Collapsed by default, one entry's full text at a time or many -- independent per version,
  // so opening one doesn't close another. A plain object keyed by version (not a Set) so the
  // test can assert on it in the simplest possible shape; identical either way at this size.
  const [open, setOpen] = useState({});
  const toggle = (v) => setOpen(prev => ({ ...prev, [v]: !prev[v] }));

  useEffect(() => {
    let cancelled = false;
    loadAppChangelog({ onPage: (rows) => { if (!cancelled) setState({ status: 'partial', rows, message: '' }); } })
      .then(r => { if (!cancelled) setState({ status: r.status, rows: r.rows || [], message: r.message || '' }); })
      .catch(e => { if (!cancelled) setState({ status: 'error', rows: [], message: String(e && e.message || e) }); });
    return () => { cancelled = true; };
  }, []);

  const heading = div({ style: headingStyle }, 'Changelog');
  if (state.status === 'loading') return h(React.Fragment, null, heading, div({ style: noteStyle }, 'Loading changelog…'));
  if (state.status === 'not-published') return h(React.Fragment, null, heading, div({ 'data-testid': 'changelog-status', style: noteStyle },
    'The technical changelog has not been published to the database yet (run supabase/schema-app-changelog-2026-12-15.sql, then scripts/publish-changelog.mjs --apply).'));
  if (state.status === 'unavailable') return h(React.Fragment, null, heading, div({ 'data-testid': 'changelog-status', style: noteStyle },
    'No database connection in this session, so the technical changelog is unavailable.'));
  if (state.status === 'error' && !state.rows.length) return h(React.Fragment, null, heading, div({ 'data-testid': 'changelog-status', style: noteStyle },
    'Could not load the changelog: ' + state.message));
  if (state.status === 'empty') return h(React.Fragment, null, heading, div({ 'data-testid': 'changelog-status', style: noteStyle },
    'No changelog entries were returned. Either nothing has been published yet, or this login is not allowed to read them.'));

  const sorted = state.rows.slice().sort(versionSort);
  return h(React.Fragment, null,
    heading,
    state.status === 'partial' && div({ style: { ...noteStyle, marginBottom: '8px' } }, 'Loading older entries…'),
    state.status === 'error' && div({ style: { ...noteStyle, marginBottom: '8px' } }, 'Some older entries could not be loaded: ' + state.message),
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

// `userRole` is the EFFECTIVE role (View-As aware) and `isDeveloper` the profiles.is_developer
// flag, both supplied by App.js. Fail closed: anything that is not clearly privileged gets the
// generic note. The server enforces the same rule independently via RLS.
export function ChangelogPanel({ userRole, isDeveloper } = {}) {
  return canViewTechnicalChangelog({ role: userRole, isDeveloper })
    ? h(TechnicalChangelog)
    : h(GenericWhatsNew);
}
