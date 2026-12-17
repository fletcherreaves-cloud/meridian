// @ts-nocheck
// ── Reports Hub (v6.200, owner-approved 2026-12-16) ───────────────────────────────────────────
// The one landing page for reports: exactly 17 reports (src/app/reports-catalog.js), grouped by
// the question being asked (Today / Sales / Speed / Cash and food cost / People / Guests /
// Leadership / Custom), filtered to what THIS reader's role can open, with favorites and recently
// run reports pinned at the top. "My Reports" (saved launch configurations) is still its own tab,
// embedded unchanged (ReportSubscriptionsBody).
//
// Nothing is deleted: a report's other screens show on its card as "Also in this report" links
// (the old Reports screens, until each becomes a real tab -- see reports-catalog.js's header).
//
// Favorites: per-user, cloud-synced through the same user_settings blob pattern Time Off's
// notification prefs use (src/lib/blob-sync.js). Recents: this device only (localStorage), a
// convenience the owner OK'd as device-local.
import * as React from 'react';
import { RoutePanelShell } from '../components/ModalShell.js';
import { InfoIcon } from '../engine/forecast.js';
import { reportsCatalog, REPORT_GROUPS } from '../app/reports-catalog.js';
import { ReportSubscriptionsBody } from './report-subscriptions.js';
import { pushBlob, hydrateBlob } from '../lib/blob-sync.js';

// Admin/owner kill switch + dry-run log for scheduled report email. Lazy so it costs nobody else a byte.
const ReportEmailAdmin = React.lazy(() => import('./report-email-admin.js'));

export const PINS_LS_KEY = 'mf_reports_hub_pins_v1';
export const PINS_SETTING = 'reports_hub_pins';
export const RECENTS_LS_KEY = 'mf_reports_hub_recents_v1';
export const MAX_RECENTS = 5;

