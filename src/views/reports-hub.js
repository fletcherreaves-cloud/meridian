// @ts-nocheck
// ── Reports Hub (Phase 3, 2026-10-16) ─────────────────────────────────────────
// Categorized landing page over every report-shaped panel in the app — the owner's ask
// (memory/project-reports-redesign.md): "I want to go quickly find a report on certain
// metrics... categorized within reports." Cross-lists existing panels by category tag (owner
// decision: cross-list, not relocate — each panel keeps its own nav entry; this is a second,
// categorized entry point reached via the 'my-reports' route). "My Reports" (saved subscriptions
// + build-a-report) folds in here as its own tab, per the same decision, instead of staying a
// separate narrower panel — ReportSubscriptionsBody is embedded unchanged (see that file's own
// header for why the extraction is behavior-identical).
import * as React from 'react';
import { RoutePanelShell } from '../components/ModalShell.js';
import { InfoIcon } from '../engine/forecast.js';
import { reportsCatalog, REPORT_CATEGORIES } from '../app/reports-catalog.js';
import { ReportSubscriptionsBody } from './report-subscriptions.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

const tabStyle = (active) => ({
  padding: '6px 12px', fontSize: '11px', fontWeight: 700, borderRadius: 999, cursor: 'pointer',
  border: '.5px solid ' + (active ? 'var(--amber)' : 'var(--bdr)'),
  background: active ? 'var(--adim)' : 'transparent',
  color: active ? 'var(--amber)' : 'var(--text3)',
});

/** can: App's perm(key) helper. onOpenPanel(id): routes to a direct-launch panel's own existing
 *  route (goRoute(id)). onLaunchSubscription(key): reuses the exact onLaunch switch 'my-reports'
 *  already had (above-store/calendar/visit-readiness/smg-voice/weekly-count-status). onClose:
 *  goRoute(null). */
export function ReportsHub({ can, onOpenPanel, onLaunchSubscription, onClose }) {
  const { useState, useMemo } = React;
  const [tab, setTab] = useState('all'); // 'all' | one of REPORT_CATEGORIES | 'my-reports'
  // Free-text search (owner ask, 2026-12-06 drill-down audit: "30+ cross-listed reports, only
  // category tab pills, no free-text search box"). Narrows whatever the current tab/category
  // would otherwise show -- it's an additional filter on top of the tab selection, not a
  // replacement for it, so the two controls stay independent and composable.
  const [query, setQuery] = useState('');

  const catalog = useMemo(() => reportsCatalog(can), [can]);
  const grouped = useMemo(() => {
    const m = {};
    for (const cat of REPORT_CATEGORIES) m[cat] = catalog.filter(e => e.category === cat);
    return m;
  }, [catalog]);
  const q = query.trim().toLowerCase();
  const matchesQuery = (e) => !q || (e.label || '').toLowerCase().includes(q) || (e.desc || '').toLowerCase().includes(q);
  const filteredGrouped = useMemo(() => {
    const m = {};
    for (const cat of REPORT_CATEGORIES) m[cat] = grouped[cat].filter(matchesQuery);
    return m;
  }, [grouped, q]);
  const visibleCats = tab === 'all' ? REPORT_CATEGORIES : tab === 'my-reports' ? [] : [tab];
  const totalCount = catalog.length;
  const visibleMatchCount = visibleCats.reduce((s, c) => s + filteredGrouped[c].length, 0);

  // Owner report (2026-12-14, screenshot): description text overrunning its own card and
  // bleeding into the next column. Root cause -- a grid item's default min-width is 'auto'
  // (its content's intrinsic width), not 0, so a long, unwrapped description forced these
  // button cards wider than their 'auto-fill, minmax(220px,1fr)' column instead of wrapping
  // or truncating inside it. minWidth:0 on the card lets it actually shrink to the column;
  // the description itself is then clamped to 2 lines with an ellipsis so a very long one
  // still can't grow the card's height unpredictably.
  const tile = (e) => btn({
    key: e.kind + ':' + (e.id || e.key),
    onClick: () => e.kind === 'panel' ? onOpenPanel(e.id) : onLaunchSubscription(e.key),
    className: 'btn',
    style: {
      textAlign: 'left', padding: '10px 12px', borderRadius: 10, cursor: 'pointer',
      border: '.5px solid var(--bdr)', background: 'var(--surf2)',
      display: 'flex', flexDirection: 'column', gap: 4, minHeight: 64, minWidth: 0,
    },
  },
    span({ style: { fontSize: '12.5px', fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (e.icon || '📄') + ' ' + e.label),
    span({ style: {
      fontSize: '10px', color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis',
      display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', wordBreak: 'break-word',
    } }, e.desc));

  return h(RoutePanelShell, {
    title: 'Reports Hub', icon: '🗂', onBack: onClose,
    subtitle: h('span', null, 'Every report in one place — categorized, pre-scoped, printable/shareable', h(InfoIcon, { articleKey: 'reports_hub_guide' })),
    bodyStyle: { display: 'flex', flexDirection: 'column', gap: 16 },
  },
    // Search box — filters whatever the tab strip below has selected, by name/keyword, as the
    // user types. Hidden on the My Reports tab (that's a different list — saved subscriptions —
    // not this catalog).
    tab !== 'my-reports' && div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
      h('input', {
        type: 'text', value: query, onChange: e => setQuery(e.target.value),
        placeholder: '🔎 Search reports by name or keyword…',
        style: {
          flex: '1 1 260px', maxWidth: 360, background: 'var(--surf)', border: '.5px solid var(--bdr)',
          borderRadius: 'var(--r)', color: 'var(--text)', fontSize: '11px', padding: '6px 10px',
        },
      }),
      query && btn({ className: 'btn btn-sm', style: { fontSize: '10px' }, onClick: () => setQuery('') }, 'Clear'),
      query && span({ style: { fontSize: '10px', color: 'var(--text3)' } }, visibleMatchCount + ' match' + (visibleMatchCount === 1 ? '' : 'es'))),

    // category tab strip — wraps on narrow screens rather than scrolling horizontally
    // (panel-contract.md's mobile-scroll convention, applied here since this is a tab strip,
    // not a wide table).
    div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', borderBottom: '1px solid var(--bdr)', paddingBottom: 10 } },
      btn({ onClick: () => setTab('all'), style: tabStyle(tab === 'all') }, 'All (' + totalCount + ')'),
      ...REPORT_CATEGORIES.filter(c => grouped[c].length).map(c =>
        btn({ key: c, onClick: () => setTab(c), style: tabStyle(tab === c) }, c + ' (' + grouped[c].length + ')')),
      btn({ onClick: () => setTab('my-reports'), style: tabStyle(tab === 'my-reports') }, '⭐ My Reports')),

    tab === 'my-reports'
      ? h(ReportSubscriptionsBody, { onLaunch: onLaunchSubscription })
      : (visibleMatchCount === 0
        ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } },
          q ? `No reports match "${query.trim()}".` : 'No reports in this category.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 18 } },
          ...visibleCats.filter(c => filteredGrouped[c].length).map(c =>
            div({ key: c },
              div({ style: { fontSize: '10px', fontWeight: 800, color: 'var(--text)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 8 } }, c),
              div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 } },
                ...filteredGrouped[c].map(tile))))))
  );
}