/** Pure: toggle one report id in the pinned list (order = pin order). */
export function togglePin(pins, id) {
  const list = Array.isArray(pins) ? pins : [];
  return list.includes(id) ? list.filter(x => x !== id) : [...list, id];
}
/** Pure: put an id first in the recents list, de-duplicated, capped. */
export function pushRecent(recents, id, max = MAX_RECENTS) {
  const list = Array.isArray(recents) ? recents : [];
  return [id, ...list.filter(x => x !== id)].slice(0, max);
}
function readRecents() {
  try { const v = JSON.parse(localStorage.getItem(RECENTS_LS_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeRecents(list) { try { localStorage.setItem(RECENTS_LS_KEY, JSON.stringify(list)); } catch {} }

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

/** sees(panel): App.js's seesPanel -- the one panel gate the sidebar uses (bundles / overrides /
 *  systemwide hold / legacy perm). `can` (a bare perm-key predicate) is the legacy fallback for a
 *  caller that has no `sees`. onOpenPanel(id): routes to a screen's own existing route. A screen
 *  the reader cannot open is never listed, so it can never be clicked. onLaunchSubscription(sub):
 *  the saved My Reports launcher. onClose: goBack(). */
export function ReportsHub({ sees, can, onOpenPanel, onLaunchSubscription, onClose, canManageReportEmail = false }) {
  const { useState, useMemo, useEffect } = React;
  const [tab, setTab] = useState('all'); // 'all' | one of REPORT_GROUPS | 'my-reports'
  const [query, setQuery] = useState('');
  const [pins, setPins] = useState(() => { try { const v = JSON.parse(localStorage.getItem(PINS_LS_KEY) || 'null'); return Array.isArray(v?.pins) ? v.pins : []; } catch { return []; } });
  const [recents, setRecents] = useState(readRecents);

  useEffect(() => { hydrateBlob(PINS_LS_KEY, PINS_SETTING, blob => { if (Array.isArray(blob?.pins)) setPins(blob.pins); }); }, []);

  const gate = useMemo(() => sees || ((p) => !p.perm || (can ? can(p.perm) : true)), [sees, can]);
  const catalog = useMemo(() => reportsCatalog(gate), [gate]);
  const byId = useMemo(() => Object.fromEntries(catalog.map(e => [e.id, e])), [catalog]);

  const q = query.trim().toLowerCase();
  const matches = (e) => !q || e.label.toLowerCase().includes(q) || e.desc.toLowerCase().includes(q)
    || e.members.some(m => m.label.toLowerCase().includes(q));

  const open = (entry, screenId) => {
    const next = pushRecent(recents, entry.id);
    setRecents(next); writeRecents(next);
    onOpenPanel(screenId || entry.openId);
  };
  const pin = (id) => {
    const next = togglePin(pins, id);
    setPins(next);
    pushBlob(PINS_LS_KEY, PINS_SETTING, { pins: next });
  };

  const pinned = pins.map(id => byId[id]).filter(Boolean).filter(matches);
  const recent = recents.map(id => byId[id]).filter(Boolean).filter(e => !pins.includes(e.id)).filter(matches);
  const groups = REPORT_GROUPS.map(g => ({ g, items: catalog.filter(e => e.group === g).filter(matches) }));
  const shownGroups = groups.filter(x => (tab === 'all' || tab === x.g) && x.items.length);
  const shownCount = shownGroups.reduce((n, x) => n + x.items.length, 0);

  // Grid items default to min-width:auto, so a long unwrapped description would overrun its own
  // column (owner screenshot 2026-12-14) -- minWidth:0 on the card plus a 2-line clamp keeps it in.
  const tile = (e, keyPrefix) => div({
    key: keyPrefix + ':' + e.id, 'data-report-id': e.id,
    style: { position: 'relative', padding: '10px 12px', borderRadius: 10, border: '.5px solid var(--bdr)', background: 'var(--surf2)', display: 'flex', flexDirection: 'column', gap: 6, minHeight: 64, minWidth: 0 },
  },
    btn({
      onClick: () => open(e), className: 'btn',
      style: { textAlign: 'left', background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, paddingRight: 26 },
    },
      span({ style: { fontSize: '12.5px', fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, e.icon + ' ' + e.label),
      span({ style: { fontSize: '10px', color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', wordBreak: 'break-word' } }, e.desc)),
    btn({
      onClick: () => pin(e.id), 'aria-label': (pins.includes(e.id) ? 'Unpin ' : 'Pin ') + e.label, 'aria-pressed': pins.includes(e.id),
      title: pins.includes(e.id) ? 'Unpin' : 'Pin to the top',
      style: { position: 'absolute', top: 6, right: 8, background: 'transparent', border: 'none', cursor: 'pointer', fontSize: '14px', lineHeight: 1, color: pins.includes(e.id) ? 'var(--amber)' : 'var(--text3)' },
    }, pins.includes(e.id) ? '★' : '☆'),
    e.members.length > 0 && div({ style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
      span({ style: { fontSize: '9px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Also in this report'),
      ...e.members.map(m => btn({
        key: m.id, 'data-member-id': m.id, onClick: () => open(e, m.id),
        style: { fontSize: '10px', padding: '2px 7px', borderRadius: 999, cursor: 'pointer', border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)' },
      }, m.label))));

  const section = (title, items, keyPrefix) => div({ key: keyPrefix },
    div({ style: { fontSize: '10px', fontWeight: 800, color: 'var(--text)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 8 } }, title),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 8 } }, ...items.map(e => tile(e, keyPrefix))));

  return h(RoutePanelShell, {
    title: 'Reports Hub', icon: '🗂', onBack: onClose,
    subtitle: h('span', null, 'Pick the question, get the report. Star one to keep it on top.', h(InfoIcon, { articleKey: 'reports_hub_guide' })),
    bodyStyle: { display: 'flex', flexDirection: 'column', gap: 16 },
  },
    tab !== 'my-reports' && div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
      h('input', {
        type: 'text', value: query, onChange: e => setQuery(e.target.value),
        placeholder: '🔎 Search reports by name or keyword…',
        style: { flex: '1 1 260px', maxWidth: 360, background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text)', fontSize: '11px', padding: '6px 10px' },
      }),
      query && btn({ className: 'btn btn-sm', style: { fontSize: '10px' }, onClick: () => setQuery('') }, 'Clear'),
      query && span({ style: { fontSize: '10px', color: 'var(--text3)' } }, shownCount + ' match' + (shownCount === 1 ? '' : 'es'))),

    // group tab strip -- wraps on narrow screens rather than scrolling (panel-contract mobile rule)
    div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', borderBottom: '1px solid var(--bdr)', paddingBottom: 10 } },
      btn({ onClick: () => setTab('all'), style: tabStyle(tab === 'all') }, 'All (' + catalog.length + ')'),
      ...groups.filter(x => catalog.some(e => e.group === x.g)).map(x =>
        btn({ key: x.g, onClick: () => setTab(x.g), style: tabStyle(tab === x.g) }, x.g + ' (' + catalog.filter(e => e.group === x.g).length + ')')),
      btn({ onClick: () => setTab('my-reports'), style: tabStyle(tab === 'my-reports') }, '⭐ My Reports')),

    tab === 'my-reports'
      ? div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
        // Entries saved from a hub report (sub.hub) open that report's own screen; legacy entries keep their launcher.
        h(ReportSubscriptionsBody, {
          hubReports: catalog,
          onLaunch: (sub) => { const e = sub && sub.hub ? byId[sub.report] : null; if (e) open(e); else onLaunchSubscription && onLaunchSubscription(sub); },
        }),
        canManageReportEmail && h(React.Suspense, { fallback: null }, h(ReportEmailAdmin)))
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 18 } },
        tab === 'all' && pinned.length > 0 && section('★ Pinned', pinned, 'pinned'),
        tab === 'all' && recent.length > 0 && section('Recently run', recent, 'recent'),
        shownCount === 0 && pinned.length === 0
          ? div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } },
            q ? `No reports match "${query.trim()}".` : 'No reports in this group.')
          : shownGroups.map(x => section(x.g, x.items, 'g-' + x.g)))
  );
}
